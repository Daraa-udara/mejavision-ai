import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CV_CONFIG,
  applyCvManual,
  cleaningMs,
  createCvState,
  cvSeverity,
  stayMs,
  stepCv,
  type CvEvent,
  type CvInput,
  type CvTableState,
} from "../cv/cvStateMachine";
import { tableEvidence } from "../cv/evidence";
import { restoreTables } from "../cv/restore";
import { createTable } from "../stateMachine";
import { emptyKpis, getState, setState } from "../store";
import { floorEngine } from "../floorEngine";
import { quadFromRoi } from "../cv/geometry";

const none: CvInput = { seated: 0, dish: false, utensils: 0, surfaceDirty: false };

/** Steps the machine every 100 ms from `from` to `to` (inclusive), collecting events. */
function run(s: CvTableState, from: number, to: number, input: (ms: number) => CvInput, events: CvEvent[] = []) {
  for (let ms = from; ms <= to; ms += 100) {
    const r = stepCv(s, input(ms), ms, CV_CONFIG);
    s = r.state;
    events.push(...r.events);
  }
  return s;
}

/** A party seated at t=-1000 and confirmed (WAITING) by t=3000. */
function seated(): CvTableState {
  return run(createCvState(-1000), -1000, 3000, () => ({ ...none, seated: 2 }));
}

test("1. a 1-frame detection drop does not break the 3.5 s seating confirmation", () => {
  assert.equal(CV_CONFIG.seatConfirmMs, 3500);
  const ev: CvEvent[] = [];
  let s = run(createCvState(0), 0, 3400, (ms) => ({ ...none, seated: ms === 1200 ? 0 : 1 }), ev);
  assert.equal(s.phase, "SEATING_PENDING", "not yet 3.5 s");
  s = run(s, 3500, 3600, () => ({ ...none, seated: 1 }), ev);
  assert.equal(s.phase, "WAITING");
  assert.equal(s.seatedAt, 0, "back-dated to the first sighting");
  assert.deepEqual(ev.filter((e) => e.kind === "SEATED").length, 1);
  // A longer gap (1.5 s) does start over.
  let t = run(createCvState(0), 0, 1000, () => ({ ...none, seated: 1 }));
  t = run(t, 1100, 2600, () => none);
  assert.equal(t.phase, "EMPTY");
});

test("seating is confirmed after 3.5 s seen seated, and back-dated to the guest's arrival at the table (at most 30 s)", () => {
  let s = run(createCvState(0), 10_000, 13_000, () => ({ ...none, seated: 1, arrivedAt: 6_000 }));
  assert.equal(s.phase, "SEATING_PENDING", "an early arrival does not skip the confirmation");
  s = run(s, 13_100, 13_500, () => ({ ...none, seated: 1, arrivedAt: 6_000 }));
  assert.equal(s.phase, "WAITING");
  assert.equal(s.seatedAt, 6_000);
});

test("2. a laptop and a phone keep the table WAITING: never Dining, never Needs cleaning", () => {
  const ev = tableEvidence(
    [
      { label: "laptop", x: 0.4, y: 0.4, w: 0.1, h: 0.06 },
      { label: "cell phone", x: 0.52, y: 0.42, w: 0.02, h: 0.03 },
      { label: "book", x: 0.45, y: 0.5, w: 0.05, h: 0.04 },
    ],
    { cutlery: false, loneBottle: false },
  );
  assert.equal(ev.dish, false);
  assert.equal(ev.utensils, 0);
  assert.equal(ev.personal, 3);
  let s = seated();
  s = run(s, 3100, 60_000, () => ({ seated: 1, dish: ev.dish, utensils: ev.utensils, surfaceDirty: false }));
  assert.equal(s.phase, "WAITING");
  // They pack up and leave: the table is free, not "needs cleaning".
  s = run(s, 60_100, 70_000, () => none);
  assert.equal(s.phase, "EMPTY");
});

