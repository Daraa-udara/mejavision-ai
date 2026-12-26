import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TIME_MACHINE_SCENARIOS,
  formatShiftClock,
} from "../timeMachine/scenarios";
import {
  evaluateInterventionEligibility,
  getCheckpointAtSecond,
  runBranchedShift,
  runOriginalShift,
} from "../timeMachine/engine";
import {
  compareTraces,
  recommendBestMove,
  scanLastChance,
} from "../timeMachine/analysis";
import {
  loadSavedComparisons,
  removeSavedComparison,
  saveComparisonRecipe,
} from "../timeMachine/storage";
import { TM_CONSTANTS, type ShiftScenario } from "../timeMachine/types";

const FRIDAY = TIME_MACHINE_SCENARIOS["friday-missed-four-top"];
const SATURDAY = TIME_MACHINE_SCENARIOS["saturday-more-time"];
const CUT_1928 = 28 * 60; // 19:28:00 = 1680s

// ---------------------------------------------------------------------------
// 1. Exact Section 7 Acceptance Reference Table & Timestamps
// ---------------------------------------------------------------------------

test("acceptance table: Friday & Saturday originals, clear Meja 5 next, and relief runner at 19:28:00", () => {
  const friOrig = runOriginalShift(FRIDAY);
  const satOrig = runOriginalShift(SATURDAY);

  // Either original: P04 lost, 4 guests, Rp340.000 lost, Rp0 payroll, 3/5 on time
  for (const [name, trace] of [
    ["Friday original", friOrig],
    ["Saturday original", satOrig],
  ] as const) {
    assert.equal(trace.finalMetrics.partiesLost, 1, `${name} partiesLost`);
    assert.equal(trace.finalMetrics.guestsLost, 4, `${name} guestsLost`);
    assert.equal(trace.finalMetrics.lostSalesIdr, 340_000, `${name} lostSalesIdr`);
    assert.equal(trace.finalMetrics.addedPayrollIdr, 0, `${name} addedPayrollIdr`);
    assert.equal(trace.finalMetrics.slaMet, 3, `${name} slaMet`);
    assert.equal(trace.finalMetrics.firstDeliveries, 5, `${name} firstDeliveries`);
    assert.equal(trace.parties.P04.status, "walked_door", `${name} P04 walked`);
    assert.equal(trace.parties.P04.walkedAtSec, 32 * 60 + 1, `${name} P04 leaves at 19:32:01`);
  }

  // Exact original timestamps (Friday): T4 starts clearing 19:29:00, P06 sits 19:31:01, P04 leaves 19:32:01, T5 clean 19:33:00
  const t4Start = friOrig.events.find((e) => e.kind === "TASK_STARTED" && e.tableId === "T4" && e.summary.includes("clear"));
  assert.equal(formatShiftClock(t4Start!.sec), "19:29:00");
  assert.equal(formatShiftClock(friOrig.parties.P06.seatedAtSec!), "19:31:01");
  assert.equal(friOrig.parties.P06.tableId, "T4");
  assert.equal(formatShiftClock(friOrig.parties.P04.walkedAtSec!), "19:32:01");
  const t5Clean = friOrig.events.find((e) => e.kind === "TABLE_CLEANED" && e.tableId === "T5");
  assert.equal(formatShiftClock(t5Clean!.sec), "19:33:00");

  // Friday · clear Meja 5 next: P06 lost, 2 guests, Rp170.000 lost, Rp0 payroll, +Rp170.000 net, 3/5 on time
  const friClear = runBranchedShift(FRIDAY, friOrig, CUT_1928, { kind: "clear_next", tableId: "T5" }, 7_000);
  assert.equal(friClear.ok, true);
  if (friClear.ok) {
    const cmp = compareTraces(FRIDAY, friOrig, friClear.trace, CUT_1928, { kind: "clear_next", tableId: "T5" });
    assert.equal(cmp.alternate.partiesLost, 1);
    assert.equal(cmp.alternate.guestsLost, 2);
    assert.equal(cmp.alternate.lostSalesIdr, 170_000);
    assert.equal(cmp.alternate.addedPayrollIdr, 0);
    assert.equal(cmp.estimatedNetBenefitIdr, 170_000);
    assert.equal(cmp.alternate.slaMet, 3);
    assert.equal(cmp.alternate.firstDeliveries, 5);
    assert.equal(cmp.partiesHelped.map((p) => p.partyId).join(","), "P04");
    assert.equal(cmp.partiesDisplaced.map((p) => p.partyId).join(","), "P06");

    // Exact Friday priority timestamps: T5 starts clearing 19:29:00, P04 sits 19:31:01, P06 leaves 19:32:31
    const t5Start = friClear.trace.events.find((e) => e.kind === "TASK_STARTED" && e.tableId === "T5" && e.summary.includes("clear"));
    assert.equal(formatShiftClock(t5Start!.sec), "19:29:00");
    assert.equal(formatShiftClock(friClear.trace.parties.P04.seatedAtSec!), "19:31:01");
    assert.equal(friClear.trace.parties.P04.tableId, "T5");
    assert.equal(formatShiftClock(friClear.trace.parties.P06.walkedAtSec!), "19:32:31");
  }

  // Friday · relief runner: None lost, 0 guests, Rp0 lost, Rp7.000 payroll, +Rp333.000 net, 5/6 on time
  const friRunner = runBranchedShift(FRIDAY, friOrig, CUT_1928, { kind: "relief_runner" }, 7_000);
  assert.equal(friRunner.ok, true);
  if (friRunner.ok) {
    const cmp = compareTraces(FRIDAY, friOrig, friRunner.trace, CUT_1928, { kind: "relief_runner" });
    assert.equal(cmp.alternate.partiesLost, 0);
    assert.equal(cmp.alternate.guestsLost, 0);
    assert.equal(cmp.alternate.lostSalesIdr, 0);
    assert.equal(cmp.alternate.addedPayrollIdr, 7_000);
    assert.equal(cmp.estimatedNetBenefitIdr, 333_000);
    assert.equal(cmp.alternate.slaMet, 5);
    assert.equal(cmp.alternate.firstDeliveries, 6);

    // Exact runner timestamps: P06 sits at T4 at 19:30:02, P04 sits at T5 at 19:31:01
    assert.equal(friRunner.trace.parties.P06.tableId, "T4");
    assert.equal(formatShiftClock(friRunner.trace.parties.P06.seatedAtSec!), "19:30:02");
    assert.equal(friRunner.trace.parties.P04.tableId, "T5");
    assert.equal(formatShiftClock(friRunner.trace.parties.P04.seatedAtSec!), "19:31:01");
  }

  // Saturday · clear Meja 5 next: None lost, 0 guests, Rp0 lost, Rp0 payroll, +Rp340.000 net, 3/6 on time
  const satClear = runBranchedShift(SATURDAY, satOrig, CUT_1928, { kind: "clear_next", tableId: "T5" }, 7_000);
  assert.equal(satClear.ok, true);
  if (satClear.ok) {
    const cmp = compareTraces(SATURDAY, satOrig, satClear.trace, CUT_1928, { kind: "clear_next", tableId: "T5" });
    assert.equal(cmp.alternate.partiesLost, 0);
    assert.equal(cmp.alternate.guestsLost, 0);
    assert.equal(cmp.alternate.lostSalesIdr, 0);
    assert.equal(cmp.alternate.addedPayrollIdr, 0);
    assert.equal(cmp.estimatedNetBenefitIdr, 340_000);
    assert.equal(cmp.alternate.slaMet, 3);
    assert.equal(cmp.alternate.firstDeliveries, 6);
  }

  // Saturday · relief runner: None lost, 0 guests, Rp0 lost, Rp7.000 payroll, +Rp333.000 net, 5/6 on time
  const satRunner = runBranchedShift(SATURDAY, satOrig, CUT_1928, { kind: "relief_runner" }, 7_000);
  assert.equal(satRunner.ok, true);
  if (satRunner.ok) {
    const cmp = compareTraces(SATURDAY, satOrig, satRunner.trace, CUT_1928, { kind: "relief_runner" });
    assert.equal(cmp.alternate.partiesLost, 0);
    assert.equal(cmp.alternate.guestsLost, 0);
    assert.equal(cmp.alternate.lostSalesIdr, 0);
    assert.equal(cmp.alternate.addedPayrollIdr, 7_000);
    assert.equal(cmp.estimatedNetBenefitIdr, 333_000);
    assert.equal(cmp.alternate.slaMet, 5);
    assert.equal(cmp.alternate.firstDeliveries, 6);
  }
});

