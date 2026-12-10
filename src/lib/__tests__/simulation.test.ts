import { test } from "node:test";
import assert from "node:assert/strict";
import { SimWorld } from "../simulation";

const world = (aiAssisted = true) =>
  new SimWorld({ tableCount: 8, slaMs: 12 * 60_000, avgCheckIdr: 85_000, aiAssisted, seed: 7, rush: true });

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
      w.step(30_000);
      for (const p of w.queue) if (!before.includes(p.arrivedAt)) seen.push(p.arrivedAt);
    }
    return seen;
  };
  const seen = arrivals(a);
  assert.ok(seen.length > 5, `only ${seen.length} arrivals in two hours`);
  assert.deepEqual(seen, arrivals(m));
});

import { RUSH_MS, RUSH_PRESETS, rushCurve } from "../simulation";

const scenario = (over: Partial<typeof RUSH_PRESETS.lunch> = {}, aiAssisted = true, seed = 7) =>
  new SimWorld({ tableCount: 8, slaMs: 12 * 60_000, avgCheckIdr: 85_000, aiAssisted, seed, rush: true, assumptions: { ...RUSH_PRESETS.lunch, ...over } });

test("a party goes through order, kitchen, food at the pass and serving before eating", () => {
  const w = scenario();
  w.seed([{ id: "T1", phase: "seated", guests: 2, sinceMs: 0 }], []);
  w.setRunning(true);
  const seen: string[] = [];
  for (let i = 0; i < 3600 && w.tables[0].phase === "seated"; i++) {
    const st = w.stages().T1;
    if (seen[seen.length - 1] !== st) seen.push(st);
    w.step(1000);
  }
  assert.equal(w.tables[0].phase, "eating");
  assert.deepEqual(seen, ["needs_waiter", "ordering", "in_kitchen", "food_ready", "serving"]);
});

test("one waiter can only do one job: the others wait", () => {
  const w = scenario({ waiters: 1 });
  w.seed(["T1", "T3", "T5", "T7"].map((id) => ({ id, phase: "seated" as const, guests: 2, sinceMs: 0 })), []);
  w.setRunning(true);
  w.step(60_000); // everyone noticed (AI: under a minute), one order taken at a time
  const st = Object.values(w.stages());
  assert.equal(st.filter((s) => s === "ordering").length, 1);
  assert.equal(st.filter((s) => s === "needs_waiter").length, 3);
  assert.equal(w.stats.staffBusy, 1);
});

test("with one cook, orders queue in the kitchen", () => {
  const w = scenario({ waiters: 6, cooks: 1, cookMinutes: 10 });
  w.seed(["T1", "T3", "T5", "T7"].map((id) => ({ id, phase: "seated" as const, guests: 2, sinceMs: 0 })), []);
  w.setRunning(true);
  w.step(4 * 60_000); // orders all taken; the first dish needs 7+ minutes
  // (New guests may arrive meanwhile: look at the four seated here.)
  const st = w.stages();
  assert.deepEqual(["T1", "T3", "T5", "T7"].map((id) => st[id]), ["in_kitchen", "in_kitchen", "in_kitchen", "in_kitchen"]);
  assert.ok(w.stats.kitchenOrders >= 4);
});

test("scenario changes apply live: staff on shift follow the slider", () => {
  const w = scenario({ waiters: 3 });
  assert.equal(w.stats.staffTotal, 3);
  w.setAssumptions({ ...w.a, waiters: 5 });
  assert.equal(w.stats.staffTotal, 5);
  w.setAssumptions({ ...w.a, waiters: 1 });
  assert.equal(w.stats.staffTotal, 1);
});

test("the rush curve builds, peaks and eases off", () => {
  assert.ok(rushCurve("lunch", 0) < rushCurve("lunch", 0.3));
  assert.ok(rushCurve("lunch", 0.3) > rushCurve("lunch", 0.9));
  assert.equal(rushCurve("dinner", 2), rushCurve("dinner", 1));
});

test("over a full rush, AI alerts beat noticing by eye on SLA and lost money", () => {
  let ai = 0, man = 0, aiLost = 0, manLost = 0;
  for (const seed of [1, 2, 3, 4]) {
    const a = scenario({}, true, seed);
    const m = scenario({}, false, seed);
    a.setRunning(true);
    m.setRunning(true);
    a.step(RUSH_MS);
    m.step(RUSH_MS);
    ai += a.stats.slaMet / a.stats.slaTotal;
    man += m.stats.slaMet / m.stats.slaTotal;
    aiLost += a.stats.lostRevenueIdr;
    manLost += m.stats.lostRevenueIdr;
  }
  assert.ok(ai > man, `SLA ${ai / 4} vs ${man / 4}`);
  assert.ok(aiLost < manLost, `lost ${aiLost} vs ${manLost}`);
});

