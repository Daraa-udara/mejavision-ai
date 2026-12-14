// Browser side of the optional AI dish check (/api/vision/verify-table).
// Any failure (no key, offline, rate limit) answers no verdict, with the
// reason in `error` for the table's note: the camera carries on.
// A cancelled request answers null.

import type { VerifyRequest, VerifyResult } from "./cvEngine";

/** The request body the server reads (the live camera never sets `eval`). */
export function verifyBody(q: VerifyRequest, evalRun = false) {
  return JSON.stringify({ tableId: q.tableId, reason: q.reason, image: q.jpeg, reference: q.reference, far: q.far, ...(evalRun ? { eval: true } : {}) });
}

/** Live camera: no cache, cancelled with the request's signal. */
export const verifyTable = (q: VerifyRequest) => postVerify(q, false);

/** Dev scorecard: the server may answer repeated pictures from its scorecard-only cache. */
export const verifyTableEval = (q: VerifyRequest) => postVerify(q, true);

async function postVerify(q: VerifyRequest, evalRun: boolean): Promise<VerifyResult | null> {
  try {
    const r = await fetch("/api/vision/verify-table", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: verifyBody(q, evalRun),
      signal: q.signal,
    });
    if (!r.ok) return { verdict: null, error: httpError(r.status, r.headers.get("Retry-After")) };
    const j = (await r.json()) as VerifyResult;
    if (!j.verdict && !j.error) return { ...j, error: attemptsError(j.attempts) };
    if (!j.verdict && j.attempts?.length) return { ...j, error: `${j.error} (${attemptsSummary(j.attempts)})` };
    return j;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return null;
    return { verdict: null, error: "offline or the server could not be reached" };
  }
}

/** Why the server refused, in words for the table's note. */
export function httpError(status: number, retryAfter: string | null): string {
  if (status === 401) return "signed out (sign in again)";
  if (status === 429) return `rate limited${retryAfter ? `, next check in ${retryAfter}s` : ""}`;
  if (status === 413) return "picture too large";
  if (status >= 500) return `server error ${status}`;
  return `refused (HTTP ${status})`;
}

const attemptsSummary = (a: NonNullable<VerifyResult["attempts"]>) => a.map((x) => `${x.model} ${x.status || "timeout"}`).join(", ");

function attemptsError(a: VerifyResult["attempts"]): string {
  return a?.length ? `every model failed (${attemptsSummary(a)})` : "no answer from the server";
}

/** Whether the server has a vision AI key (null: unknown, e.g. offline or signed out). */
export async function verifyConfigured(): Promise<boolean | null> {
  try {
    const r = await fetch("/api/vision/verify-table", { method: "GET", cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { configured?: unknown };
    return typeof j.configured === "boolean" ? j.configured : null;
  } catch {
    return null;
  }
}

/** The quiet note in the Live Camera settings: only when AI Dish Verify is on and the server is known to have no key. */
export function aiVerifyNote(enabled: boolean, configured: boolean | null): string | null {
  return enabled && configured === false ? "Local-only mode: no API key configured on server" : null;
}