test("a lone bottle only counts as Dining when switched on; cutlery only counts as used when switched on", () => {
  const bottle = [{ label: "bottle", x: 0.4, y: 0.4, w: 0.02, h: 0.06 }];
  assert.equal(tableEvidence(bottle, { cutlery: false, loneBottle: false }).dish, false);
  assert.equal(tableEvidence(bottle, { cutlery: false, loneBottle: true }).dish, true);
  assert.equal(tableEvidence(bottle, { cutlery: false, loneBottle: false }).utensils, 0, "a water or sauce bottle alone is not leftovers");
  assert.equal(tableEvidence(bottle, { cutlery: false, loneBottle: false }).utensilsAll, 1);
  const laid = [{ label: "fork", x: 0.4, y: 0.4, w: 0.01, h: 0.05 }, { label: "knife", x: 0.42, y: 0.4, w: 0.01, h: 0.05 }];
  assert.equal(tableEvidence(laid, { cutlery: false, loneBottle: false }).utensils, 0);
  assert.equal(tableEvidence(laid, { cutlery: false, loneBottle: false }).utensilsAll, 2);
  assert.equal(tableEvidence(laid, { cutlery: true, loneBottle: false }).utensils, 2);
  assert.equal(tableEvidence([{ label: "plated_item", x: 0.4, y: 0.4, w: 0.1, h: 0.1 }], { cutlery: false, loneBottle: false }).dish, true);
});

test("Dining needs 2.0 s of a dish; a dish already there at seating goes straight to DINING", () => {
  let s = seated();
  s = run(s, 3100, 4000, () => ({ ...none, seated: 2, dish: true }));
  assert.equal(s.phase, "WAITING", "under 2 s");
  s = run(s, 4100, 5200, () => ({ ...none, seated: 2, dish: true }));
  assert.equal(s.phase, "DINING");
  // Camera started mid-meal.
  const ev: CvEvent[] = [];
  const boot = run(createCvState(0), 0, 3500, () => ({ ...none, seated: 2, dish: true }), ev);
  assert.equal(boot.phase, "DINING");
  assert.ok(ev.some((e) => e.kind === "SERVED" && e.boot));
});

test("4. a hand over the food during DINING never sends the table back to WAITING", () => {
  let s = seated();
  s = run(s, 3100, 6000, () => ({ ...none, seated: 2, dish: true }));
  assert.equal(s.phase, "DINING");
  // The food is hidden for 20 s (arms, a waiter leaning over).
  s = run(s, 6100, 26_000, () => ({ ...none, seated: 2 }));
  assert.equal(s.phase, "DINING");
});

test("away grace: out of view up to 8 s keeps the timer; back in time, the session carries on", () => {
  let s = seated();
  s = run(s, 3100, 6000, () => ({ ...none, seated: 1, dish: true }));
  s = run(s, 6100, 12_000, () => ({ ...none, dish: true }));
  assert.equal(s.phase, "AWAY_GRACE");
  assert.equal(stayMs(s, 12_000), 13_000, "the timer keeps running (seated at -1 s)");
  s = run(s, 12_100, 13_000, () => ({ ...none, seated: 1, dish: true }));
  assert.equal(s.phase, "DINING");
  assert.equal(s.seatedAt, -1_000);
});

test("5. leaving with food freezes the stay, starts cleaning from 00:00, and resets after 3.0 s clear", () => {
  const ev: CvEvent[] = [];
  let s = seated();
  s = run(s, 3100, 600_000, () => ({ ...none, seated: 2, dish: true }), ev);
  // Last seen at 600 s; out of view for 8 s.
  s = run(s, 600_100, 608_100, () => ({ ...none, dish: true, utensils: 2 }), ev);
  assert.equal(s.phase, "NEEDS_CLEANING");
  assert.equal(s.finalStayMs, 601_000, "frozen at the moment they were last seen (seated at -1 s)");
  assert.equal(stayMs(s, 700_000), 601_000);
  assert.equal(cleaningMs(s, s.cleaningSince!), 0, "the cleaning timer starts at 00:00");
  assert.equal(cleaningMs(s, s.cleaningSince! + 65_000), 65_000);
  // Cleared, but a cup flickers back once: the 3 s starts over.
  const t0 = s.cleaningSince! + 60_000;
  s = run(s, t0, t0 + 2_000, () => none, ev);
  s = run(s, t0 + 2_100, t0 + 2_100, () => ({ ...none, utensils: 1 }), ev);
  s = run(s, t0 + 2_200, t0 + 5_100, () => none, ev);
  assert.equal(s.phase, "NEEDS_CLEANING", "under 3 s of continuously clear table");
  s = run(s, t0 + 5_200, t0 + 5_400, () => none, ev);
  assert.equal(s.phase, "EMPTY");
  const turn = ev.find((e) => e.kind === "TURN");
  assert.ok(turn && turn.kind === "TURN");
  assert.equal(turn.turn.peakGuests, 2);
  assert.equal(turn.turn.waitMs, 6_100, "seated at -1 s, food from 3.1 s, served after 2 s of it");
  assert.ok(Math.abs(turn.turn.cleaningMs - 65_200) <= 200);
});

