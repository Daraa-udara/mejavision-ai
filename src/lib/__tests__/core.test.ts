import { test } from "node:test";
import assert from "node:assert/strict";
import { applyManualEvent, createTable, defaultConfig, stepTable } from "../stateMachine";
import type { TableObservation, TableState } from "../types";
import { SimWorld } from "../simulation";
import { analyzePlate, isPlatePositive } from "../plateAnalyzer";
import { MotionTracker, assignPersons, clusterTableZones, dedupeDetections, isPlausibleTableware, observeTables } from "../visionEngine";
import type { Detection } from "../types";
import { runLocalPlanner, resumeLocalPlanner } from "../agent/localPlanner";
import { normalizeAction, parseBudgetIdr } from "../agent/tools";
import type { FloorSnapshot } from "../agent/protocol";
import { buildAuditEntry, verifyAuditChain, INITIAL_STAFF, emptyKpis } from "../store";
import { summarize } from "../economics";

const cfg = defaultConfig(15);
const obs = (person: boolean, ware: boolean, count = 2): TableObservation => ({
  personPresent: person,
  personCount: person ? count : 0,
  tablewarePresent: ware,
  tablewareLabels: ware ? ["bowl"] : [],
  plateScore: ware ? 0.8 : 0.1,
});

function run(t: TableState, o: TableObservation, from: number, to: number, dt = 100) {
  const events: string[] = [];
  for (let now = from; now <= to; now += dt) {
    const r = stepTable(t, o, now, cfg);
    t = r.table;
    events.push(...r.events.map((e) => e.kind));
  }
  return { t, events };
}

test("passer-by shorter than 1.5s dwell does not start a wait timer", () => {
  let t = createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0);
  ({ t } = run(t, obs(true, false), 0, 1200));
  ({ t } = run(t, obs(false, false), 1300, 3000));
  assert.equal(t.status, "AVAILABLE");
});

test("full lifecycle: AVAILABLE → WAITING → URGENT → DINING → DIRTY → AVAILABLE", () => {
  let t = createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0);
  let r = run(t, obs(true, false), 0, 1600);
  assert.equal(r.t.status, "WAITING");
  r = run(r.t, obs(true, false), 1700, 17_000);
  assert.equal(r.t.status, "URGENT");
  assert.ok(r.events.includes("SLA_ESCALATED"));
  r = run(r.t, obs(true, true), 17_100, 18_000);
  assert.equal(r.t.status, "DINING");
  // guests step out for 3s (restroom) — within 5s grace, still DINING
  r = run(r.t, obs(false, true), 18_100, 21_000);
  assert.equal(r.t.status, "DINING");
  r = run(r.t, obs(false, true), 21_100, 25_000);
  assert.equal(r.t.status, "DIRTY");
  r = run(r.t, obs(false, false), 25_100, 29_000);
  assert.equal(r.t.status, "AVAILABLE");
  assert.ok(r.events.includes("CLEANED"));
  t = r.t;
  assert.equal(t.guests, 0);
});

test("dirty table cleaned and immediately re-seated goes AVAILABLE then WAITING (no stuck DIRTY)", () => {
  let r = run(createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0), obs(true, true), 0, 2000);
  assert.equal(r.t.status, "DINING");
  r = run(r.t, obs(false, true), 2100, 8000);
  assert.equal(r.t.status, "DIRTY");
  // Busser clears plates and a queued party sits down at once.
  r = run(r.t, obs(true, false), 8100, 13_000);
  assert.ok(r.events.includes("CLEANED"));
  assert.equal(r.t.status, "WAITING");
});

test("SERVED event records SLA compliance", () => {
  let t = createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0);
  ({ t } = run(t, obs(true, false), 0, 5000));
  const r = stepTable(t, obs(true, true), 5100, cfg);
  const served = r.events.find((e) => e.kind === "SERVED");
  assert.ok(served && served.slaMet === true);
});

test("seated guests who leave before food are a walk-away", () => {
  let r = run(createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0), obs(true, false, 3), 0, 4000);
  r = run(r.t, obs(false, false), 4100, 10_000);
  assert.equal(r.t.status, "AVAILABLE");
  assert.ok(r.events.includes("WALKAWAY"));
});

