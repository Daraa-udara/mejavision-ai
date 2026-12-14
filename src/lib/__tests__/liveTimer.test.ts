import { test } from "node:test";
import assert from "node:assert/strict";
import { activeTimerMs, createTable, defaultConfig, dwellMs, liveCameraConfig, stepTable, timerSeverity, visionPhase } from "../stateMachine";
import { formatClock } from "../economics";
import { cleaningMs, createCvState, stayMs } from "../cv/cvStateMachine";
import { decodeObjects } from "../personDetector";
import { isPlausibleTableware, observeTables, onChair } from "../visionEngine";
import { COCO80, groupOf } from "../visionClasses";
import type { Detection, TableObservation, TableState } from "../types";

const cfg = liveCameraConfig(defaultConfig(12 * 60, 1.5, 5));
const ROI = { x: 0.3, y: 0.3, w: 0.3, h: 0.3 };
const obs = (people: number, ware: string[] = []): TableObservation => ({
  personPresent: people > 0,
  personCount: people,
  tablewarePresent: ware.length > 0,
  tablewareLabels: ware,
  plateScore: 0,
});

/** Feeds one observation every 100 ms (the engine's tick) from `from` to `to` ms. */
function run(t: TableState, from: number, to: number, o: (ms: number) => TableObservation) {
  for (let ms = from; ms <= to; ms += 100) t = stepTable(t, o(ms), ms, cfg).table;
  return t;
}

test("live camera timings: 2.5 s to confirm seating, 8 s grace", () => {
  assert.equal(cfg.dwellMs, 2_500);
  assert.equal(cfg.graceMs, 8_000);
});

test("a passer-by never starts the timer; a guest does after 2.5 s, counted from when they sat", () => {
  let t = createTable("T1", "Meja 1", "A", ROI, 0);
  t = run(t, 0, 1_500, () => obs(1)); // walks past for 1.5 s
  assert.equal(visionPhase(t, 1_500, cfg), "SEATING_PENDING");
  t = run(t, 1_600, 4_000, () => obs(0));
  assert.equal(t.status, "AVAILABLE");
  assert.equal(visionPhase(t, 4_000, cfg), "EMPTY");

  // Sits down at 10 s; one missed frame at 11 s is tolerated.
  t = run(t, 10_000, 12_400, (ms) => obs(ms === 11_000 ? 0 : 1));
  assert.equal(t.status, "AVAILABLE", "not yet 2.5 s");
  t = run(t, 12_500, 12_600, () => obs(1));
  assert.equal(t.status, "WAITING");
  assert.equal(t.seatedAt, 10_000, "the timer counts from the moment they sat down");
  assert.equal(visionPhase(t, 12_600, cfg), "WAITING");
  assert.equal(Math.round(dwellMs(t, 70_000) / 1000), 60);
});

test("food moves a seated party to Dining; the dwell timer keeps running", () => {
  let t = run(createTable("T1", "Meja 1", "A", ROI, 0), 0, 3_000, () => obs(2));
  t = run(t, 3_100, 10_000, () => obs(2, ["bowl"]));
  assert.equal(t.status, "DINING");
  assert.equal(visionPhase(t, 10_000, cfg), "DINING");
  assert.equal(dwellMs(t, 10_000), 10_000);
});

test("out of view: 8 s grace keeps the timer; back in time, it carries on", () => {
  let t = run(createTable("T1", "Meja 1", "A", ROI, 0), 0, 3_000, () => obs(1));
  t = run(t, 3_100, 9_000, () => obs(1, ["cup"]));
  t = run(t, 9_100, 15_000, () => obs(0, ["cup"])); // gone 6 s
  assert.equal(visionPhase(t, 15_000, cfg), "VACATING_GRACE");
  assert.equal(t.status, "DINING");
  t = run(t, 15_100, 16_000, () => obs(1, ["cup"]));
  assert.equal(visionPhase(t, 16_000, cfg), "DINING");
  assert.equal(t.seatedAt, 0, "same party, same timer");
});

test("left with things on the table: Needs cleaning, timer frozen; cleared: Empty", () => {
  let t = run(createTable("T1", "Meja 1", "A", ROI, 0), 0, 3_000, () => obs(1));
  t = run(t, 3_100, 60_000, () => obs(1, ["cup", "pizza"]));
  t = run(t, 60_100, 69_000, () => obs(0, ["cup"]));
  assert.equal(t.status, "DIRTY");
  assert.equal(visionPhase(t, 69_000, cfg), "NEEDS_CLEANING");
  assert.equal(dwellMs(t, 69_000), 60_000, "frozen at the moment they were last seen");
  assert.equal(dwellMs(t, 500_000), 60_000);
  t = run(t, 69_100, 80_000, () => obs(0));
  assert.equal(t.status, "AVAILABLE");
  assert.equal(visionPhase(t, 80_000, cfg), "EMPTY");
  assert.equal(dwellMs(t, 80_000), 0);
});

test("left a clear table: straight back to Empty", () => {
  let t = run(createTable("T1", "Meja 1", "A", ROI, 0), 0, 30_000, () => obs(1));
  t = run(t, 30_100, 40_000, () => obs(0));
  assert.equal(t.status, "AVAILABLE");
  assert.equal(t.seatedAt, null);
});

