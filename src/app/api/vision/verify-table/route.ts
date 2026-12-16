// AI Dish Verify: a picture of one table top, asked "what is on it?", with
// the same table's empty-and-clean picture first when the camera has one (it
// then compares the two instead of guessing what belongs there).
//
// Called by the live camera only when something is unclear (see
// maybeVerify in lib/cv/cvEngine.ts), with "AI Dish Verify" switched on.
// Provider: Gemini when GEMINI_API_KEY is set, else Claude when
// ANTHROPIC_API_KEY is set (and AGENT_ENGINE is not local/openai). Without
// either, or on any error or timeout, it answers { verdict: null } and the
// camera carries on without it.

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { SESSION_COOKIE, readCookieFromHeader, verifySession } from "@/lib/auth";
import { RateLimiter } from "@/lib/rateLimit";
import { ATTEMPT_TIMEOUT_MS, COMPARE, PROMPT, verifyProvider, verifyWithGemini, type Attempt, type FetchLike, type VerifyAnswer } from "@/lib/visionVerify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const list = (v: string | undefined) => (v ?? "").split(",").map((m) => m.trim()).filter(Boolean);
/** Primary Gemini model (VISION_VERIFY_MODEL overrides when it names a Gemini model). */
const GEMINI_MODEL = /^gemini/.test(process.env.VISION_VERIFY_MODEL ?? "") ? process.env.VISION_VERIFY_MODEL! : "gemini-3.6-flash";
/** Tried in order when the one before is busy, slow, failing or unreadable (free-tier pools congest). */
const FALLBACK_MODELS = process.env.VISION_VERIFY_FALLBACK_MODELS !== undefined ? list(process.env.VISION_VERIFY_FALLBACK_MODELS) : ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
/** Second opinion (MEDIUM thinking) for far tables answered unclear / unsure; "none" switches it off. */
const ESCALATION_MODEL = process.env.VISION_VERIFY_ESCALATION_MODEL === "none" ? null : process.env.VISION_VERIFY_ESCALATION_MODEL || "gemini-3.8-flash";
const CLAUDE_MODEL = /^claude/.test(process.env.VISION_VERIFY_MODEL ?? "") ? process.env.VISION_VERIFY_MODEL! : "claude-haiku-5-5";
/** Per model attempt, live and scorecard alike. */
const TIMEOUT_MS = Number(process.env.VISION_VERIFY_TIMEOUT_MS) || ATTEMPT_TIMEOUT_MS;
/** Two JPEGs of up to 512 px (about 40–80 kB each), base64, plus slack. */
const MAX_BODY_BYTES = 600_000;
// Per user: the client asks a few times per seating at most; this is the backstop.
const limiter = new RateLimiter([
  { ms: 60_000, max: 12 },
  { ms: 60 * 60_000, max: 240 },
]);
/**
 * Dev scorecard only (never a live camera, never production): the same
 * pictures asked of the same models answer from memory, so repeated runs do
 * not spend free-tier requests. Live answers are never cached: plates come and
 * go.
 */
const evalCache = new Map<string, VerifyAnswer>();

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["food_or_drinks", "personal_items_only", "empty_table", "unclear"] },
    confidence: { type: "number" },
    evidence: { type: "string" },
  },
  required: ["verdict", "confidence", "evidence"],
  additionalProperties: false,
} as const;

const provider = () => verifyProvider(process.env);

/** No verdict; `error` says why, so the camera can show it instead of staying silent. */
const none = (error: string) => NextResponse.json({ verdict: null, error });

