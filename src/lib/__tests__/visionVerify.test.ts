import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  ATTEMPT_TIMEOUT_MS,
  COOLDOWN_MS,
  GEMINI_ENDPOINT,
  MAX_COOLDOWN_MS,
  fastestThinking,
  geminiBody,
  geminiText,
  healthyOrder,
  parseVerdict,
  resetModelHealth,
  retryAfterMs,
  verifyWithGemini,
  type FetchLike,
} from "../visionVerify";

// The circuit breaker is per process: every test starts with every model healthy.
beforeEach(() => resetModelHealth());
import { verifyBody } from "../cv/verifyClient";

type Call = { url: string; headers: Record<string, string>; body: { generationConfig: Record<string, unknown> & { thinkingConfig: { thinkingLevel: string } } } };

/** A fake fetch answering from a list, recording each request. "hang" never answers (until aborted). */
function fake(replies: ({ status: number; body: unknown } | "hang")[]) {
  const calls: Call[] = [];
  const f: FetchLike = (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const r = replies.shift() ?? { status: 500, body: {} };
    if (r === "hang")
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    return Promise.resolve({ status: r.status, ok: r.status < 300, json: async () => r.body, text: async () => JSON.stringify(r.body) });
  };
  return { f, calls };
}
const answer = (o: object) => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] } });
const CHAIN = ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const opts = (f: FetchLike, more: Partial<Parameters<typeof verifyWithGemini>[0]> = {}) => ({
  key: "test-key",
  models: CHAIN,
  escalationModel: "gemini-3.8-flash",
  far: false,
  images: ["AAAA"],
  prompt: "p",
  timeoutMs: 30,
  fetch: f,
  ...more,
});

test("Gemini request: native endpoint, x-goog-api-key, images before text, JSON, fastest thinking, high media resolution, no sampling", async () => {
  const { f, calls } = fake([answer({ verdict: "food_or_drinks", confidence: 0.9, evidence: "two plates" })]);
  const r = await verifyWithGemini(opts(f));
  assert.deepEqual(r.answer, { verdict: "food_or_drinks", confidence: 0.9, evidence: "two plates", model: "gemini-3.6-flash" });
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent");
  assert.equal(calls[0].url, GEMINI_ENDPOINT("gemini-3.6-flash"));
  assert.equal(calls[0].headers["x-goog-api-key"], "test-key");
  assert.equal(calls[0].headers.authorization, undefined, "never a Bearer token");
  const g = calls[0].body.generationConfig;
  assert.equal(g.thinkingConfig.thinkingLevel, "LOW");
  for (const k of ["temperature", "topP", "topK", "responseSchema"]) assert.equal(k in g, false, k);
  const b = geminiBody(["REF", "NOW"], "question", "LOW");
  assert.deepEqual(
    b.contents[0].parts.map((p) => Object.keys(p)[0]),
    ["inlineData", "inlineData", "text"],
  );
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  assert.equal(b.generationConfig.mediaResolution, "MEDIA_RESOLUTION_HIGH");
  assert.equal(b.generationConfig.maxOutputTokens, 256);
  assert.equal(fastestThinking("gemini-3.5-flash-lite"), "MINIMAL");
  assert.equal(fastestThinking("gemini-3.8-flash"), "LOW");
  assert.equal(ATTEMPT_TIMEOUT_MS, 12_000);
});

test("defensive parsing: fences, clamped confidence, anything else is null", () => {
  assert.equal(parseVerdict('```json\n{"verdict":"empty_table","confidence":1.4,"evidence":"x"}\n```', "m")?.confidence, 1);
  assert.equal(parseVerdict('{"verdict":"maybe","confidence":0.5}', "m"), null);
  assert.equal(parseVerdict("not json", "m"), null);
  assert.equal(parseVerdict('{"verdict":"unclear"}', "m")?.confidence, 0);
  assert.equal(geminiText({ candidates: [{ content: { parts: [{ text: "hmm", thought: true }, { text: "{}" }] } }] }), "{}");
  assert.equal(geminiText({}), null);
});

