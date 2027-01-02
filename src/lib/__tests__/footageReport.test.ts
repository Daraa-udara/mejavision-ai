import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFootageReport, type FootageReportInput } from "../footageReport";
import { emptyKpis } from "../store";
import type { LiveTableInfo, SlaAlert, TableTurnEvent } from "../types";

const turn = (table: string, waitSec: number, diningSec: number, cleaningSec: number, served = true): TableTurnEvent => ({
  id: `TT-${table}-${waitSec}-${cleaningSec}`,
  tableId: table.replace("Meja ", "T"),
  tableName: table,
  waitSec,
  diningSec,
  cleaningSec,
  peakGuests: 2,
  served,
  slaBreached: false,
  completedAt: 0,
  source: "webcam",
});

const live = (phase: LiveTableInfo["phase"], over: Partial<LiveTableInfo> = {}): LiveTableInfo => ({
  phase,
  occupantCount: 0,
  dwellSeconds: 0,
  cleaningSeconds: 0,
  finalStaySeconds: null,
  seatedAt: null,
  hasFood: false,
  hasUtensils: false,
  utensilCount: 0,
  personalCount: 0,
  plated: false,
  surfaceScore: 0,
  severity: "ok",
  ...over,
});

const base = (over: Partial<FootageReportInput> = {}): FootageReportInput => ({
  clipName: "lunch.mp4",
  watchedSec: 600,
  ended: true,
  turns: [],
  alerts: [],
  tables: [],
  kpis: emptyKpis(),
  slaSec: 12 * 60,
  resetTargetSec: 5 * 60,
  alertVideoAt: {},
  ...over,
});

test("empty footage: no visits, nothing made up", () => {
  const r = buildFootageReport(base());
  assert.equal(r.visits, 0);
  assert.equal(r.avgWaitSec, null);
  assert.equal(r.onTimePct, null);
  assert.equal(r.slowest, null);
  assert.equal(r.dirtiest, null);
  assert.equal(r.problems.length, 0);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /no finished table visits/i);
});

test("averages count served visits only; slowest and dirtiest are named", () => {
  const r = buildFootageReport(
    base({
      turns: [turn("Meja 1", 300, 1200, 120), turn("Meja 2", 900, 1500, 480), turn("Meja 1", 0, 60, 30, false)],
      kpis: { ...emptyKpis(), slaMet: 1, slaTotal: 2, walkaways: 1, lostRevenueIdr: 170_000, revenueIdr: 340_000 },
      tables: [
        { id: "T1", name: "Meja 1" },
        { id: "T2", name: "Meja 2" },
      ],
    }),
  );
  assert.equal(r.visits, 3);
  assert.equal(r.served, 2);
  assert.equal(r.avgWaitSec, 600);
  assert.equal(r.onTimePct, 50);
  assert.deepEqual(r.slowest, { table: "Meja 2", waitSec: 900, ongoing: false });
  assert.deepEqual(r.dirtiest, { table: "Meja 2", cleaningSec: 480, ongoing: false });
  assert.equal(r.walkaways, 1);
  assert.equal(r.lostIdr, 170_000);
  const m1 = r.tables.find((t) => t.table === "Meja 1")!;
  assert.equal(m1.visits, 2);
  assert.equal(m1.avgWaitSec, 300);
  assert.equal(m1.maxWaitSec, 300);
  // Findings call out the slow wait (over 12 min? no: 15 min > 12), the dirty table and the walk-out.
  assert.ok(r.findings.some((f) => /Meja 2/.test(f) && /waited 15:00/.test(f)));
  assert.ok(r.findings.some((f) => /Meja 2/.test(f) && /08:00/.test(f) && /clean/i.test(f)));
  assert.ok(r.findings.some((f) => /1 party left/.test(f)));
});