test("manual clean overrides lagging CV evidence", () => {
  let t = createTable("T1", "Meja 1", "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0);
  t = applyManualEvent(t, "seat", 0, cfg).table;
  t = applyManualEvent(t, "serve", 1000, cfg).table;
  t = applyManualEvent(t, "leave", 2000, cfg).table;
  assert.equal(t.status, "DIRTY");
  t = applyManualEvent(t, "clean", 3000, cfg).table;
  assert.equal(t.status, "AVAILABLE");
  // CV still sees the old plate for a moment; the override keeps it AVAILABLE.
  t = stepTable(t, obs(false, true), 3500, cfg).table;
  assert.equal(t.status, "AVAILABLE");
});

test("AI-assisted world beats manual world on identical arrivals", () => {
  const base = { tableCount: 8, slaMs: 15_000, avgCheckIdr: 85_000, seed: 42, rush: true };
  const ai = new SimWorld({ ...base, aiAssisted: true });
  const manual = new SimWorld({ ...base, aiAssisted: false });
  ai.setRunning(true);
  manual.setRunning(true);
  for (let i = 0; i < 600; i++) {
    ai.step(1000);
    manual.step(1000);
  }
  assert.ok(ai.stats.revenueIdr > manual.stats.revenueIdr, `ai ${ai.stats.revenueIdr} manual ${manual.stats.revenueIdr}`);
  assert.ok(ai.stats.lostRevenueIdr < manual.stats.lostRevenueIdr);
  assert.ok(ai.stats.dirtyIdleMs / ai.stats.dirtyCount < manual.stats.dirtyIdleMs / manual.stats.dirtyCount);
});

function synth(plate: boolean, W = 96, H = 96) {
  const data = new Uint8ClampedArray(W * H * 4);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const grain = Math.sin(y * 0.6) * 10 + rnd() * 14;
      let [r, g, b] = [128 + grain, 86 + grain, 52 + grain];
      if (plate) {
        const d = Math.hypot(x - 48, y - 46);
        if (d < 30) [r, g, b] = [238, 236, 230];
        if (d < 15) [r, g, b] = [200, 110, 40];
        if (d > 27 && d < 30) [r, g, b] = [210, 208, 200];
      }
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  return { data, width: W, height: H };
}

test("plate analyzer separates a plate from an empty wooden table", () => {
  const empty = analyzePlate(synth(false));
  const plate = analyzePlate(synth(true));
  assert.ok(plate.score > empty.score + 0.18, `plate ${plate.score} empty ${empty.score}`);
  assert.ok(isPlatePositive(plate.score, empty.score));
  assert.ok(!isPlatePositive(empty.score, empty.score));
  assert.ok(plate.circle && Math.abs(plate.circle.cx - 0.5) < 0.12);
});

function snapshot(): FloorSnapshot {
  return {
    capturedAt: new Date(0).toISOString(),
    source: "sim",
    settings: { slaSeconds: 15, avgCheckIdr: 85_000, tableCount: 4 },
    tables: [
      { id: "T1", name: "Meja 1", zone: "A", status: "URGENT", seats: 4, guests: 3, waitSec: 31, diningSec: 0, dirtySec: 0, kitchenPriority: "normal", hasVoucher: false },
      { id: "T2", name: "Meja 2", zone: "A", status: "DIRTY", seats: 4, guests: 0, waitSec: 0, diningSec: 0, dirtySec: 40, kitchenPriority: "normal", hasVoucher: false },
      { id: "T3", name: "Meja 3", zone: "B", status: "DINING", seats: 2, guests: 2, waitSec: 0, diningSec: 20, dirtySec: 0, kitchenPriority: "normal", hasVoucher: false },
      { id: "T4", name: "Meja 4", zone: "B", status: "WAITING", seats: 2, guests: 2, waitSec: 10, diningSec: 0, dirtySec: 0, kitchenPriority: "normal", hasVoucher: false },
    ],
    queueDepth: 2,
    kitchenBacklog: 2,
    staff: INITIAL_STAFF,
    kpis: emptyKpis(),
    committedPayrollIdr: 0,
  };
}

test("local planner pauses gated actions for HITL and executes kitchen priority autonomously", () => {
  const r = runLocalPlanner("Protect SLA compliance while keeping overtime payroll under Rp300,000", snapshot());
  assert.equal(r.status, "awaiting_approval");
  assert.ok(r.autoActions.some((a) => a.tool === "trigger_kitchen_prep_priority"));
  assert.ok(r.pending.some((p) => p.action.tool === "draft_recovery_voucher"));
  assert.ok(r.pending.every((p) => p.action.tool !== "trigger_kitchen_prep_priority"));
  for (const p of r.pending) if (p.action.tool === "draft_staff_reassignment") assert.ok(p.costIdr <= 300_000);
  const done = resumeLocalPlanner(r.session!, r.pending.map((p, i) => ({ toolUseId: p.toolUseId, approved: i === 0 })), snapshot());
  assert.equal(done.status, "completed");
  assert.match(done.summary!, /approved & executed/);
});

test("tool input normalisation recomputes payroll and rejects unknown ids", () => {
  const snap = snapshot();
  const a = normalizeAction("draft_staff_reassignment", { staff_id: "S1", target_zone: "A", shift_extension_mins: 60, payroll_cost_idr: 1, rationale: "x" }, snap);
  assert.ok(a && a.tool === "draft_staff_reassignment" && a.input.payroll_cost_idr === 28_000);
  assert.equal(normalizeAction("draft_recovery_voucher", { table_id: "T99" }, snap), null);
});

test("budget parsing handles Indonesian formats", () => {
  assert.equal(parseBudgetIdr("under Rp300,000"), 300_000);
  assert.equal(parseBudgetIdr("budget Rp 300.000"), 300_000);
  assert.equal(parseBudgetIdr("max 250rb"), 250_000);
  assert.equal(parseBudgetIdr("Rp1,5 jt"), 1_500_000);
  assert.equal(parseBudgetIdr("no budget here"), null);
});

test("audit trail is a verifiable hash chain", () => {
  const a = buildAuditEntry(undefined, "agent", "draft", "x", 1);
  const b = buildAuditEntry(a, "manager", "approve", "y", 2);
  assert.ok(verifyAuditChain([a, b]));
  assert.ok(!verifyAuditChain([a, { ...b, detail: "tampered" }]));
  assert.throws(() => { (a as { detail: string }).detail = "z"; });
});

test("economics model: AI uplift is positive", () => {
  const s = summarize({ tables: 8, avgCheckIdr: 85_000 });
  assert.ok(s.monthlyUplift > 0 && s.aiSla > s.manualSla && s.aiTurnsPerTable > s.manualTurnsPerTable);
});

// ---- vision evidence logic --------------------------------------------------
const det = (label: string, score: number, x: number, y: number, w: number, h: number): Detection => ({ label, score, x, y, w, h, source: "coco" });

test("duplicate detections of one guest (full frame + HD tile) are merged", () => {
  const a = det("person", 0.89, 0.32, 0.4, 0.19, 0.44);
  const b = det("person", 0.41, 0.33, 0.39, 0.19, 0.21); // same man, upper body only
  const other = det("person", 0.6, 0.7, 0.3, 0.1, 0.3);
  const out = dedupeDetections([b, a, other]);
  assert.equal(out.length, 2);
  assert.ok(out.includes(a) && out.includes(other));
});

test("a guest between two tables is counted at exactly one table", () => {
  const tables = [
    { id: "T1", roi: { x: 0.3, y: 0.3, w: 0.1, h: 0.1 } },
    { id: "T2", roi: { x: 0.42, y: 0.3, w: 0.1, h: 0.1 } },
  ];
  const guest = det("person", 0.8, 0.33, 0.28, 0.1, 0.3); // upper body overlaps both perimeters, closer to T1
  const seated = assignPersons(tables, [guest]);
  const total = [...seated.values()].reduce((n, ps) => n + ps.length, 0);
  assert.equal(total, 1);
  assert.equal(seated.get("T1")!.length, 1);
});

test("a person far from every table is not counted as a guest", () => {
  const seated = assignPersons([{ id: "T1", roi: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }], [det("person", 0.9, 0.8, 0.6, 0.1, 0.3)]);
  assert.equal(seated.get("T1")!.length, 0);
});

test("a lamp read as a giant 'bowl' is not tableware", () => {
  const roi = { x: 0.4, y: 0.4, w: 0.13, h: 0.13 };
  assert.ok(!isPlausibleTableware(det("bowl", 0.36, 0.38, 0.3, 0.21, 0.26), roi));
  assert.ok(isPlausibleTableware(det("wine glass", 0.44, 0.45, 0.42, 0.03, 0.05), roi));
  assert.ok(!isPlausibleTableware(det("laptop", 0.9, 0.45, 0.42, 0.03, 0.05), roi));
});

test("auto-scan clustering ignores a lamp-sized 'bowl' even when seen in every frame", () => {
  const lamp = det("bowl", 0.36, 0.44, 0.24, 0.21, 0.26);
  assert.equal(clusterTableZones([lamp, lamp, lamp, lamp], 4).length, 0);
});

test("white paper without a round rim is not a plate when the table was never seen empty", () => {
  assert.ok(!isPlatePositive(0.77, null, 0.47)); // menu card: bright + edgy, no circle
  assert.ok(isPlatePositive(0.68, null, 0.89)); // glasses / plate: strong round rim
  assert.ok(isPlatePositive(0.7, 0.3, 0.2)); // with a baseline the rise above empty decides
});

test("observeTables: one guest, no double count, ignored lamp", () => {
  const t1 = createTable("T1", "Meja 1", "A", { x: 0.3, y: 0.3, w: 0.1, h: 0.1 }, 0);
  const t2 = createTable("T2", "Meja 2", "A", { x: 0.42, y: 0.3, w: 0.1, h: 0.1 }, 0);
  const obs = observeTables([t1, t2], [det("person", 0.8, 0.37, 0.28, 0.1, 0.3), det("bowl", 0.5, 0.3, 0.2, 0.3, 0.3)], new Map(), new Map(), 0);
  assert.equal(obs.T1.personCount + obs.T2.personCount, 1);
  assert.ok(!obs.T1.tablewarePresent && !obs.T2.tablewarePresent);
});

test("one false tableware sighting does not make an empty table DIRTY", () => {
  let t = createTable("T1", "Meja 1", "A", { x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, 0);
  t = stepTable(t, obs(false, true), 0, cfg).table; // a single blip
  for (let now = 100; now <= 2400; now += 100) t = stepTable(t, obs(false, false), now, cfg).table;
  assert.equal(t.status, "AVAILABLE");
  // real tableware, seen continuously for 2 s, does
  for (let now = 3000; now <= 5200; now += 100) t = stepTable(t, obs(false, true), now, cfg).table;
  assert.equal(t.status, "DIRTY");
});

test("a waiter passing a seated guest is not merged into the guest", () => {
  const seated = det("person", 0.6, 0.75, 0.34, 0.13, 0.26); // white jacket at the table
  const waiter = det("person", 0.5, 0.73, 0.2, 0.16, 0.45); // standing behind: box fully contains the guest's
  assert.equal(dedupeDetections([seated, waiter]).length, 2);
});

test("a walking person is not 'still', a seated guest with jittery boxes is", () => {
  const tr = new MotionTracker();
  let walkerStill = true, seatedStill = true;
  for (let i = 0; i <= 12; i++) {
    const now = i * 100;
    const walker = det("person", 0.8, 0.4 + i * 0.011, 0.3, 0.2, 0.5); // ~95 px/s on 848 px, like the old man walking out
    const seated = det("person", 0.6, 0.75 + (i % 2) * 0.01, 0.35, 0.13, 0.26); // detector jitter only
    const still = tr.update([walker, seated], now);
    if (i >= 10) { walkerStill = still.has(walker); seatedStill = still.has(seated); }
  }
  assert.equal(walkerStill, false);
  assert.equal(seatedStill, true);
});

test("a passer-by who pauses at a table is not booked as a walk-away on camera", () => {
  const cam = { ...defaultConfig(15), graceMs: 10_000, dwellMs: 3_000, minWalkawayMs: 8_000 };
  let t = createTable("T1", "Meja 1", "A", { x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, 0);
  const evs: string[] = [];
  for (let now = 0; now <= 4000; now += 100) { const r = stepTable(t, obs(true, false, 1), now, cam); t = r.table; evs.push(...r.events.map((e) => e.kind)); }
  assert.equal(t.status, "WAITING");
  for (let now = 4100; now <= 16000; now += 100) { const r = stepTable(t, obs(false, false), now, cam); t = r.table; evs.push(...r.events.map((e) => e.kind)); }
  assert.equal(t.status, "AVAILABLE");
  assert.ok(!evs.includes("WALKAWAY"), evs.join(","));
});