test("failover: 503, 429, 504 and timeouts move to the next model at once, each at its own thinking level", async () => {
  for (const status of [503, 429, 504]) {
    resetModelHealth();
    const { f, calls } = fake([{ status, body: {} }, answer({ verdict: "empty_table", confidence: 0.9, evidence: "" })]);
    const r = await verifyWithGemini(opts(f));
    assert.equal(r.answer?.model, "gemini-3.8-flash", `after ${status}`);
    assert.deepEqual(r.attempts.map((a) => [a.model, a.status, a.ok]), [["gemini-3.6-flash", status, false], ["gemini-3.8-flash", 200, true]]);
    assert.equal(calls.length, 2, "no retry of the busy pool");
  }
  resetModelHealth();
  const slow = fake(["hang", "hang", answer({ verdict: "empty_table", confidence: 0.9, evidence: "" })]);
  const t0 = Date.now();
  const r = await verifyWithGemini(opts(slow.f));
  assert.equal(r.answer?.model, "gemini-3.5-flash-lite");
  assert.equal(slow.calls[2].body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
  assert.ok(Date.now() - t0 < 500, "two 30 ms timeouts, not minutes");
  // Everything down: null, never a throw.
  resetModelHealth();
  const down = fake([{ status: 503, body: {} }, { status: 503, body: {} }, { status: 503, body: {} }]);
  assert.equal((await verifyWithGemini(opts(down.f))).answer, null);
  // An unreadable answer also fails over (and does not cool the model down).
  resetModelHealth();
  const bad = fake([{ status: 200, body: { candidates: [{ content: { parts: [{ text: "oops" }] } }] } }, answer({ verdict: "unclear", confidence: 0.9, evidence: "" })]);
  assert.equal((await verifyWithGemini(opts(bad.f))).answer?.model, "gemini-3.8-flash");
});

test("second opinion: only for far tables, only when unclear or unsure, at MEDIUM; it wins only when sure", async () => {
  const unclear = answer({ verdict: "unclear", confidence: 0.4, evidence: "" });
  const sure = answer({ verdict: "food_or_drinks", confidence: 0.8, evidence: "a bowl" });
  const farCase = fake([unclear, sure]);
  const r = await verifyWithGemini(opts(farCase.f, { far: true }));
  assert.equal(r.answer?.verdict, "food_or_drinks");
  assert.equal(r.answer?.model, "gemini-3.8-flash");
  assert.equal(farCase.calls[1].body.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
  const nearCase = fake([unclear, sure]);
  assert.equal((await verifyWithGemini(opts(nearCase.f))).answer?.verdict, "unclear");
  assert.equal(nearCase.calls.length, 1, "a well-seen table is not escalated");
  const sureFirst = fake([sure]);
  await verifyWithGemini(opts(sureFirst.f, { far: true }));
  assert.equal(sureFirst.calls.length, 1);
  // An unsure second opinion does not replace the first answer.
  const both = fake([unclear, answer({ verdict: "food_or_drinks", confidence: 0.5, evidence: "" })]);
  assert.equal((await verifyWithGemini(opts(both.f, { far: true }))).answer?.verdict, "unclear");
  // Free tier: a refused escalation model leaves the first answer standing.
  const quota = fake([unclear, { status: 429, body: { error: { message: "limit: 0" } } }]);
  assert.equal((await verifyWithGemini(opts(quota.f, { far: true }))).answer?.verdict, "unclear");
});

test("a cancelled request (camera stopped) stops the chain", async () => {
  const ac = new AbortController();
  const { f, calls } = fake(["hang", "hang", "hang"]);
  const p = verifyWithGemini(opts(f, { signal: ac.signal, timeoutMs: 10_000 }));
  setTimeout(() => ac.abort(), 10);
  const r = await p;
  assert.equal(r.answer, null);
  assert.equal(calls.length, 1, "no further models after the cancel");
});

test("cache isolation: the live request never asks for the scorecard cache", () => {
  const q = { tableId: "T1", reason: "lowres" as const, jpeg: "data:image/jpeg;base64,AA", reference: null, far: true, signal: new AbortController().signal };
  assert.equal("eval" in JSON.parse(verifyBody(q)), false);
  assert.equal(JSON.parse(verifyBody(q, true)).eval, true);
  assert.equal(JSON.parse(verifyBody(q)).far, true);
});

test("circuit breaker: a busy or timed-out model is skipped for 60 s, then tried again", async () => {
  let clock = 1_000_000;
  const now = () => clock;
  const ok = answer({ verdict: "empty_table", confidence: 0.9, evidence: "" });
  // 3.6 busy: 3.8 answers.
  const a = fake([{ status: 503, body: {} }, ok]);
  await verifyWithGemini(opts(a.f, { now }));
  // 30 s later: 3.6 is skipped, the first request goes straight to 3.8.
  clock += 30_000;
  const b = fake([ok]);
  const rb = await verifyWithGemini(opts(b.f, { now }));
  assert.match(b.calls[0].url, /gemini-3.8-flash/);
  assert.deepEqual(rb.attempts.map((x) => x.model), ["gemini-3.8-flash"]);
  // After 60 s it is back first in line.
  clock += COOLDOWN_MS;
  const c = fake([ok]);
  await verifyWithGemini(opts(c.f, { now }));
  assert.match(c.calls[0].url, /gemini-3.6-flash/);
  // A timeout cools down too.
  resetModelHealth();
  const d = fake(["hang", ok]);
  await verifyWithGemini(opts(d.f, { now }));
  assert.deepEqual(healthyOrder(CHAIN, clock + 1), ["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
});

test("circuit breaker: Retry-After is respected (capped at 5 min); all cooling → the oldest failure is probed", async () => {
  assert.equal(retryAfterMs("7", ""), 7_000);
  assert.equal(retryAfterMs(null, '{"retryDelay": "12s"}'), 12_000);
  assert.equal(retryAfterMs(null, "{}"), null);
  let clock = 5_000_000;
  const now = () => clock;
  const ok = answer({ verdict: "empty_table", confidence: 0.9, evidence: "" });
  // 3.6 asks for 7 s only: tried again after 8 s.
  const a = fake([{ status: 429, body: { error: { details: [{ retryDelay: "7s" }] } } }, ok]);
  await verifyWithGemini(opts(a.f, { now }));
  clock += 8_000;
  assert.equal(healthyOrder(CHAIN, clock)[0], "gemini-3.6-flash");
  // A spent daily quota (hours) is capped at 5 minutes.
  resetModelHealth();
  const q = fake([{ status: 429, body: { error: { details: [{ retryDelay: "5269s" }] } } }, ok]);
  await verifyWithGemini(opts(q.f, { now }));
  assert.equal(healthyOrder(CHAIN, clock + MAX_COOLDOWN_MS - 1)[0], "gemini-3.8-flash");
  assert.equal(healthyOrder(CHAIN, clock + MAX_COOLDOWN_MS)[0], "gemini-3.6-flash");
  // Everything busy: one probe, on the model that failed longest ago, never a deadlock.
  resetModelHealth();
  const all = fake([{ status: 503, body: {} }, { status: 503, body: {} }, { status: 503, body: {} }]);
  await verifyWithGemini(opts(all.f, { now }));
  clock += 1_000;
  const probe = fake([ok]);
  const r = await verifyWithGemini(opts(probe.f, { now }));
  assert.equal(probe.calls.length, 1);
  assert.equal(r.answer?.model, "gemini-3.6-flash", "it failed first, so it is probed");
});