test("leaving a clear table completes the turn without cleaning", () => {
  const ev: CvEvent[] = [];
  let s = seated();
  s = run(s, 3100, 30_000, () => ({ ...none, seated: 1 }), ev);
  s = run(s, 30_100, 40_000, () => none, ev);
  assert.equal(s.phase, "EMPTY");
  const left = ev.find((e) => e.kind === "LEFT");
  assert.ok(left && left.kind === "LEFT" && left.walkaway, "left before anything was served: a walk-away");
  const turn = ev.find((e) => e.kind === "TURN");
  assert.ok(turn && turn.kind === "TURN" && turn.turn.cleaningMs === 0 && !turn.turn.served);
});

test("things left on an empty table for 4 s make it need cleaning (no turn)", () => {
  const ev: CvEvent[] = [];
  const s = run(createCvState(0), 0, 4100, () => ({ ...none, dish: true }), ev);
  assert.equal(s.phase, "NEEDS_CLEANING");
  assert.ok(ev.some((e) => e.kind === "STRAY_ITEMS"));
  const cleaned = applyCvManual(s, "clean", 5000);
  assert.equal(cleaned.state.phase, "EMPTY");
  assert.ok(!cleaned.events.some((e) => e.kind === "TURN"), "no party, no turn");
});

test("timer colours: waiting vs SLA, needs cleaning vs 5 minutes (amber at 03:45, red at 05:00)", () => {
  const l = { slaMs: 12 * 60_000, maxStayMs: 120 * 60_000, resetMs: 5 * 60_000 };
  const s = seated();
  assert.equal(cvSeverity(s, 5 * 60_000, l), "ok");
  assert.equal(cvSeverity(s, 9 * 60_000, l), "warn");
  assert.equal(cvSeverity(s, 13 * 60_000, l), "alert");
  const dirty = applyCvManual(applyCvManual(s, "serve", 10_000).state, "leave", 20_000).state;
  assert.equal(dirty.phase, "NEEDS_CLEANING");
  assert.equal(cvSeverity(dirty, 20_000 + 3 * 60_000, l), "ok");
  assert.equal(cvSeverity(dirty, 20_000 + 225_000, l), "warn");
  assert.equal(cvSeverity(dirty, 20_000 + 300_000, l), "alert");
});

test("6. reloading the page restores live elapsed timers accurately", () => {
  // Seated at clock 1 000 on the old page; saved at clock 61 000, wall time W.
  const W = 1_765_000_000_000;
  const table = { ...createTable("T1", "Meja 1", "A", { x: 0.3, y: 0.3, w: 0.2, h: 0.2 }, 0), cv: { ...seated(), seatedAt: 1_000 } };
  // New page: its clock reads 250 ms, 5 s of wall time later.
  const r = restoreTables([table], 61_000, W, 250, W + 5_000);
  assert.equal(r.fresh, false);
  assert.equal(stayMs(r.tables[0].cv!, 250), 65_000, "60 s before the save + 5 s during the reload");
  // Closed for over 10 minutes: the tables start fresh (zones kept).
  const old = restoreTables([table], 61_000, W, 250, W + 11 * 60_000);
  assert.equal(old.fresh, true);
  assert.equal(old.tables[0].cv!.phase, "EMPTY");
  assert.deepEqual(old.tables[0].roi, table.roi);
});

test("new guests sitting at an uncleaned table end that turn and start their own", () => {
  const ev: CvEvent[] = [];
  let s = applyCvManual(applyCvManual(seated(), "serve", 10_000).state, "leave", 20_000).state;
  s = run(s, 20_100, 23_700, () => ({ ...none, seated: 2, dish: true }), ev);
  assert.equal(s.phase, "WAITING", "leftovers are not their meal yet");
  assert.ok(ev.some((e) => e.kind === "TURN"));
  s = run(s, 23_800, 26_000, () => ({ ...none, seated: 2, dish: true }), ev);
  assert.equal(s.phase, "DINING");
});

test("a guest seen walking away leaves after 2.5 s; one who vanished in place gets the full 8 s", () => {
  let walked = seated();
  walked = run(walked, 3100, 6000, () => ({ ...none, seated: 2, dish: true }));
  assert.equal(walked.phase, "DINING");
  let hidden = walked;
  walked = run(walked, 6100, 7000, () => ({ ...none, dish: true, leaving: true }));
  walked = run(walked, 7100, 9000, () => ({ ...none, dish: true }));
  assert.equal(walked.phase, "NEEDS_CLEANING", "walked off at 6 s: gone by 8.6 s");
  hidden = run(hidden, 6100, 9000, () => ({ ...none, dish: true }));
  assert.equal(hidden.phase, "AWAY_GRACE", "vanished in place: still held at 9 s");
  hidden = run(hidden, 9100, 14_200, () => ({ ...none, dish: true }));
  assert.equal(hidden.phase, "NEEDS_CLEANING");
});