test("timer colour: amber from 75% of the limit, red past it", () => {
  const limits = { slaMs: 12 * 60_000, maxDwellMs: 120 * 60_000, resetMs: 5 * 60_000 };
  const waiting = { ...createTable("T1", "Meja 1", "A", ROI, 0), status: "WAITING" as const, waitStart: 0, seatedAt: 0 };
  assert.equal(timerSeverity(waiting, 5 * 60_000, limits), "ok");
  assert.equal(timerSeverity(waiting, 10 * 60_000, limits), "warn");
  assert.equal(timerSeverity(waiting, 13 * 60_000, limits), "alert");
  const dirty = { ...createTable("T1", "Meja 1", "A", ROI, 0), status: "DIRTY" as const, dirtySince: 0 };
  assert.equal(timerSeverity(dirty, 6 * 60_000, limits), "alert");
});

test("RT-DETR output decodes into the six groups and drops everything else", () => {
  const n = 5;
  const logits = new Float32Array(n * 80).fill(-9);
  const boxes = new Float32Array(n * 4);
  const put = (q: number, cls: string, logit: number) => {
    logits[q * 80 + COCO80.indexOf(cls as (typeof COCO80)[number])] = logit;
    boxes.set([0.5, 0.5, 0.2, 0.2], q * 4);
  };
  put(0, "dining table", 1.5);
  put(1, "fork", -1); // sigmoid 0.27: above the 0.2 object floor
  put(2, "laptop", 3); // a guest's own thing: kept (Personal), never counts as dining
  put(4, "toilet", 3); // not a restaurant class
  put(3, "person", -0.8); // 0.31: below the person floor
  const out = decodeObjects(logits, boxes);
  assert.deepEqual(out.map((d) => d.label).sort(), ["dining table", "fork", "laptop"]);
  assert.equal(groupOf("laptop"), "personal");
  assert.equal(groupOf("dining table"), "table");
  assert.equal(groupOf("fork"), "utensil");
  assert.equal(groupOf("pizza"), "food");
  assert.equal(groupOf("toilet"), null);
});

const det = (label: string, x: number, y: number, w: number, h: number, score = 0.8): Detection => ({ label, score, x, y, w, h, source: "coco" });

test("seated: someone moving about still counts while sitting on a chair at the table", () => {
  const table = createTable("T1", "Meja 1", "A", ROI, 0);
  const guest = det("person", 0.32, 0.18, 0.1, 0.3); // upper body over the table edge
  const chair = det("chair", 0.31, 0.3, 0.12, 0.16);
  assert.equal(onChair(guest, [chair]), true);
  const live = { large: 0.35, small: 0.25, cutlery: false };
  const still = new Set<Detection>(); // the tracker saw them move
  const withChair = observeTables([table], [guest, chair], new Map(), new Map(), 0, 4000, still, undefined, 8000, live);
  assert.equal(withChair.T1.personCount, 1);
  const noChair = observeTables([table], [guest], new Map(), new Map(), 0, 4000, still, undefined, 8000, live);
  assert.equal(noChair.T1.personCount, 0, "moving and no chair: a passer-by");
});

test("utensils and food are counted; cutlery only counts as 'used' when switched on", () => {
  const table = createTable("T1", "Meja 1", "A", ROI, 0);
  const items = [det("fork", 0.35, 0.4, 0.02, 0.05), det("knife", 0.4, 0.4, 0.02, 0.05), det("cup", 0.5, 0.35, 0.03, 0.04), det("pizza", 0.42, 0.45, 0.08, 0.06)];
  const off = observeTables([table], items, new Map(), new Map(), 0, 4000, new Set(), undefined, 8000, { large: 0.35, small: 0.25, cutlery: false });
  assert.deepEqual(off.T1.counts, { utensils: 3, food: 1, chairs: 0 });
  assert.deepEqual(off.T1.tablewareLabels.sort(), ["cup", "pizza"]);
  const on = observeTables([table], items, new Map(), new Map(), 0, 4000, new Set(), undefined, 8000, { large: 0.35, small: 0.25, cutlery: true });
  assert.deepEqual(on.T1.tablewareLabels.sort(), ["cup", "fork", "knife", "pizza"]);
  assert.equal(isPlausibleTableware(items[0], ROI), false, "the demo keeps ignoring cutlery");
  const shy = observeTables([table], [det("cup", 0.5, 0.35, 0.03, 0.04, 0.2)], new Map(), new Map(), 0, 4000, new Set(), undefined, 8000, { large: 0.35, small: 0.25, cutlery: false });
  assert.equal(shy.T1.counts!.utensils, 0, "below the small-object confidence");
});

test("Live Floor Telemetry: an AVAILABLE table shows 00:00, like the camera overlay and What the AI Sees", () => {
  // Free for 13 s (the case seen at 00:19 of the demo clip): no timer runs on a free table.
  const t = createTable("T1", "Meja 1", "A", ROI, 6_000, 4);
  assert.equal(t.status, "AVAILABLE");
  assert.equal(activeTimerMs(t, 19_000), 0);
  assert.equal(formatClock(activeTimerMs(t, 19_000)), "00:00");
  // The camera side agrees: an empty table's stay and cleaning timers are 0.
  const cv = createCvState(6_000);
  assert.equal(stayMs(cv, 19_000), 0);
  assert.equal(cleaningMs(cv, 19_000), 0);
  // Timers that do run are unchanged: a waiting party counts from when they sat.
  const waiting = { ...t, status: "WAITING" as const, waitStart: 10_000 };
  assert.equal(formatClock(activeTimerMs(waiting, 19_000)), "00:09");
});