// ---------------------------------------------------------------------------
// 2. Find Last Chance Deadlines & Adjacent Seconds (Section 4 & 7)
// ---------------------------------------------------------------------------

test("Find last chance: exact deadlines 19:28:59 (clear Meja 5) and 19:29:58 (runner -> -Rp7.000 at 19:29:59)", async () => {
  const friOrig = runOriginalShift(FRIDAY);

  // Clear Meja 5 next: latest effective is 19:28:59; at 19:29:00 too late to change dispatch
  const clearScan = await scanLastChance({
    scenario: FRIDAY,
    originalTrace: friOrig,
    targetPartyId: "P04",
    intervention: { kind: "clear_next", tableId: "T5" },
    budgetLimitIdr: 7_000,
    windowStartSec: TM_CONSTANTS.featuredScanStartSec,
    windowEndSec: TM_CONSTANTS.featuredScanEndSec,
  });
  assert.ok(clearScan);
  assert.equal(formatShiftClock(clearScan.latestSuccessSec!), "19:28:59");
  assert.equal(formatShiftClock(clearScan.oneSecondTooLateSec!), "19:29:00");
  assert.equal(clearScan.oneSecondTooLateStatus, "too_late_to_change_dispatch");

  // Relief runner: latest effective is 19:29:58; at 19:29:59 misses P04 deadline and yields -Rp7.000
  const runnerScan = await scanLastChance({
    scenario: FRIDAY,
    originalTrace: friOrig,
    targetPartyId: "P04",
    intervention: { kind: "relief_runner" },
    budgetLimitIdr: 7_000,
    windowStartSec: TM_CONSTANTS.featuredScanStartSec,
    windowEndSec: TM_CONSTANTS.featuredScanEndSec,
  });
  assert.ok(runnerScan);
  assert.equal(formatShiftClock(runnerScan.latestSuccessSec!), "19:29:58");
  assert.equal(formatShiftClock(runnerScan.oneSecondTooLateSec!), "19:29:59");
  assert.equal(runnerScan.oneSecondTooLateStatus, "action_taken_no_rescue");
  assert.equal(runnerScan.oneSecondTooLateComparison!.estimatedNetBenefitIdr, -7_000);
  // Late runner still improved service timing even though P04 was missed
  assert.ok(runnerScan.oneSecondTooLateComparison!.alternate.slaMet > friOrig.finalMetrics.slaMet);

  // No-change option has no rescue window
  const noneScan = await scanLastChance({
    scenario: FRIDAY,
    originalTrace: friOrig,
    targetPartyId: "P04",
    intervention: { kind: "none" },
    budgetLimitIdr: 7_000,
    windowStartSec: TM_CONSTANTS.featuredScanStartSec,
    windowEndSec: TM_CONSTANTS.featuredScanEndSec,
  });
  assert.ok(noneScan);
  assert.equal(noneScan.latestSuccessSec, null);
  assert.equal(noneScan.intervals.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Copilot Recommendations Across Shifts & Budgets + Dynamic Recomputation
// ---------------------------------------------------------------------------

test("Copilot recommends runner on Friday (Rp7.000), free reset on Saturday (Rp7.000), free reset on Friday (Rp0)", () => {
  const friOrig = runOriginalShift(FRIDAY);
  const satOrig = runOriginalShift(SATURDAY);

  const recFri7k = recommendBestMove(FRIDAY, friOrig, CUT_1928, 7_000);
  assert.equal(recFri7k.winner.intervention.kind, "relief_runner");
  assert.equal(recFri7k.winner.comparison!.estimatedNetBenefitIdr, 333_000);

  const recSat7k = recommendBestMove(SATURDAY, satOrig, CUT_1928, 7_000);
  assert.equal(recSat7k.winner.intervention.kind, "clear_next");
  assert.equal(recSat7k.winner.comparison!.estimatedNetBenefitIdr, 340_000);
  assert.equal(recSat7k.runnerUp?.intervention.kind, "relief_runner");

  const recFri0 = recommendBestMove(FRIDAY, friOrig, CUT_1928, 0);
  assert.equal(recFri0.winner.intervention.kind, "clear_next");
  assert.equal(recFri0.winner.comparison!.estimatedNetBenefitIdr, 170_000);
  const runnerOpt = recFri0.options.find((o) => o.intervention.kind === "relief_runner")!;
  assert.equal(runnerOpt.eligible, false);
  assert.match(runnerOpt.unavailableReason ?? "", /Rp0/);

  // Mutating a non-default arrival proves outcomes & advice genuinely recompute
  const customScenario: ShiftScenario = {
    ...FRIDAY,
    arrivals: FRIDAY.arrivals.map((a) =>
      a.partyId === "P06" ? { ...a, arrivesAtSec: 18 * 60 } : a,
    ),
  };
  const customOrig = runOriginalShift(customScenario);
  const customRec = recommendBestMove(customScenario, customOrig, CUT_1928, 7_000);
  assert.equal(customRec.winner.intervention.kind, "clear_next");
  assert.equal(customRec.winner.comparison!.estimatedNetBenefitIdr, 340_000);
});

// ---------------------------------------------------------------------------
// 4. Determinism, Non-Mutation, Eligibility Guards & Conservation Invariants
// ---------------------------------------------------------------------------

test("determinism, identical no-change replay, prefix identity, eligibility guards, and conservation invariants", () => {
  const run1 = runOriginalShift(FRIDAY);
  const run2 = runOriginalShift(FRIDAY);
  assert.deepEqual(run1.events, run2.events);
  assert.deepEqual(run1.finalMetrics, run2.finalMetrics);
  assert.deepEqual(run1.parties, run2.parties);

  // No-change branch equals original identically
  const noChange = runBranchedShift(FRIDAY, run1, CUT_1928, { kind: "none" }, 7_000);
  assert.equal(noChange.ok, true);
  if (noChange.ok) {
    assert.deepEqual(noChange.trace.finalMetrics, run1.finalMetrics);
    assert.deepEqual(noChange.trace.parties, run1.parties);
    const cmp = compareTraces(FRIDAY, run1, noChange.trace, CUT_1928, { kind: "none" });
    assert.equal(cmp.estimatedNetBenefitIdr, 0);
  }

  // Branching preserves identical prefix through cutSec and never mutates originalTrace
  const beforeOrigJson = JSON.stringify(run1.finalMetrics);
  const branched = runBranchedShift(FRIDAY, run1, CUT_1928, { kind: "relief_runner" }, 7_000);
  assert.equal(branched.ok, true);
  assert.equal(JSON.stringify(run1.finalMetrics), beforeOrigJson);
  if (branched.ok) {
    const origPrefix = run1.events.filter((e) => e.sec <= CUT_1928);
    const altPrefix = branched.trace.events.filter(
      (e) =>
        e.sec <= CUT_1928 &&
        e.kind !== "WORKER_ADDED" &&
        e.kind !== "COST_COMMITTED" &&
        e.kind !== "INTERVENTION_APPLIED",
    );
    assert.deepEqual(altPrefix, origPrefix);

    // Seeking backward and forward never double-charges payroll
    const cpMid = getCheckpointAtSecond(FRIDAY, branched.trace, CUT_1928 + 120);
    const cpBack = getCheckpointAtSecond(FRIDAY, branched.trace, CUT_1928 - 60);
    const cpFwd = getCheckpointAtSecond(FRIDAY, branched.trace, CUT_1928 + 600);
    assert.equal(cpBack.metrics.addedPayrollIdr, 0);
    assert.equal(cpMid.metrics.addedPayrollIdr, 7_000);
    assert.equal(cpFwd.metrics.addedPayrollIdr, 7_000);
  }

  // Denied actions: runner near shift end, runner over Rp0 budget, clear_next when already clearing
  const nearEndCp = getCheckpointAtSecond(FRIDAY, run1, 5000);
  assert.equal(
    evaluateInterventionEligibility(FRIDAY, nearEndCp, { kind: "relief_runner" }, 7_000).eligible,
    false,
  );
  const at1931Cp = getCheckpointAtSecond(FRIDAY, run1, 31 * 60 + 10);
  const alreadyClearing = evaluateInterventionEligibility(
    FRIDAY,
    at1931Cp,
    { kind: "clear_next", tableId: "T5" },
    7_000,
  );
  assert.equal(alreadyClearing.eligible, false);
  assert.match(alreadyClearing.reason ?? "", /already being cleared/i);

  // Conservation invariants across checkpoints every 60s
  for (let sec = 0; sec <= FRIDAY.durationSec; sec += 60) {
    const cp = getCheckpointAtSecond(FRIDAY, run1, sec);
    const seatedIds = new Set<string>();
    for (const tbl of cp.tables) {
      assert.ok(tbl.guests >= 0 && tbl.guests <= tbl.seats, `seat cap at ${sec}s on ${tbl.id}`);
      if (tbl.partyId) {
        assert.equal(seatedIds.has(tbl.partyId), false, `party ${tbl.partyId} seated twice at ${sec}s`);
        seatedIds.add(tbl.partyId);
      }
    }
    for (const q of cp.queue) {
      assert.equal(seatedIds.has(q.partyId), false, `party ${q.partyId} in queue and seated at ${sec}s`);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Saved Local Comparison Recipe Round-Trip & Validation
// ---------------------------------------------------------------------------

test("saved comparison recipes validate payloads, sanitize names, and remove cleanly", () => {
  const map = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      map.set(k, v);
    },
  };

  const saved = saveComparisonRecipe(
    {
      name: "  Friday 19:28\nRunner test  ",
      scenarioId: "friday-missed-four-top",
      cutSec: CUT_1928,
      intervention: { kind: "relief_runner" },
      budgetLimitIdr: 7_000,
    },
    mockStorage,
  );
  assert.ok(saved);
  assert.equal(saved.name, "Friday 19:28 Runner test");

  // Inject malformed record directly into storage -> must be filtered out on load
  const raw = JSON.parse(mockStorage.getItem("mv_time_machine_comparisons_v1")!) as unknown[];
  raw.push({ v: 99, bad: true }, { v: 1, id: "x", name: "bad", savedAtMs: 1, scenarioId: "unknown", cutSec: -5 });
  mockStorage.setItem("mv_time_machine_comparisons_v1", JSON.stringify(raw));

  const loaded = loadSavedComparisons(mockStorage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, saved.id);

  const afterRemove = removeSavedComparison(saved.id, mockStorage);
  assert.equal(afterRemove.length, 0);
});