test("a party already seated when the camera started is confirmed once settled; a new arrival still needs 3.5 s", () => {
  // Mid-service start: seated from the first frame, settled (still 2 s) at 2.5 s.
  let boot = run(createCvState(0), 0, 2400, () => ({ ...none, seated: 2 }));
  assert.equal(boot.phase, "SEATING_PENDING");
  boot = run(boot, 2500, 2500, () => ({ ...none, seated: 2, bootSettled: true }));
  assert.equal(boot.phase, "WAITING", "confirmed at 2.5 s");
  // Someone who arrives later never carries bootSettled: the usual 3.5 s.
  let walkIn = run(createCvState(0), 10_000, 13_400, () => ({ ...none, seated: 1 }));
  assert.equal(walkIn.phase, "SEATING_PENDING");
  walkIn = run(walkIn, 13_500, 13_600, () => ({ ...none, seated: 1 }));
  assert.equal(walkIn.phase, "WAITING");
  // bootSettled with nobody seen does nothing.
  const empty = run(createCvState(0), 0, 1000, () => ({ ...none, bootSettled: true }));
  assert.equal(empty.phase, "EMPTY");
});

test("an accepted AI dish verdict turns a waiting party Dining at once; a raw detector dish still needs 2 s", () => {
  const party = { seated: 2, dish: false, utensils: 0, surfaceDirty: false };
  const waiting = seated();
  assert.equal(waiting.phase, "WAITING");
  // Verified by AI Dish Verify (the ledger already required its confidence / two agreeing answers).
  const ai = stepCv(waiting, { ...party, dish: true, aiDish: true }, 3100, CV_CONFIG);
  assert.equal(ai.state.phase, "DINING", "no 2 s confirmation window for a verified verdict");
  assert.ok(ai.events.some((e) => e.kind === "SERVED"));
  // The detector alone: a cup seen for 1.9 s is not yet a meal, 2 s is.
  let s = waiting;
  s = run(s, 3100, 5000, () => ({ ...party, dish: true }));
  assert.equal(s.phase, "WAITING", "1.9 s of a raw dish sighting");
  s = run(s, 5100, 5100, () => ({ ...party, dish: true }));
  assert.equal(s.phase, "DINING");
});

test("a party seated before the camera started, with the AI's dish answer in, is confirmed straight to Dining", () => {
  let s = createCvState(0);
  const events: CvEvent[] = [];
  s = run(s, 0, 300, () => ({ seated: 2, dish: false, utensils: 0, surfaceDirty: false, arrivedAt: 0 }), events);
  assert.equal(s.phase, "SEATING_PENDING");
  s = run(s, 400, 400, () => ({ seated: 2, dish: false, utensils: 0, surfaceDirty: false, arrivedAt: 0, bootSettled: true, aiDish: true }), events);
  assert.equal(s.phase, "DINING");
  const served = events.find((e) => e.kind === "SERVED");
  assert.ok(served && served.kind === "SERVED" && served.boot, "served before the camera started: no wait is measured");
});

test("a 3-second WAITING flicker that leaves with no dish is neither a turn nor a walk-away", () => {
  const ev: CvEvent[] = [];
  // Confirmed at 3.5 s, then gone: seated for about 3 s in all before the grace runs out.
  let s = run(createCvState(0), 0, 6_500, (ms) => ({ ...none, seated: ms < 6_500 ? 1 : 0 }), ev);
  assert.equal(s.phase, "WAITING");
  s = run(s, 6_600, 20_000, () => none, ev);
  assert.equal(s.phase, "EMPTY");
  const left = ev.find((e) => e.kind === "LEFT");
  assert.ok(left && left.kind === "LEFT");
  assert.equal(left.walkaway, false, "not a walk-away");
  assert.equal(left.brief, true);
  assert.equal(ev.filter((e) => e.kind === "TURN").length, 0, "no completed turn");
});

test("an unserved party that waited past the minimum and left is a walk-away and a turn", () => {
  const ev: CvEvent[] = [];
  let s = run(createCvState(0), 0, 15_000, (ms) => ({ ...none, seated: ms < 15_000 ? 1 : 0 }), ev);
  s = run(s, 15_100, 30_000, () => none, ev);
  assert.equal(s.phase, "EMPTY");
  const left = ev.find((e) => e.kind === "LEFT");
  assert.ok(left && left.kind === "LEFT" && left.walkaway && !left.brief);
  const turns = ev.filter((e) => e.kind === "TURN");
  assert.equal(turns.length, 1);
  assert.equal(turns[0].kind === "TURN" && turns[0].turn.served, false);
});