async function askClaude(images: string[], prompt: string, timeoutMs: number, signal: AbortSignal): Promise<VerifyAnswer | null> {
  const client = new Anthropic({ maxRetries: 0, timeout: timeoutMs });
  const res = await client.messages.parse(
    {
    model: CLAUDE_MODEL,
    max_tokens: 2000,
    output_config: { effort: "low", format: jsonSchemaOutputFormat(VERDICT_SCHEMA) },
    messages: [
      {
        role: "user",
        // Images first, then the question.
        content: [
          ...images.map((data) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } })),
          { type: "text", text: prompt },
        ],
      },
    ],
    },
    { signal },
  );
  const o = res.parsed_output;
  return o ? { verdict: o.verdict, confidence: Math.min(1, Math.max(0, o.confidence)), evidence: o.evidence.slice(0, 80), model: CLAUDE_MODEL } : null;
}

/** Whether AI Dish Verify can run (a vision key is set on the server). Never says which key, or anything about it. */
export async function GET(req: Request) {
  const sessionUser = await verifySession(readCookieFromHeader(req.headers.get("cookie"), SESSION_COOKIE));
  if (!sessionUser) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  return NextResponse.json({ configured: provider() !== null }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const sessionUser = await verifySession(readCookieFromHeader(req.headers.get("cookie"), SESSION_COOKIE));
  if (!sessionUser) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const which = provider();
  // No key: a plain "not configured" the client recognises, so it stops asking (never shown to anyone).
  if (!which) return NextResponse.json({ verdict: null, error: "not_configured", code: "not_configured" }, { status: 503, headers: { "Cache-Control": "no-store" } });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 });
  let image: string;
  let reference: string;
  let evalRun: boolean;
  let far: boolean;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 });
    const body = JSON.parse(raw) as { image?: unknown; reference?: unknown; eval?: unknown; far?: unknown };
    far = body.far === true;
    image = typeof body.image === "string" ? body.image : "";
    reference = typeof body.reference === "string" ? body.reference : "";
    // The scorecard's longer wait and cache exist only on a dev server.
    evalRun = body.eval === true && process.env.NODE_ENV !== "production";
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const jpeg = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;
  const m = jpeg.exec(image);
  if (!m) return NextResponse.json({ error: "image must be a JPEG data URL" }, { status: 400 });
  // Optional; a malformed reference is ignored rather than refused.
  const ref = reference ? jpeg.exec(reference) : null;
  const images = ref ? [ref[1], m[1]] : [m[1]];
  const prompt = ref ? COMPARE + PROMPT : PROMPT;

  const models = which === "gemini" ? [GEMINI_MODEL, ...FALLBACK_MODELS] : [CLAUDE_MODEL];
  const key = evalRun ? `${models.join(">")}:${far ? "far" : ""}:${createHash("sha256").update(images.join("|")).digest("hex")}` : "";
  const hit = key ? evalCache.get(key) : undefined;
  if (hit) return NextResponse.json({ ...hit, cached: true });

  const waitSec = limiter.take(sessionUser.sub);
  if (waitSec > 0) return NextResponse.json({ verdict: null, retryAfter: waitSec }, { status: 429, headers: { "Retry-After": String(waitSec) } });

  try {
    let answer: VerifyAnswer | null;
    let attempts: Attempt[] = [];
    if (which === "gemini") {
      const r = await verifyWithGemini({
        key: process.env.GEMINI_API_KEY!,
        models,
        escalationModel: ESCALATION_MODEL,
        far,
        images,
        prompt,
        timeoutMs: TIMEOUT_MS,
        // The camera stopped or the page closed: the model calls stop too.
        signal: req.signal,
        fetch: fetch as unknown as FetchLike,
        log: (msg) => console.warn("[verify-table]", msg),
      });
      answer = r.answer;
      attempts = r.attempts;
    } else {
      answer = await askClaude(images, prompt, TIMEOUT_MS, req.signal);
    }
    if (!answer) return NextResponse.json({ verdict: null, attempts, error: "no AI model answered" });
    if (key) {
      if (evalCache.size >= 500) evalCache.clear();
      evalCache.set(key, answer);
    }
    return NextResponse.json({ ...answer, attempts });
  } catch (e) {
    console.warn("[verify-table] AI check unavailable:", e instanceof Error ? e.message : e);
    return none("AI check unavailable on the server");
  }
}
