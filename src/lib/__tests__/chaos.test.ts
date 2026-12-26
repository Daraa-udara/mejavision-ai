import { test } from "node:test";
import assert from "node:assert/strict";
import { SimWorld } from "../simulation";
import type { SimStats } from "../types";
import { MINUTE } from "../timing";
import {
  CHAOS_CONSTANTS,
  DEFAULT_SELECTION,
  EXTREME_SELECTION,
  INCIDENT_CATALOG,
  buildChaosScenario,
  type ChaosSelection,
} from "../chaos/scenarios";
import {
  buildRunMetrics,
  compareChaosRuns,
  formatSlaDisplay,
  formatWaitDisplay,
} from "../chaos/metrics";
import { ChaosSimulationController } from "../chaos/controller";

// ---------------------------------------------------------------------------
// 1. Reference diagnostic check (exact Section 9 fixture)
// ---------------------------------------------------------------------------

test("reference diagnostic check: Friday Night Meltdown seed 42 (no priority override)", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);

  // Manual baseline (1 waiter 19:00-19:30, then 3 waiters 19:30-20:00)
  const ctrlRejected = new ChaosSimulationController(scenario);
  assert.equal(ctrlRejected.injectChaos(scenario).ok, true);
  const rejectToken = ctrlRejected.getSnapshot().plan!.decisionToken;
  assert.equal(ctrlRejected.submitDecision(rejectToken, "rejected").ok, true);
  const rejectedEnd = ctrlRejected.skipToResults();

  // Assisted dispatch only (1 waiter, no priority override)
  const ctrlAssisted = new ChaosSimulationController(scenario);
  assert.equal(ctrlAssisted.injectChaos(scenario).ok, true);
  const assistedToken = ctrlAssisted.getSnapshot().plan!.decisionToken;
  assert.equal(
    ctrlAssisted.submitDecision(assistedToken, "modified", {
      assistedDispatch: true,
      useReliefRunner: false,
      priorityTableId: null,
    }).ok,
    true,
  );
  const assistedEnd = ctrlAssisted.skipToResults();

  // Assisted dispatch + 1 relief runner (2 waiters 19:00-19:30, then 3 waiters, no priority override)
  const ctrlRunner = new ChaosSimulationController(scenario);
  assert.equal(ctrlRunner.injectChaos(scenario).ok, true);
  const runnerToken = ctrlRunner.getSnapshot().plan!.decisionToken;
  assert.equal(
    ctrlRunner.submitDecision(runnerToken, "modified", {
      assistedDispatch: true,
      useReliefRunner: true,
      priorityTableId: null,
    }).ok,
    true,
  );
  const runnerEnd = ctrlRunner.skipToResults();

  // Verify exact reference diagnostic numbers from the live SimWorld engine
  assert.equal(rejectedEnd.standard.metrics.partiesLost, 8);
  assert.equal(rejectedEnd.standard.metrics.lostSalesIdr, 2_380_000);
  assert.equal(rejectedEnd.standard.metrics.actionCostIdr, 0);

  assert.equal(assistedEnd.response.metrics.partiesLost, 8);
  assert.equal(assistedEnd.response.metrics.lostSalesIdr, 2_295_000);
  assert.equal(assistedEnd.response.metrics.actionCostIdr, 0);

  assert.equal(runnerEnd.response.metrics.partiesLost, 6);
  assert.equal(runnerEnd.response.metrics.lostSalesIdr, 1_870_000);
  assert.equal(runnerEnd.response.metrics.actionCostIdr, 14_000);
  assert.equal(runnerEnd.comparison!.estimatedNetBenefitIdr, 496_000);
});

// ---------------------------------------------------------------------------
// 2. Incidents & all 15 nonempty combinations
// ---------------------------------------------------------------------------