test("when staff notice as fast as the AI alert, most of the gap closes", () => {
  const gap = (manualNoticeMinutes: number) => {
    let d = 0;
    for (const seed of [1, 2, 3]) {
      const a = scenario({ manualNoticeMinutes }, true, seed);
      const m = scenario({ manualNoticeMinutes }, false, seed);
      a.setRunning(true);
      m.setRunning(true);
      a.step(RUSH_MS);
      m.step(RUSH_MS);
      d += a.stats.slaMet / a.stats.slaTotal - m.stats.slaMet / m.stats.slaTotal;
    }
    return d / 3;
  };
  assert.ok(gap(0.5) < gap(4) / 2, `gap at 0.5 min ${gap(0.5)} vs at 4 min ${gap(4)}`);
});

import { tableWalkawayMs, MINUTE } from "../timing";
import { formatClock } from "../economics";

test("the timer system is realistic restaurant time", () => {
  const sla = 12 * MINUTE;
  assert.equal(tableWalkawayMs(sla), 25 * MINUTE, "guests give up at about twice the SLA");
  assert.ok(tableWalkawayMs(sla, true) > tableWalkawayMs(sla), "a voucher buys patience");
  assert.equal(RUSH_MS, 120 * MINUTE);
  assert.equal(formatClock(142 * MINUTE), "2:22:00");
});

test("over a rush, meals take 30-55 minutes and the first item mostly lands inside the SLA", () => {
  const w = scenario({}, true, 3);
  w.setRunning(true);
  const seatedAt = new Map<string, number>();
  const meals: number[] = [];
  for (let t = 0; t < RUSH_MS; t += 30_000) {
    w.step(30_000);
    for (const tb of w.tables) {
      if (tb.phase === "eating" && !seatedAt.has(tb.id)) seatedAt.set(tb.id, w.t);
      if (tb.phase !== "eating" && seatedAt.has(tb.id)) {
        meals.push(w.t - seatedAt.get(tb.id)!);
        seatedAt.delete(tb.id);
      }
    }
  }
  assert.ok(meals.length >= 8);
  for (const m of meals) assert.ok(m >= 29 * MINUTE && m <= 56 * MINUTE, `meal of ${m / MINUTE} min`);
  assert.ok(w.stats.slaMet / w.stats.slaTotal > 0.7);
});

import { AI as AI_PROFILE, MANUAL as MANUAL_PROFILE } from "../economics";

test("analytics profiles match what the simulator measures", () => {
  const measure = (aiAssisted: boolean) => {
    const waits: number[] = [];
    let dirty = 0, dirtyN = 0, met = 0, total = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const w = new SimWorld({ tableCount: 8, slaMs: 12 * 60_000, avgCheckIdr: 85_000, aiAssisted, seed, rush: false, assumptions: { ...RUSH_PRESETS.lunch } });
      w.setRunning(true);
      const seated = new Map<string, number>();
      for (let t = 0; t < RUSH_MS; t += 10_000) {
        w.step(10_000);
        for (const tb of w.tables) {
          if (tb.phase === "seated" && !seated.has(tb.id)) seated.set(tb.id, tb.seatedAt);
          if (tb.phase !== "seated" && seated.has(tb.id)) {
            if (tb.phase === "eating") waits.push(w.t - seated.get(tb.id)!);
            seated.delete(tb.id);
          }
        }
      }
      dirty += w.stats.dirtyIdleMs;
      dirtyN += w.stats.dirtyCount;
      met += w.stats.slaMet;
      total += w.stats.slaTotal;
    }
    return { serve: waits.reduce((a, b) => a + b, 0) / waits.length / 60_000, dirty: dirty / dirtyN / 60_000, sla: met / total };
  };
  for (const [ai, p] of [[false, MANUAL_PROFILE], [true, AI_PROFILE]] as const) {
    const m = measure(ai);
    assert.ok(Math.abs(m.serve - p.waitToServeMins) < 1, `${p.label} serve ${m.serve} vs ${p.waitToServeMins}`);
    assert.ok(Math.abs(m.dirty - p.dirtyIdleMins) < 0.75, `${p.label} dirty ${m.dirty} vs ${p.dirtyIdleMins}`);
    assert.ok(Math.abs(m.sla - p.slaCompliance) < 0.08, `${p.label} SLA ${m.sla} vs ${p.slaCompliance}`);
  }
});
