// Browser side of the optional AI dish check (/api/vision/verify-table).
// Any failure (no key, offline, rate limit) answers null: the camera carries on.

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
    if (!r.ok) return null;
    return (await r.json()) as VerifyResult;
  } catch {
    return null;
  }
}