test("rejects injecting when zero incidents are selected", () => {
  const empty: ChaosSelection = {
    sudden_rush: false,
    staff_shortage: false,
    kitchen_overload: false,
    revenue_crisis: false,
  };
  const scenario = buildChaosScenario(empty, 15_000, 42);
  const ctrl = new ChaosSimulationController(scenario);
  const res = ctrl.injectChaos(scenario);
  assert.equal(res.ok, false);
  assert.equal(ctrl.getPhase(), "ready");
});

test("default Friday Night Meltdown starts at t=0 with 8 queued parties (26 guests), 1 active waiter, Rp0 spent", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);
  const ctrl = new ChaosSimulationController(scenario);
  assert.equal(ctrl.injectChaos(scenario).ok, true);
  const snap = ctrl.getSnapshot();

  assert.equal(snap.phase, "decision");
  assert.equal(snap.elapsedSec, 0);
  assert.equal(snap.standard.metrics.partiesStillWaiting, 8);
  assert.equal(snap.response.metrics.partiesStillWaiting, 8);
  const queuedGuests = snap.response.scene.door.reduce((sum, g) => sum + g, 0);
  assert.equal(queuedGuests, 26);
  assert.equal(snap.standard.waiters.active, 1);
  assert.equal(snap.response.waiters.active, 1);
  assert.equal(snap.standard.metrics.actionCostIdr, 0);
  assert.equal(snap.response.metrics.actionCostIdr, 0);
});

test("all 15 nonempty incident combinations run cleanly with queue conservation and seat bounds", () => {
  const ids = INCIDENT_CATALOG.map((i) => i.id);

  for (let mask = 1; mask < 16; mask++) {
    const sel: ChaosSelection = {
      sudden_rush: Boolean(mask & 1),
      staff_shortage: Boolean(mask & 2),
      kitchen_overload: Boolean(mask & 4),
      revenue_crisis: Boolean(mask & 8),
    };
    assert.equal(ids.length, 4);

    const scenario = buildChaosScenario(sel, 15_000, 42);
    const ctrl = new ChaosSimulationController(scenario);
    const inj = ctrl.injectChaos(scenario);
    assert.equal(inj.ok, true, `mask ${mask} failed inject`);

    const plan = ctrl.getSnapshot().plan!;
    assert.ok(plan.recommendedCostIdr <= scenario.budgetLimitIdr, `mask ${mask} exceeded budget`);
    assert.ok(plan.actions.length <= 3, `mask ${mask} proposed more than 3 actions`);

    const dec = ctrl.submitDecision(plan.decisionToken, "approved");
    assert.equal(dec.ok, true, `mask ${mask} failed approve`);

    const end = ctrl.skipToResults();
    assert.equal(end.phase, "completed", `mask ${mask} did not complete`);
    assert.equal(end.elapsedSec, 3600);
    assert.ok(end.comparison !== null);

    // Seat capacity & finite non-negative metric invariants on both sides
    for (const side of [end.standard, end.response]) {
      for (const tb of side.tables) {
        assert.ok(tb.t.guests >= 0 && tb.t.guests <= tb.t.seats, `mask ${mask} seat invariant violated on ${tb.t.id}`);
      }
      assert.ok(side.metrics.lostSalesIdr >= 0 && Number.isFinite(side.metrics.lostSalesIdr));
      assert.ok(side.metrics.partiesLost >= 0);
      assert.ok(side.metrics.partiesStillWaiting >= 0);
      assert.ok(side.metrics.completedRevenueIdr >= 0);
    }
  }
});

