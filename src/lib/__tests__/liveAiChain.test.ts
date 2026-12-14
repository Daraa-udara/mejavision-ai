// The live AI Dish Verify chain end to end, without a browser: the engine's
// ledger asks the AI about a seated far table, the answer arrives late (as it
// does live, after several frames), the camera observation carries the dish,
// the real floor engine turns the table Dining in the shared store (what the
// UI renders) and no slow-service alert opens; and departure, "Mark empty",
// camera stop/switch and late answers all reset cleanly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { floorEngine } from "../floorEngine";
import { getState, setState } from "../store";
import { useFloorStore } from "@/store/useFloorStore";
import { AiVerifyLedger, type VerifyRequest, type VerifyResult } from "../cv/aiVerifyLedger";
import type { CvObservation } from "../types";

// The floor engine runs on performance.now(): a clock the test moves.
let fakeNow = 0;
performance.now = () => fakeNow;

const engine = floorEngine as unknown as { tick(): void };

/** A fake AI: each request waits until the test answers it. */
function deferredAi() {
  const pending: { q: VerifyRequest; answer: (r: VerifyResult | null) => void }[] = [];
  const send = (q: VerifyRequest) => new Promise<VerifyResult | null>((answer) => pending.push({ q, answer }));
  return { send, pending };
}

const obs = (seated: number, dish: boolean): CvObservation => ({
  seated,
  arrivedAgoMs: null,
  dish,
  utensils: 0,
  utensilsAll: 0,
  food: 0,
  personal: 0,
  plated: false,
  surfaceDirty: false,
  surfaceScore: 0,
  labels: [],
});