test("a table still waiting or dirty when the clip ends counts, marked ongoing", () => {
  const r = buildFootageReport(
    base({
      turns: [turn("Meja 1", 200, 600, 100)],
      tables: [
        { id: "T1", name: "Meja 1", live: live("EMPTY") },
        { id: "T2", name: "Meja 2", live: live("WAITING", { occupantCount: 3, dwellSeconds: 840 }) },
        { id: "T3", name: "Meja 3", live: live("NEEDS_CLEANING", { cleaningSeconds: 400 }) },
      ],
    }),
  );
  assert.deepEqual(r.slowest, { table: "Meja 2", waitSec: 840, ongoing: true });
  assert.deepEqual(r.dirtiest, { table: "Meja 3", cleaningSec: 400, ongoing: true });
  assert.equal(r.stillSeated.length, 1);
  assert.deepEqual(r.stillSeated[0], { table: "Meja 2", guests: 3, staySec: 840, served: false });
  assert.equal(r.tablesWatched, 3);
});

test("problem moments: one per alert, in video order, with snapshot and time", () => {
  const alerts: SlaAlert[] = [
    { id: "A2", key: "k2", tableId: "T3", tableName: "Meja 3", kind: "CLEANING_SLA", since: 0, createdAt: 2, status: "resolved", thumb: "data:b" },
    { id: "A1", key: "k1", tableId: "T2", tableName: "Meja 2", kind: "WAIT_SLA", since: 0, createdAt: 1, status: "open", thumb: "data:a" },
    { id: "A3", key: "k3", tableId: "T1", tableName: "Meja 1", kind: "WAIT_SLA", since: 0, createdAt: 3, status: "dismissed" },
  ];
  const r = buildFootageReport(base({ alerts, alertVideoAt: { A1: 95, A2: 310 } }));
  assert.deepEqual(
    r.problems.map((p) => [p.table, p.kind, p.atSec, p.thumb ?? null]),
    [
      ["Meja 2", "WAIT_SLA", 95, "data:a"],
      ["Meja 3", "CLEANING_SLA", 310, "data:b"],
      ["Meja 1", "WAIT_SLA", null, null],
    ],
  );
  assert.match(r.problems[0].text, /waited longer than 12 min/);
  assert.match(r.problems[1].text, /not cleaned within 5 min/);
});

test("a calm clip says so in plain words", () => {
  const r = buildFootageReport(base({ turns: [turn("Meja 1", 120, 900, 60)], kpis: { ...emptyKpis(), slaMet: 1, slaTotal: 1 } }));
  assert.ok(r.findings.some((f) => /no table waited longer than 12 min/i.test(f)));
  assert.ok(r.findings.every((f) => !/left without/.test(f)));
});

test("startFootage: a new recording starts its own session", async () => {
  const { floorEngine } = await import("../floorEngine");
  const { getState, setState } = await import("../store");
  floorEngine.setSource("webcam");
  setState({
    tables: [{ ...getState().tables[0], id: "T1", name: "Meja 1" } as never],
    kpis: { ...emptyKpis(), turns: 4, walkaways: 1 },
    turns: [turn("Meja 1", 100, 100, 100), { ...turn("Meja 9", 1, 1, 1), source: "demo" }],
    alerts: [{ id: "A1", key: "k", tableId: "T1", tableName: "Meja 1", kind: "WAIT_SLA", since: 0, createdAt: 0, status: "open" }],
  });
  floorEngine.startFootage("lunch.mp4");
  const s = getState();
  assert.equal(s.tables.length, 0);
  assert.equal(s.kpis.turns, 0);
  assert.equal(s.kpis.walkaways, 0);
  assert.equal(s.alerts.length, 0);
  // Other sources' visits are not this footage's to throw away.
  assert.deepEqual(s.turns.map((t) => t.tableName), ["Meja 9"]);
  assert.equal(s.audit[s.audit.length - 1].action, "footage_report");
  floorEngine.stopFootage();
});

test("a short clip with guests still seated says so instead of saying nothing", () => {
  const r = buildFootageReport(
    base({
      watchedSec: 49,
      tables: [
        { id: "T4", name: "Meja 4", live: live("DINING", { occupantCount: 2, dwellSeconds: 43, hasFood: true }) },
        { id: "T5", name: "Meja 5", live: live("DINING", { occupantCount: 1, dwellSeconds: 43, hasFood: true }) },
        { id: "T1", name: "Meja 1", live: live("EMPTY") },
      ],
    }),
  );
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /2 tables still had guests/);
  assert.match(r.findings[0], /longer clip/i);
});