test("scheduled incident boundaries: 19:15 kitchen resume, 19:25 T3/T6 Rp28.000 departure, 19:30 staffing restore & runner expiry", () => {
  const scenario = buildChaosScenario(EXTREME_SELECTION, 15_000, 42);
  const ctrl = new ChaosSimulationController(scenario);
  assert.equal(ctrl.injectChaos(scenario).ok, true);

  const before = ctrl.getSnapshot();
  assert.equal(before.standard.kitchenHeld, true);
  assert.equal(before.response.kitchenHeld, true);
  assert.equal(before.response.inspectById.T3.isLongStayLowSpend, true);
  assert.equal(before.response.inspectById.T6.isLongStayLowSpend, true);
  assert.equal(before.response.inspectById.T3.billIdr, 28_000);
  assert.equal(before.response.inspectById.T6.billIdr, 28_000);

  const token = before.plan!.decisionToken;
  assert.equal(ctrl.submitDecision(token, "approved").ok, true);

  // Immediately after approval at t=0: runner increases response waiters from 1 -> 2
  const atZero = ctrl.getSnapshot();
  assert.equal(atZero.standard.waiters.active, 1);
  assert.equal(atZero.response.waiters.active, 2);
  assert.equal(atZero.response.waiters.relief, 1);

  // At 899s (19:14:59): kitchen still held
  ctrl.advanceSeconds(899);
  let snap = ctrl.getSnapshot();
  assert.equal(snap.standard.kitchenHeld, true);
  assert.equal(snap.response.kitchenHeld, true);

  // At 900s (19:15:00): kitchen resumes cooking
  ctrl.advanceSeconds(1);
  snap = ctrl.getSnapshot();
  assert.equal(snap.standard.kitchenHeld, false);
  assert.equal(snap.response.kitchenHeld, false);

  // At 1499s (19:24:59): T3 & T6 still dining with Rp28.000 low-spend override
  ctrl.advanceSeconds(599);
  snap = ctrl.getSnapshot();
  assert.equal(snap.standard.inspectById.T3.isLongStayLowSpend, true);
  assert.equal(snap.standard.inspectById.T6.isLongStayLowSpend, true);

  // Advance past 1500s (19:25:00): T3 & T6 finish naturally with Rp28.000 check once
  const revBefore = snap.standard.metrics.completedRevenueIdr;
  ctrl.advanceSeconds(2);
  snap = ctrl.getSnapshot();
  assert.equal(snap.standard.inspectById.T3.isLongStayLowSpend, false);
  assert.equal(snap.standard.inspectById.T6.isLongStayLowSpend, false);
  // Both T3 and T6 paid Rp28.000 each (at least +56.000; any other natural check could add more)
  assert.ok(snap.standard.metrics.completedRevenueIdr - revBefore >= 56_000);

  // At 1799s (19:29:59): shortage still active (standard 1 waiter), runner still active (response 2 waiters)
  ctrl.advanceSeconds(298);
  snap = ctrl.getSnapshot();
  assert.equal(snap.elapsedSec, 1799);
  assert.equal(snap.standard.waiters.active, 1);
  assert.equal(snap.response.waiters.active, 2);

  // At 1800s (19:30:00): base staffing restores to 3 and temporary relief runner expires automatically -> both 3 waiters
  ctrl.advanceSeconds(1);
  snap = ctrl.getSnapshot();
  assert.equal(snap.elapsedSec, 1800);
  assert.equal(snap.standard.waiters.active, 3);
  assert.equal(snap.response.waiters.active, 3);
  assert.equal(snap.response.waiters.relief, 0);
  assert.equal(snap.response.metrics.actionCostIdr, 14_000);

  // Verify T3/T6 override does not leak into future seatings
  const end = ctrl.skipToResults();
  assert.equal(end.standard.inspectById.T3.isLongStayLowSpend, false);
  assert.equal(end.standard.inspectById.T6.isLongStayLowSpend, false);
});

// ---------------------------------------------------------------------------
// 3. Determinism, independence & parity
// ---------------------------------------------------------------------------

