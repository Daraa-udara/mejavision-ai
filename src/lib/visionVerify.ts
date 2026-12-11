// Server side of AI Dish Verify: one table top (and, when the camera has one,
// the same table empty and clean) asked "what is on it?".
//
// Provider: Gemini (native generateContent REST, x-goog-api-key) when
// GEMINI_API_KEY is set, otherwise Claude when ANTHROPIC_API_KEY is set,
// otherwise nothing (the camera carries on without it). Every failure answers
// null; nothing here throws to the caller.

export type VerifyVerdict = "food_or_drinks" | "personal_items_only" | "empty_table" | "unclear";

export interface VerifyAnswer {
  verdict: VerifyVerdict;
  /** 0..1, the model's own estimate. */
  confidence: number;
  /** A short phrase: what it saw. */
  evidence: string;
  /** The model that gave this answer. */
  model: string;
}

/** Below this a "food or drinks" answer is not trusted, and an escalation model (if any) is asked. */
export const MIN_CONFIDENCE = 0.65;

const VERDICTS: readonly VerifyVerdict[] = ["food_or_drinks", "personal_items_only", "empty_table", "unclear"];

export const PROMPT = `This is a close-up of one restaurant or café table top, taken from a ceiling CCTV camera. The table may be small and far away; look closely.
Classify what is on the table:
- "food_or_drinks": any plate, bowl, food, cup, glass, mug or drink bottle on the table (served, being eaten, or left over).
- "personal_items_only": only guests' things (phone, laptop, bag, book, keys, wallet), no food or drinks.
- "empty_table": nothing on it, or only what belongs to the table (menu stand, napkin holder, condiments, table number).
- "unclear": the picture does not let you tell (too blurry, too small, or the top is hidden by people).
Answer with JSON only, exactly this shape:
{"verdict": "food_or_drinks" | "personal_items_only" | "empty_table" | "unclear", "confidence": <number 0 to 1>, "evidence": "<at most 8 words, e.g. two plates of rice, one iced tea>"}`;

export const COMPARE = `The first image is this table empty and clean (its reference). The second image is the same table now.
Judge the second image; anything that is also in the first (table number, menu stand, condiments, decor) is part of the table, not food or a guest's item.
`;

