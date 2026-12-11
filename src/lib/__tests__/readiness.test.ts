// The live camera starts its clock only on a loaded, warmed model and a real frame;
// a failed model download is retried before the weak fallback detector is used.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MODEL_TRIES, liveGate, withRetries } from "../cv/readiness";

const ok = { modelReady: true, readyState: 4, videoWidth: 1280, paused: false, hidden: false, usable: true, warmed: true };

test("live gate: wait for the model and a decoded frame, warm up once, then run", () => {
  assert.equal(liveGate({ ...ok, modelReady: false }), "wait", "model still downloading");
  assert.equal(liveGate({ ...ok, readyState: 1 }), "wait", "no frame decoded yet");
  assert.equal(liveGate({ ...ok, videoWidth: 0 }), "wait", "no picture size yet");
  assert.equal(liveGate({ ...ok, paused: true }), "wait");
  assert.equal(liveGate({ ...ok, hidden: true }), "wait");
  assert.equal(liveGate({ ...ok, usable: false }), "wait");
  assert.equal(liveGate({ ...ok, warmed: false }), "warm", "first a throw-away pass on a real frame");
  assert.equal(liveGate(ok), "run", "only now does the startup clock start");
});

test("model download: retried before giving up, with growing waits", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => void waits.push(ms);
  let calls = 0;
  const flaky = async () => {
    if (++calls < 3) throw new Error("network");
    return "model";
  };
  assert.equal(await withRetries(flaky, () => {}, MODEL_TRIES, wait), "model");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1_500, 3_000]);
  // Down for good: the last error comes out (the worker then falls back).
  calls = 0;
  await assert.rejects(withRetries(async () => { calls++; throw new Error("down"); }, () => {}, MODEL_TRIES, wait), /down/);
  assert.equal(calls, MODEL_TRIES);
});