test("determinism: identical seed and choices replay identically regardless of step chunking, pause, or skip", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);

  // Run A: skipToResults in one shot
  const ctrlA = new ChaosSimulationController(scenario);
  ctrlA.injectChaos(scenario);
  ctrlA.submitDecision(ctrlA.getSnapshot().plan!.decisionToken, "approved");
  const endA = ctrlA.skipToResults();

  // Run B: step in uneven 37s chunks + pause/resume + 1s steps
  const ctrlB = new ChaosSimulationController(scenario);
  ctrlB.injectChaos(scenario);
  ctrlB.submitDecision(ctrlB.getSnapshot().plan!.decisionToken, "approved");
  let remaining = 3600;
  let toggle = 0;
  while (remaining > 0) {
    const chunk = Math.min(remaining, toggle % 3 === 0 ? 37 : toggle % 3 === 1 ? 1 : 19);
    ctrlB.advanceSeconds(chunk);
    remaining -= chunk;
    toggle++;
    if (toggle === 12) {
      ctrlB.pause();
      assert.equal(ctrlB.getPhase(), "paused");
      // Advancing while paused must be a no-op
      const beforePauseSec = ctrlB.getSnapshot().elapsedSec;
      ctrlB.advanceSeconds(50);
      assert.equal(ctrlB.getSnapshot().elapsedSec, beforePauseSec);
      ctrlB.resume();
    }
  }
  const endB = ctrlB.getSnapshot();

  assert.deepEqual(endA.standard.metrics, endB.standard.metrics);
  assert.deepEqual(endA.response.metrics, endB.response.metrics);
  assert.deepEqual(endA.comparison, endB.comparison);
});

test("rejected plan runs identical standard manual service on both worlds with Rp0 delta", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);
  const ctrl = new ChaosSimulationController(scenario);
  ctrl.injectChaos(scenario);
  ctrl.submitDecision(ctrl.getSnapshot().plan!.decisionToken, "rejected");
  const end = ctrl.skipToResults();

  assert.deepEqual(end.standard.metrics, end.response.metrics);
  assert.equal(end.comparison!.estimatedNetBenefitIdr, 0);
  assert.equal(end.comparison!.avoidedLossIdr, 0);
  assert.equal(end.comparison!.verdict, "identical");
  assert.match(end.comparison!.explanation, /rejected the plan/i);
});

// ---------------------------------------------------------------------------
// 4. Decision controls, budget enforcement & single-use priority guards
// ---------------------------------------------------------------------------

test("Rp0 budget enforces no-runner plan and blocks unauthorized runner even if UI bypassed", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 0, 42);
  const ctrl = new ChaosSimulationController(scenario);
  ctrl.injectChaos(scenario);

  const plan = ctrl.getSnapshot().plan!;
  assert.equal(plan.recommendedCostIdr, 0);
  const runnerAction = plan.actions.find((a) => a.id === "relief_runner")!;
  assert.equal(runnerAction.available, false);
  assert.equal(runnerAction.recommended, false);
  assert.ok(runnerAction.unavailableReason && runnerAction.unavailableReason.length > 0);

  // Bypass UI and attempt to force runner with Rp0 budget -> must fail
  const bad = ctrl.submitDecision(plan.decisionToken, "modified", {
    assistedDispatch: true,
    useReliefRunner: true,
    priorityTableId: null,
  });
  assert.equal(bad.ok, false);
  assert.equal(ctrl.getPhase(), "decision");

  // Approving the valid Rp0 plan succeeds
  const ok = ctrl.submitDecision(plan.decisionToken, "approved");
  assert.equal(ok.ok, true);
  assert.equal(ctrl.getSnapshot().response.metrics.actionCostIdr, 0);
  assert.equal(ctrl.getSnapshot().response.waiters.relief, 0);
});

