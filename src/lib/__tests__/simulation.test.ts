import { test } from "node:test";
import assert from "node:assert/strict";
import { SimWorld } from "../simulation";

const world = (aiAssisted = true) =>
  new SimWorld({ tableCount: 8, slaMs: 15_000, avgCheckIdr: 85_000, aiAssisted, seed: 7, rush: true });

test("seeded world starts from the floor it is given, not an empty room", () => {
  const w = world();
  w.seed(
    [
      { id: "T1", phase: "seated", guests: 3, sinceMs: 22_000 },
      { id: "T3", phase: "eating", guests: 4, sinceMs: 8_000 },
      { id: "T5", phase: "dirty", guests: 2, sinceMs: 40_000 },
    ],
    [2, 4, 3, 2],
  );
  const obs = w.observe();
  assert.equal(obs.T1.personPresent, true);
  assert.equal(obs.T1.tablewarePresent, false);
  assert.equal(obs.T3.personCount, 4);
  assert.equal(obs.T3.tablewarePresent, true);
  assert.equal(obs.T5.personPresent, false);
  assert.equal(obs.T5.tablewarePresent, true);
  assert.equal(obs.T2.personPresent, false);
  assert.equal(w.queue.length, 4);
  assert.equal(w.tables[0].seatedAt, w.t - 22_000);
});

test("seeding never puts more guests at a table than it has seats", () => {
  const w = world();
  w.seed([{ id: "T2", phase: "seated", guests: 5, sinceMs: 0 }], []); // T2 has 2 seats
  assert.equal(w.tables[1].guests, 2);
});

test("manual seating takes the first party that fits the table", () => {
  const w = world();
  w.seed([], [5, 3, 2]);
  w.command("T2", "seat"); // 2 seats
  assert.equal(w.tables[1].guests, 2);
  assert.deepEqual(w.queue.map((p) => p.guests), [5, 3]);
});

test("manual seating with no party that fits seats a walk-in no larger than the table", () => {
  const w = world();
  w.seed([], [5, 6]);
  w.command("T2", "seat");
  assert.ok(w.tables[1].guests >= 1 && w.tables[1].guests <= 2);
  assert.equal(w.queue.length, 2);
});

test("AI and manual worlds seeded alike get the same door arrivals", () => {
  const a = world(true);
  const m = world(false);
  const floor = [{ id: "T1", phase: "seated" as const, guests: 3, sinceMs: 5_000 }];
  a.seed(floor, [2, 4]);
  m.seed(floor, [2, 4]);
  a.setRunning(true);
  m.setRunning(true);
  const arrivals = (w: SimWorld) => {
    const seen: number[] = [];
    for (let i = 0; i < 240; i++) {
      const before = w.queue.map((p) => p.arrivedAt);
      w.step(250);
      for (const p of w.queue) if (!before.includes(p.arrivedAt)) seen.push(p.arrivedAt);
    }
    return seen;
  };
  assert.deepEqual(arrivals(a), arrivals(m));
});
