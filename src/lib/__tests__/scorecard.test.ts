import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraConfig, defaultConfig } from "../stateMachine";
import { CAFE_TRUTH, CLIP_END, type TruthTable } from "../eval/cafeTruth";
import { expectedTimeline, scoreRun, summarize, type FrameRecord } from "../eval/scorecard";
import { DEMO_ZONE_KEYS } from "../cafeCctv";

const cfg = cameraConfig(defaultConfig(15));

test("answer key covers every calibrated zone exactly once", () => {
  assert.deepEqual([...CAFE_TRUTH.map((t) => t.key)].sort(), [...DEMO_ZONE_KEYS].sort());
});

test("expected timeline: seated guest with food dines, then leftovers make it dirty", () => {
  const exp = expectedTimeline(CAFE_TRUTH, cfg);
  const benchRight = exp.get("bench-right")!;
  const at = (t: number) => benchRight[Math.round(t / 0.1)].status;
  assert.equal(at(1), "AVAILABLE"); // still within the 3 s dwell
  assert.equal(at(10), "DINING");
  assert.equal(at(20), "DINING"); // within the 10 s grace after he left at 0:15
  assert.equal(at(30), "DIRTY");
  const empty = exp.get("bench-left")!;
  assert.ok(empty.every((s) => s.status === "AVAILABLE"));
  const wall = exp.get("wall")!; // seated, no food → waiting, then urgent after the SLA
  assert.equal(wall[Math.round(10 / 0.1)].status, "WAITING");
  assert.equal(wall[Math.round(25 / 0.1)].status, "URGENT");
  assert.match(summarize(benchRight), /^Available 0-3s → Dining 3-\d+s → Dirty \d+-35s$/);
});

/** A run that sees exactly the answer key, rendered through the same state machine. */
function perfectRun(truth: TruthTable[]): FrameRecord[] {
  const exp = expectedTimeline(truth, cfg);
  const frames: FrameRecord[] = [];
  for (let t = 0; t <= CLIP_END; t += 0.5) {
    frames.push({
      t,
      tables: truth.map((tt, i) => ({
        key: tt.key,
        name: `Meja ${i + 1}`,
        status: exp.get(tt.key)![Math.round(t / 0.1)].status,
        personCount: tt.occupied.some(([a, b]) => t >= a && t < b) ? 1 : 0,
        tableware: tt.food.some(([a, b]) => t >= a && t < b),
      })),
    });
  }
  return frames;
}

test("perfect eyesight scores 100", () => {
  const r = scoreRun(CAFE_TRUTH, perfectRun(CAFE_TRUTH), [], cfg);
  assert.equal(r.overall, 100);
  assert.equal(r.occupancy, 100);
  assert.equal(r.food, 100);
  assert.equal(r.falseDirty, 0);
  assert.ok(r.moments.every((m) => m.actualT !== null));
});

test("a false dirty and a missed guest are counted and named", () => {
  const frames = perfectRun(CAFE_TRUTH).map((f) => ({
    t: f.t,
    tables: f.tables.map((x) =>
      x.key === "centre" && f.t >= 20
        ? { ...x, status: "DIRTY" as const, tableware: true }
        : x.key === "lamp"
          ? { ...x, status: "AVAILABLE" as const, personCount: 0 }
          : x,
    ),
  }));
  const r = scoreRun(CAFE_TRUTH, frames, [{ t: 30, key: "wall", kind: "WALKAWAY" }], cfg);
  assert.equal(r.falseDirty, 1);
  assert.equal(r.falseWalkaways, 1);
  const centre = r.tables.find((t) => t.key === "centre")!;
  assert.ok(centre.status < 60 && centre.status > 30);
  assert.match(centre.mistakes[0], /^Dirty at 20\.0-/);
  const lamp = r.tables.find((t) => t.key === "lamp")!;
  assert.equal(lamp.occupancy, 0);
  assert.ok(r.overall < 90);
});

test("tolerance: being 1.5 s late on a change is not a mistake", () => {
  const exp = expectedTimeline(CAFE_TRUTH, cfg);
  const frames = perfectRun(CAFE_TRUTH).map((f) => ({
    t: f.t,
    tables: f.tables.map((x) => ({ ...x, status: exp.get(x.key)![Math.max(0, Math.round((f.t - 1.5) / 0.1))].status })),
  }));
  assert.equal(scoreRun(CAFE_TRUTH, frames, [], cfg).overall, 100);
});