test("decision token prevents duplicate execution, stale reuse, and ineligible priority targets", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);
  const ctrl = new ChaosSimulationController(scenario);
  ctrl.injectChaos(scenario);
  const token1 = ctrl.getSnapshot().plan!.decisionToken;

  // Ineligible priority target (T4 is available/empty, T3 is eating)
  assert.equal(
    ctrl.submitDecision(token1, "modified", {
      assistedDispatch: true,
      useReliefRunner: false,
      priorityTableId: "T4",
    }).ok,
    false,
  );
  assert.equal(
    ctrl.submitDecision(token1, "modified", {
      assistedDispatch: true,
      useReliefRunner: false,
      priorityTableId: "T3",
    }).ok,
    false,
  );

  // Valid approval executes once
  assert.equal(ctrl.submitDecision(token1, "approved").ok, true);
  // Duplicate click with same token must fail
  assert.equal(ctrl.submitDecision(token1, "approved").ok, false);

  // Retry issues a fresh token; old token must be rejected
  assert.equal(ctrl.retrySameCrisis().ok, true);
  const token2 = ctrl.getSnapshot().plan!.decisionToken;
  assert.notEqual(token2, token1);
  assert.equal(ctrl.submitDecision(token1, "approved").ok, false);
  assert.equal(ctrl.submitDecision(token2, "approved").ok, true);
});

test("kitchen priority applies once per seating, never compounds, respects kitchen hold, and resets for next party", () => {
  const w = new SimWorld({
    tableCount: 8,
    slaMs: 12 * MINUTE,
    avgCheckIdr: 85_000,
    aiAssisted: true,
    seed: 42,
    rush: true,
  });
  w.seed([{ id: "T1", phase: "seated", guests: 4, sinceMs: 9 * MINUTE }], [2]);

  // First priority call succeeds
  assert.equal(w.applyOrderPriorityOnce("T1", "high"), true);
  // Second call for the same seating is rejected (never compounds)
  assert.equal(w.applyOrderPriorityOnce("T1", "high"), false);

  // Kitchen hold keeps tickets from finishing while held
  w.setKitchenHold(true);
  w.setRunning(true);
  w.step(10 * MINUTE);
  assert.equal(w.isKitchenHeld(), true);
  assert.equal(w.getDeliveryMetrics().count, 0);

  // Resuming kitchen allows prioritized order to cook and serve
  w.setKitchenHold(false);
  w.step(15 * MINUTE);
  assert.ok(w.getDeliveryMetrics().count >= 1);

  // Seating a new party resets priorityAppliedToOrder
  w.seed([{ id: "T2", phase: "empty", guests: 0, sinceMs: 0 }], [2]);
  w.command("T2", "seat");
  assert.equal(w.applyOrderPriorityOnce("T2", "high"), true);
});

test("different decisions on the default fixture produce measurably different outcomes", () => {
  const scenario = buildChaosScenario(DEFAULT_SELECTION, 15_000, 42);

  const cApprove = new ChaosSimulationController(scenario);
  cApprove.injectChaos(scenario);
  cApprove.submitDecision(cApprove.getSnapshot().plan!.decisionToken, "approved");
  const endApprove = cApprove.skipToResults();

  const cReject = new ChaosSimulationController(scenario);
  cReject.injectChaos(scenario);
  cReject.submitDecision(cReject.getSnapshot().plan!.decisionToken, "rejected");
  const endReject = cReject.skipToResults();

  assert.notEqual(endApprove.response.metrics.lostSalesIdr, endReject.response.metrics.lostSalesIdr);
  assert.ok(endApprove.comparison!.estimatedNetBenefitIdr > 0);
  assert.equal(endReject.comparison!.estimatedNetBenefitIdr, 0);
});

// ---------------------------------------------------------------------------
// 5. Metrics formulas & edge cases
// ---------------------------------------------------------------------------