test("a brief unserved stay that left things behind: no turn when the table is cleaned either", () => {
  const ev: CvEvent[] = [];
  let s = run(createCvState(0), 0, 6_000, (ms) => ({ ...none, seated: 1, utensils: ms > 4_000 ? 1 : 0 }), ev);
  s = run(s, 6_100, 16_000, () => ({ ...none, utensils: 1 }), ev);
  assert.equal(s.phase, "NEEDS_CLEANING");
  s = run(s, 16_100, 22_000, () => none, ev);
  assert.equal(s.phase, "EMPTY");
  assert.ok(ev.some((e) => e.kind === "CLEANED"));
  assert.equal(ev.filter((e) => e.kind === "TURN").length, 0);
});

test("floor engine: a brief false seat adds no walk-away, no paid turn and no revenue; a real walk-away does", () => {
  const ev: CvEvent[] = [];
  let s = run(createCvState(0), 0, 6_500, (ms) => ({ ...none, seated: ms < 6_500 ? 1 : 0 }));
  s = run(s, 6_600, 20_000, () => none, ev);
  const real: CvEvent[] = [];
  let r = run(createCvState(0), 0, 15_000, (ms) => ({ ...none, seated: ms < 15_000 ? 1 : 0 }));
  r = run(r, 15_100, 30_000, () => none, real);
  // The engine's private event mapping (applyCv), driven directly.
  const applyCv = (floorEngine as unknown as {
    applyCv: (t: unknown, cv: CvTableState, e: CvEvent[], clock: number, k: ReturnType<typeof emptyKpis>, out: unknown[], turns: unknown[]) => unknown;
  }).applyCv.bind(floorEngine);
  const table = createTable("T1", "Meja 1", "A", { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, 0, 4);
  const k = emptyKpis();
  const turns: unknown[] = [];
  applyCv(table, s, ev, 20_000, k, [], turns);
  assert.deepEqual([k.walkaways, k.turns, k.revenueIdr, turns.length], [0, 0, 0, 0], "the flicker counts nowhere");
  applyCv(table, r, real, 30_000, k, [], turns);
  assert.equal(k.walkaways, 1);
  assert.ok(k.lostRevenueIdr > 0);
  assert.equal(turns.length, 1, "one (unserved) camera turn, matching the one walk-away");
});

test("floor engine: the demo clip looping or the page reloading starts a fresh session (turns, alerts, KPIs)", () => {
  try {
    floorEngine.start();
    floorEngine.setSource("demo");
    floorEngine.setQuads([quadFromRoi({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 })], "test zone");
    const turn = { id: "TT1", tableId: "T1", tableName: "Meja 1", waitSec: 3, diningSec: 0, cleaningSec: 0, peakGuests: 1, served: false, slaBreached: false, completedAt: 1, source: "demo" as const };
    const simTurn = { ...turn, id: "TT2", source: "sim" as const };
    const dirty = () => setState({ turns: [turn, simTurn], kpis: { ...emptyKpis(), turns: 8, walkaways: 0, revenueIdr: 680_000 } });

    // The clip loops: VisionMonitor's onLoop.
    dirty();
    floorEngine.resetTableStates("demo clip replay 2", true);
    assert.equal(getState().kpis.turns, 0);
    assert.deepEqual(getState().turns.map((t) => t.id), ["TT2"], "only this source's turns go");
    assert.equal(getState().tables.length, 1, "the zones stay");

    // A page reload: the engine resumes the saved source with keepKpis.
    dirty();
    floorEngine.setSource("demo", true);
    assert.equal(getState().kpis.turns, 0);
    assert.deepEqual(getState().turns.map((t) => t.id), ["TT2"]);
    assert.equal(getState().tables.length, 1, "the calibrated zones are kept, their state is not");
    assert.equal(getState().tables[0].status, "AVAILABLE");

    // A live camera keeps its session over a reload (its guests were still sitting there).
    floorEngine.setSource("webcam");
    setState({ turns: [{ ...turn, source: "webcam" }], kpis: { ...emptyKpis(), turns: 2 } });
    floorEngine.setSource("webcam", true);
    assert.equal(getState().kpis.turns, 2);
    assert.equal(getState().turns.length, 1);
  } finally {
    floorEngine.stop();
  }
});