/** Defensive check of the model's JSON: anything off answers null. */
export function parseVerdict(text: string, model: string): VerifyAnswer | null {
  let o: unknown;
  try {
    // Tolerate a ```json fence around the object.
    o = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  if (typeof r.verdict !== "string" || !VERDICTS.includes(r.verdict as VerifyVerdict)) return null;
  const c = typeof r.confidence === "number" ? r.confidence : Number(r.confidence);
  return {
    verdict: r.verdict as VerifyVerdict,
    confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0,
    evidence: typeof r.evidence === "string" ? r.evidence.slice(0, 80) : "",
    model,
  };
}

// ---------------------------------------------------------------- Gemini

export type ThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";

/** The fastest thinking level each model accepts: flash-lite models take MINIMAL, the others LOW. */
export const fastestThinking = (model: string): ThinkingLevel => (/lite/.test(model) ? "MINIMAL" : "LOW");

/** Request body for generateContent: images first (reference, then now), then the question. */
export function geminiBody(images: string[], prompt: string, level: ThinkingLevel) {
  return {
    contents: [
      {
        role: "user",
        parts: [...images.map((data) => ({ inlineData: { mimeType: "image/jpeg", data } })), { text: prompt }],
      },
    ],
    // No sampling parameters and no prefilled model turn (Gemini 3.5+ reject or ignore them).
    generationConfig: {
      responseMimeType: "application/json",
      // Thinking defaults to high: the lowest level is plenty for one label, and far faster.
      thinkingConfig: { thinkingLevel: level },
      // Small, far table crops must not be downsampled by the image encoder.
      mediaResolution: "MEDIA_RESOLUTION_HIGH",
      maxOutputTokens: 256,
    },
  };
}

/** The text of the first candidate (thought parts skipped), or null. */
export function geminiText(json: unknown): string | null {
  const parts = (json as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] })?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts
    .filter((p) => typeof p?.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("");
  return text || null;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

/** Which vision AI the server can use: Gemini when its key is set; Claude unless the app runs on a local/OpenAI agent engine; else none (local-only). */
export function verifyProvider(env: Record<string, string | undefined>): "gemini" | "claude" | null {
  if (env.GEMINI_API_KEY?.trim()) return "gemini";
  if (env.AGENT_ENGINE === "local" || env.AGENT_ENGINE === "openai") return null;
  return env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? "claude" : null;
}

// ------------------------------------------------------- circuit breaker
//
// A model that was busy (429 / 503 / 504) or timed out is skipped for a
// while, so the next questions go straight to a healthy model instead of
// paying the same 12 s timeout again. Per server process, in memory.

/** How long a busy model is skipped, unless it says (Retry-After) for how long... */
export const COOLDOWN_MS = 60_000;
/** ...which is believed up to this long (a spent daily quota says hours; it is probed again sooner). */
export const MAX_COOLDOWN_MS = 5 * 60_000;

const cooling = new Map<string, { until: number; failedAt: number }>();

export function resetModelHealth() {
  cooling.clear();
}

/** The server's own wait (Retry-After header, or "retryDelay": "12s" in the error body), in ms; null when it gave none. */
export function retryAfterMs(header: string | null | undefined, body: string): number | null {
  const h = header?.trim();
  if (h && /^\d+(\.\d+)?$/.test(h)) return Number(h) * 1000;
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return m ? Number(m[1]) * 1000 : null;
}

function coolDown(model: string, now: number, retryAfter: number | null) {
  const wait = retryAfter === null ? COOLDOWN_MS : Math.min(MAX_COOLDOWN_MS, Math.max(1_000, retryAfter));
  cooling.set(model, { until: now + wait, failedAt: now });
}

/**
 * The models to try, in chain order, without those cooling down. When every
 * one is cooling down, the one that failed longest ago is probed (the chain
 * never locks itself out).
 */
export function healthyOrder(models: string[], now: number): string[] {
  const unique = [...new Set(models)];
  const ok = unique.filter((m) => (cooling.get(m)?.until ?? 0) <= now);
  if (ok.length) return ok;
  const oldest = unique.reduce((a, b) => ((cooling.get(a)?.failedAt ?? 0) <= (cooling.get(b)?.failedAt ?? 0) ? a : b));
  return [oldest];
}

/** A busy or slow answer: the model cools down. */
const BUSY = new Set([429, 503, 504]);

export const GEMINI_ENDPOINT = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

/** No attempt waits longer than this; a busy pool is left for the next model at once. */
export const ATTEMPT_TIMEOUT_MS = 12_000;

/** One model attempt, as it went (for telemetry). */
export interface Attempt {
  model: string;
  /** HTTP status; 0 = timed out or network error. */
  status: number;
  ms: number;
  ok: boolean;
}

export interface ChainOptions {
  key: string;
  /** Asked in order; the first good answer wins. Busy (429/503/504), timed-out, failed or unreadable → the next, at once. */
  models: string[];
  /** Second opinion at MEDIUM thinking, for far tables only, when the answer is unclear or unsure. */
  escalationModel?: string | null;
  /** The table is too small in the picture for the detector (see verifyPolicy.ts). */
  far: boolean;
  images: string[];
  prompt: string;
  fetch: FetchLike;
  timeoutMs?: number;
  /** Aborts every attempt (the camera stopped, the page closed). */
  signal?: AbortSignal;
  log?: (msg: string) => void;
  /** Clock for the circuit breaker (tests). */
  now?: () => number;
}

export interface ChainResult {
  answer: VerifyAnswer | null;
  attempts: Attempt[];
}

async function attempt(o: ChainOptions, model: string, level: ThinkingLevel): Promise<{ answer: VerifyAnswer | null; a: Attempt }> {
  const ac = new AbortController();
  const timeoutMs = o.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const stop = () => ac.abort();
  o.signal?.addEventListener("abort", stop);
  const t0 = Date.now();
  try {
    const res = await o.fetch(GEMINI_ENDPOINT(model), {
      method: "POST",
      // Native Gemini API key header (never a Bearer token, never the OpenAI-compatible path).
      headers: { "content-type": "application/json", "x-goog-api-key": o.key },
      body: JSON.stringify(geminiBody(o.images, o.prompt, level)),
      signal: ac.signal,
    });
    if (!res.ok) {
      if (BUSY.has(res.status)) {
        const body = await res.text().catch(() => "");
        coolDown(model, (o.now ?? Date.now)(), retryAfterMs(res.headers?.get("retry-after"), body));
      }
      o.log?.(`${model}: HTTP ${res.status}`);
      return { answer: null, a: { model, status: res.status, ms: Date.now() - t0, ok: false } };
    }
    const text = geminiText(await res.json());
    const answer = text ? parseVerdict(text, model) : null;
    if (!answer) o.log?.(`${model}: unreadable answer`);
    else cooling.delete(model);
    return { answer, a: { model, status: res.status, ms: Date.now() - t0, ok: !!answer } };
  } catch (e) {
    const cancelled = !!o.signal?.aborted;
    // A timeout (not the caller cancelling) cools the model down like a busy answer.
    if (!cancelled) coolDown(model, (o.now ?? Date.now)(), null);
    o.log?.(`${model}: ${e instanceof Error && e.name === "AbortError" ? (cancelled ? "cancelled" : `timed out after ${timeoutMs} ms`) : String(e)}`);
    return { answer: null, a: { model, status: 0, ms: Date.now() - t0, ok: false } };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", stop);
  }
}

/**
 * Models in order, each at its fastest thinking level, moving to the next at
 * once on any failure (no sleeping on an overloaded pool). For a far table, an
 * unclear or unsure answer gets one second opinion from the escalation model.
 */
export async function verifyWithGemini(o: ChainOptions): Promise<ChainResult> {
  const attempts: Attempt[] = [];
  let answer: VerifyAnswer | null = null;
  for (const model of healthyOrder(o.models, (o.now ?? Date.now)())) {
    if (o.signal?.aborted) break;
    const r = await attempt(o, model, fastestThinking(model));
    attempts.push(r.a);
    if (r.answer) {
      answer = r.answer;
      break;
    }
  }
  const esc = o.escalationModel;
  const unsure = !answer || answer.verdict === "unclear" || answer.confidence < MIN_CONFIDENCE;
  // A second opinion is not worth waiting for on a model that is cooling down.
  const escCooling = !!esc && (cooling.get(esc)?.until ?? 0) > (o.now ?? Date.now)();
  if (o.far && esc && unsure && !escCooling && !o.signal?.aborted) {
    const r = await attempt(o, esc, "MEDIUM");
    attempts.push(r.a);
    // A second opinion wins only when it is itself sure.
    if (r.answer && r.answer.verdict !== "unclear" && r.answer.confidence >= MIN_CONFIDENCE) answer = r.answer;
  }
  return { answer, attempts };
}