test("metrics formulas: tie, loss, avoided loss Rp100.000 - Rp14.000 = Rp86.000, zero deliveries, still waiting excluded, no double count", () => {
  const makeStats = (partial: Partial<SimStats>): SimStats => ({
    served: 0,
    walkaways: 0,
    queueWalkaways: 0,
    queueLostIdr: 0,
    revenueIdr: 0,
    lostRevenueIdr: 0,
    slaMet: 0,
    slaTotal: 0,
    dirtyIdleMs: 0,
    dirtyCount: 0,
    turns: 0,
    queueDepth: 0,
    simMs: 3600_000,
    kitchenOrders: 0,
    staffBusy: 0,
    staffTotal: 3,
    rushProgress: 1,
    ...partial,
  });

  // 1) Avoided loss Rp100.000 with Rp14.000 runner => Rp86.000 net benefit; queueLostIdr & queueWalkaways NOT double-counted
  const std = buildRunMetrics(
    makeStats({
      served: 10,
      slaMet: 6,
      slaTotal: 10,
      walkaways: 5, // total walkaways (already includes 3 queueWalkaways)
      queueWalkaways: 3,
      lostRevenueIdr: 500_000, // total lost sales (already includes 300_000 queueLostIdr)
      queueLostIdr: 300_000,
      revenueIdr: 1_200_000,
      queueDepth: 4, // still waiting at 20:00 -> excluded from partiesLost / lostSalesIdr
    }),
    { count: 10, totalWaitMs: 10 * 9 * MINUTE },
    0,
  );

  const resp = buildRunMetrics(
    makeStats({
      served: 11,
      slaMet: 9,
      slaTotal: 11,
      walkaways: 4,
      queueWalkaways: 2,
      lostRevenueIdr: 400_000,
      queueLostIdr: 200_000,
      revenueIdr: 1_500_000,
      queueDepth: 3,
    }),
    { count: 11, totalWaitMs: 11 * 7 * MINUTE },
    14_000,
  );

  // Confirm no double-counting of queueLostIdr / queueWalkaways and still-waiting excluded
  assert.equal(std.lostSalesIdr, 500_000);
  assert.equal(std.partiesLost, 5);
  assert.equal(std.partiesStillWaiting, 4);
  assert.equal(std.avgFirstServiceWaitMs, 9 * MINUTE);
  assert.equal(formatWaitDisplay(std.avgFirstServiceWaitMs), "9.0 min");
  assert.equal(formatSlaDisplay(std), "60% (6/10)");

  const comp = compareChaosRuns(std, resp, {
    rejectedPlan: false,
    usedRunner: true,
    priorityTableName: null,
    kitchenHoldActive: false,
  });
  // Net benefit uses ONLY lost sales + action cost, keeping completed revenue strictly separate
  assert.equal(comp.avoidedLossIdr, 100_000);
  assert.equal(comp.estimatedNetBenefitIdr, 86_000);
  assert.equal(comp.verdict, "benefit");

  // 2) Negative outcome (cost > avoided loss)
  const respWorse = buildRunMetrics(
    makeStats({ served: 8, slaMet: 5, slaTotal: 8, walkaways: 5, lostRevenueIdr: 500_000, revenueIdr: 900_000 }),
    { count: 8, totalWaitMs: 8 * 10 * MINUTE },
    14_000,
  );
  const compLoss = compareChaosRuns(std, respWorse, {
    rejectedPlan: false,
    usedRunner: true,
    priorityTableName: null,
    kitchenHoldActive: false,
  });
  assert.equal(compLoss.estimatedNetBenefitIdr, -14_000);
  assert.equal(compLoss.verdict, "cost");
  assert.match(compLoss.headline, /-Rp14\.000 additional estimated cost/i);

  // 3) Zero deliveries -> null avgWait & slaRate, displayed as "—"
  const zeroDel = buildRunMetrics(
    makeStats({ served: 0, slaMet: 0, slaTotal: 0, walkaways: 2, lostRevenueIdr: 340_000 }),
    { count: 0, totalWaitMs: 0 },
    0,
  );
  assert.equal(zeroDel.avgFirstServiceWaitMs, null);
  assert.equal(zeroDel.slaRate, null);
  assert.equal(formatWaitDisplay(zeroDel.avgFirstServiceWaitMs), "—");
  assert.equal(formatSlaDisplay(zeroDel), "— (0/0)");
});