/** One camera frame every 100 ms until `toMs`, as the live engine would emit them. */
function frames(toMs: number, o: () => CvObservation, ledger?: AiVerifyLedger) {
  while (fakeNow < toMs) {
    fakeNow += 100;
    floorEngine.setCvObservations({ T1: o() });
    engine.tick();
    ledger?.syncPhase("T1", getState().tables[0].cv?.phase);
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const table = () => useFloorStore.getState().tables[0];
const openWaitAlerts = () => useFloorStore.getState().alerts.filter((a) => a.kind === "WAIT_SLA" && a.status === "open");

function freshCamera() {
  fakeNow += 60_000;
  floorEngine.setSource("webcam");
  floorEngine.setZones([{ x: 0.2, y: 0.15, w: 0.06, h: 0.06 }], "test");
  setState({ settings: { ...getState().settings, slaSeconds: 10 }, alerts: [] });
}

test("live: a late AI 'food' answer on a far table turns it Dining in the store, and no slow-service alert opens", async () => {
  freshCamera();
  const start = fakeNow;
  const ai = deferredAi();
  const ledger = new AiVerifyLedger(ai.send);
  const o = () => obs(1, ledger.hasDish("T1"));

  frames(start + 4_000, o, ledger);
  assert.equal(table().status, "WAITING", "seated and confirmed");

  // Confirmed with no dish seen on a far table: the AI is asked (live: not awaited).
  const job = ledger.ask({ tableId: "T1", reason: "lowres", jpeg: "x", reference: null, far: true }, fakeNow);
  assert.equal(ai.pending.length, 1);
  assert.equal(ai.pending[0].q.far, true);
  frames(start + 6_000, o, ledger); // frames keep coming while the AI thinks
  assert.equal(table().status, "WAITING");

  ai.pending[0].answer({ verdict: "food_or_drinks", confidence: 0.85, evidence: "cups and plates" });
  await job;
  assert.equal(ledger.hasDish("T1"), true);
  assert.equal(ledger.note("T1"), "food or drinks served: cups and plates");

  frames(start + 30_000, o, ledger); // well past the 10 s SLA
  assert.equal(table().status, "DINING", "the store (and the UI reading it) shows Dining");
  assert.equal(openWaitAlerts().length, 0, "no slow-service alert for a served table");

  // The party leaves: the table turns Dirty, and the AI dish ends with that seating.
  const seen = new Set<string>();
  while (fakeNow < start + 45_000) {
    frames(fakeNow + 100, () => obs(0, ledger.hasDish("T1")), ledger);
    seen.add(table().status);
  }
  assert.ok(seen.has("DIRTY"), `turned Dirty on departure (${[...seen].join(" → ")})`);
  assert.equal(ledger.hasDish("T1"), false, "the AI dish left with the party");
});

test("live: without the AI answer the same party goes Urgent and an alert opens (the control)", () => {
  freshCamera();
  const start = fakeNow;
  frames(start + 20_000, () => obs(1, false));
  assert.equal(table().status, "URGENT");
  assert.equal(openWaitAlerts().length, 1);
});

test("live: an answer that arrives after the camera stopped, after the party left, or after 'Mark empty' changes nothing", async () => {
  const ai = deferredAi();
  const ledger = new AiVerifyLedger(ai.send);
  const ask = () => ledger.ask({ tableId: "T1", reason: "lowres", jpeg: "x", reference: null, far: true }, 0);
  const food: VerifyResult = { verdict: "food_or_drinks", confidence: 0.9, evidence: "" };

  // Camera stopped or switched (CvEngine.stop / resetEvidence → clear): cancelled, late answer dropped.
  ledger.syncPhase("T1", "WAITING");
  let job = ask();
  ledger.clear();
  assert.equal(ai.pending[0].q.signal.aborted, true, "the request itself is aborted");
  ai.pending[0].answer(food);
  await job;
  assert.equal(ledger.hasDish("T1"), false);

  // The party left before the answer came: it is not given to the next party.
  ledger.syncPhase("T1", "WAITING");
  job = ask();
  ledger.syncPhase("T1", "EMPTY");
  ledger.syncPhase("T1", "WAITING"); // a new party sits down
  ai.pending[1].answer(food);
  await job;
  assert.equal(ledger.hasDish("T1"), false);

  // Answered in time, then "Mark empty": the AI dish and note are gone, and the next party is asked afresh.
  job = ask();
  ai.pending[2].answer(food);
  await job;
  assert.equal(ledger.hasDish("T1"), true);
  ledger.markEmpty("T1");
  assert.equal(ledger.hasDish("T1"), false);
  assert.equal(ledger.note("T1"), undefined);
  assert.equal(ledger.checksFor("T1").count, 0);
  await flush();
});

test("well-seen table: one 'food' answer is not enough, two agreeing ones are (then Dining at once)", async () => {
  const ai = deferredAi();
  const ledger = new AiVerifyLedger(ai.send);
  ledger.syncPhase("T1", "WAITING");
  const ask = (now: number) => ledger.ask({ tableId: "T1", reason: "waiting", jpeg: "x", reference: null, far: false }, now);
  let job = ask(10_000);
  ai.pending[0].answer({ verdict: "food_or_drinks", confidence: 0.9, evidence: "" });
  await job;
  assert.equal(ledger.hasDish("T1"), false, "a single answer about a table the detector sees well may be a hallucination");
  job = ask(19_000);
  ai.pending[1].answer({ verdict: "food_or_drinks", confidence: 0.8, evidence: "" });
  await job;
  assert.equal(ledger.hasDish("T1"), true);
});

test("a check that got no answer (every model busy) gives its check back and is marked for a sooner retry", async () => {
  const ai = deferredAi();
  const ledger = new AiVerifyLedger(ai.send);
  ledger.syncPhase("T1", "WAITING");
  const job = ledger.ask({ tableId: "T1", reason: "lowres", jpeg: "x", reference: null, far: true }, 3_000);
  assert.equal(ledger.checksFor("T1").count, 1);
  ai.pending[0].answer(null);
  await job;
  const c = ledger.checksFor("T1");
  assert.equal(c.count, 0, "does not use up one of the two checks");
  assert.equal(c.failures, 1);
  assert.equal(c.lastFailed, true);
  assert.equal(c.inFlight, false);
});

test("live: a blind camera (fallback detector, no table check) turns Dining on the first sure answer, and the AI is not told the table is far", async () => {
  freshCamera();
  const start = fakeNow;
  const ai = deferredAi();
  const ledger = new AiVerifyLedger(ai.send);
  const o = () => obs(1, ledger.hasDish("T1"));
  frames(start + 4_000, o, ledger);
  assert.equal(table().status, "WAITING");
  const job = ledger.ask({ tableId: "T1", reason: "blind", jpeg: "x", reference: null, far: false, blind: true }, fakeNow);
  assert.equal(ai.pending[0].q.far, false, "a well-seen table gets the normal check, not the far-table escalation");
  ai.pending[0].answer({ verdict: "food_or_drinks", confidence: 0.99, evidence: "bowls, plates and cutlery" });
  await job;
  assert.equal(ledger.hasDish("T1"), true);
  frames(start + 8_000, o, ledger);
  assert.equal(table().status, "DINING");
});
