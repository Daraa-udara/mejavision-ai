import { formatIdr } from "@/lib/economics";
import type { SimWorld } from "@/lib/simulation";
import { MINUTE } from "@/lib/timing";
import { CHAOS_CONSTANTS, type ChaosScenario } from "./scenarios";

export type RecoveryActionId = "assisted_dispatch" | "relief_runner" | "kitchen_priority";

export interface RecoveryAction {
  id: RecoveryActionId;
  title: string;
  detail: string;
  costIdr: number;
  recommended: boolean;
  available: boolean;
  unavailableReason?: string;
  /** For kitchen_priority: the eligible waiting table id (e.g. "T1"). */
  targetTableId?: string;
  targetTableName?: string;
  /** For relief_runner: duration in simulated minutes (30). */
  durationMins?: number;
}

export interface RecoveryPlan {
  readonly engineLabel: "Local simulation planner";
  readonly decisionToken: string;
  readonly scenarioSeed: number;
  readonly headline: string;
  readonly evidence: readonly string[];
  readonly actions: readonly RecoveryAction[];
  readonly expectedEffect: string;
  readonly tradeoff: string;
  readonly recommendedCostIdr: number;
  readonly budgetLimitIdr: number;
}

export interface ManagerDecisionChoice {
  assistedDispatch: boolean;
  useReliefRunner: boolean;
  priorityTableId: string | null;
}

export function getDefaultChoiceFromPlan(plan: RecoveryPlan): ManagerDecisionChoice {
  const dispatch = plan.actions.find((a) => a.id === "assisted_dispatch");
  const runner = plan.actions.find((a) => a.id === "relief_runner");
  const priority = plan.actions.find((a) => a.id === "kitchen_priority");
  return {
    assistedDispatch: Boolean(dispatch?.recommended && dispatch.available),
    useReliefRunner: Boolean(runner?.recommended && runner.available),
    priorityTableId:
      priority?.recommended && priority.available && priority.targetTableId
        ? priority.targetTableId
        : null,
  };
}

export function computeChoiceCostIdr(choice: ManagerDecisionChoice): number {
  return choice.useReliefRunner ? CHAOS_CONSTANTS.runnerCostIdr : 0;
}

/**
 * Derive a constrained recovery plan strictly from observed t = 0 state after incidents
 * are injected. Never inspects future arrivals or hardcodes outcomes.
 */
export function buildRecoveryPlan(
  scenario: ChaosScenario,
  world: SimWorld,
  decisionToken: string,
): RecoveryPlan {
  const waiters = world.getWaiterBreakdown();
  const queuedParties = world.queue.length;
  const queuedGuests = world.queue.reduce((sum, p) => sum + p.guests, 0);
  const dirtyTables = world.tables.filter((t) => t.phase === "dirty");
  const seatedTables = world.tables
    .filter((t) => t.phase === "seated")
    .map((t) => ({
      table: t,
      waitMins: Math.round((world.t - t.seatedAt) / MINUTE),
    }))
    .sort((a, b) => b.waitMins - a.waitMins);

  const lowSpendTables = world.tables.filter(
    (t) =>
      t.phase === "eating" &&
      t.longStayOverride &&
      t.checkOverrideIdr !== undefined &&
      t.checkOverrideIdr < CHAOS_CONSTANTS.minSpendIdr,
  );
  const emptyTables = world.tables.filter((t) => t.phase === "empty");
  const kitchenHeld = world.isKitchenHeld();

  // --- Observed evidence bullets (drawn strictly from this world) ---
  const evidence: string[] = [];
  if (queuedParties > 0) {
    evidence.push(`${queuedParties} parties (${queuedGuests} guests) waiting at the door`);
  }
  if (waiters.unavailable > 0) {
    evidence.push(
      `Only ${waiters.active} of ${waiters.base} base waiters active until 19:30 (${waiters.unavailable} unavailable)`,
    );
  } else {
    evidence.push(`${waiters.active} base waiters active on the floor`);
  }
  if (kitchenHeld) {
    evidence.push("Kitchen hold active until 19:15 (tickets queue until cooking resumes)");
  }
  if (lowSpendTables.length > 0) {
    const names = lowSpendTables.map((t) => t.name).join(" & ");
    evidence.push(
      `${names} at ${CHAOS_CONSTANTS.revenueCrisisDwellMins}m dwell with ${formatIdr(CHAOS_CONSTANTS.revenueCrisisCheckIdr)} bills (< ${formatIdr(CHAOS_CONSTANTS.minSpendIdr)} min), blocking ${lowSpendTables.reduce((s, t) => s + t.guests, 0)} seats for 25m`,
    );
  }
  if (seatedTables.length > 0) {
    const top = seatedTables[0];
    evidence.push(
      `${top.table.name} (${top.table.guests} guests) already waiting ${top.waitMins}m vs ${CHAOS_CONSTANTS.slaMinutes}m target${dirtyTables.length > 0 ? `; ${dirtyTables.map((d) => d.name).join(", ")} dirty` : ""}`,
    );
  } else if (dirtyTables.length > 0) {
    evidence.push(`${dirtyTables.map((d) => d.name).join(", ")} waiting to be cleared`);
  }

  // --- Action 1: Assisted dispatch (always Rp0, always available) ---
  const bottleneckBits: string[] = [];
  if (dirtyTables.length > 0 && queuedParties > 0) {
    bottleneckBits.push(`clear ${dirtyTables.map((t) => t.name).join(", ")} first to seat the ${queuedParties}-party door queue`);
  }
  if (seatedTables.length > 0) {
    bottleneckBits.push(`serve ${seatedTables[0].table.name} (${seatedTables[0].waitMins}m waited) before SLA breach`);
  }
  if (lowSpendTables.length > 0) {
    const otherOpen = [...emptyTables, ...dirtyTables].map((t) => t.name).join(", ");
    bottleneckBits.push(
      `route turnover through suitable tables (${otherOpen || "available seats"}) without forcing ${lowSpendTables.map((t) => t.name).join(" & ")} out`,
    );
  }
  const dispatchAction: RecoveryAction = {
    id: "assisted_dispatch",
    title: "Assisted floor dispatch",
    detail:
      bottleneckBits.length > 0
        ? `30s alerts and urgency-ranked tasks: ${bottleneckBits.join("; ")}.`
        : "Switch floor staff to 30s alerts and urgency-ranked task prioritization.",
    costIdr: 0,
    recommended: true,
    available: true,
  };

  // --- Action 2: Temporary relief runner (30 min, Rp14.000, strictly budget-enforced) ---
  const queuedWork = queuedParties + dirtyTables.length + seatedTables.length;
  const staffConstrained = waiters.active <= 2 || (waiters.active <= 3 && queuedWork >= 8);
  const canAffordRunner = scenario.budgetLimitIdr >= CHAOS_CONSTANTS.runnerCostIdr;
  const runnerRecommended = staffConstrained && canAffordRunner;

  let runnerDetail: string;
  if (waiters.unavailable > 0) {
    runnerDetail = `Add 1 temporary runner from 19:00–19:30 (${waiters.active} → ${waiters.active + 1} active waiters) at ${formatIdr(CHAOS_CONSTANTS.runnerHourlyIdr)}/hr. Expires automatically at 19:30 when base roster returns.`;
  } else {
    runnerDetail = `Add 1 temporary runner from 19:00–19:30 (${waiters.active} → ${waiters.active + 1} active waiters) to absorb the ${queuedParties}-party queue. Expires at 19:30.`;
  }

  const runnerAction: RecoveryAction = {
    id: "relief_runner",
    title: "Call 1 relief runner (30 min)",
    detail: runnerDetail,
    costIdr: CHAOS_CONSTANTS.runnerCostIdr,
    recommended: runnerRecommended,
    available: canAffordRunner,
    unavailableReason: canAffordRunner
      ? undefined
      : `Unavailable under ${formatIdr(scenario.budgetLimitIdr)} extra payroll limit (needs ${formatIdr(CHAOS_CONSTANTS.runnerCostIdr)}).`,
    durationMins: CHAOS_CONSTANTS.runnerDurationMins,
  };

  // --- Action 3: High-priority kitchen order (at most 1 eligible waiting table, Rp0) ---
  // Eligible: seated party waiting >= 50% of 12-min SLA (6 min), or longest waiting seated party.
  const slaThresholdMins = Math.round(CHAOS_CONSTANTS.slaMinutes * 0.5);
  const eligibleSeat = seatedTables.find((s) => s.waitMins >= slaThresholdMins) ?? null;
  const competingTables = seatedTables
    .filter((s) => s.table.id !== eligibleSeat?.table.id)
    .map((s) => `${s.table.name} (${s.waitMins}m)`);

  const priorityAction: RecoveryAction = eligibleSeat
    ? {
        id: "kitchen_priority",
        title: `Prioritize ${eligibleSeat.table.name} kitchen order`,
        detail:
          `${eligibleSeat.table.name} (${eligibleSeat.table.guests} guests) has waited ${eligibleSeat.waitMins}m vs ${CHAOS_CONSTANTS.slaMinutes}m target` +
          (competingTables.length > 0 ? `, competing with ${competingTables.join(", ")} and queued arrivals.` : ".") +
          (kitchenHeld
            ? " Respects the 19:15 kitchen hold — ticket moves to front of queue once cooking resumes."
            : " Applied once for this seating only."),
        costIdr: 0,
        recommended: true,
        available: true,
        targetTableId: eligibleSeat.table.id,
        targetTableName: eligibleSeat.table.name,
      }
    : {
        id: "kitchen_priority",
        title: "Prioritize urgent kitchen order",
        detail: "No waiting table is currently close to the 12-minute service target.",
        costIdr: 0,
        recommended: false,
        available: false,
        unavailableReason: "No seated table is within 6 minutes of the 12-minute SLA.",
      };

  const actions: RecoveryAction[] = [dispatchAction, runnerAction, priorityAction];
  const recommendedCostIdr = actions.reduce(
    (sum, a) => sum + (a.recommended && a.available ? a.costIdr : 0),
    0,
  );

  // Build concise headline, expected effect, and honest trade-off
  let headline: string;
  if (runnerRecommended) {
    headline = `Dispatch + 30-min relief runner${eligibleSeat ? ` + ${eligibleSeat.table.name} priority` : ""}`;
  } else if (!canAffordRunner && staffConstrained) {
    headline = `Zero-cost floor recovery (${formatIdr(0)} payroll cap)`;
  } else {
    headline = `Assisted dispatch${eligibleSeat ? ` + ${eligibleSeat.table.name} priority` : ""} (${formatIdr(0)})`;
  }

  const effectBits: string[] = [
    "Faster task alerts (30s vs ~2.5m manual) and urgent-first ordering cut dirty-table idle time and rescue waiting parties",
  ];
  if (runnerRecommended) {
    effectBits.push(
      `doubling active floor capacity (${waiters.active} → ${waiters.active + 1} waiters) through 19:30`,
    );
  }
  if (eligibleSeat) {
    effectBits.push(
      kitchenHeld
        ? `placing ${eligibleSeat.table.name} first when cooking resumes at 19:15`
        : `expediting ${eligibleSeat.table.name}'s kitchen ticket once`,
    );
  }
  const expectedEffect = `${effectBits.join(", ")}.`;

  let tradeoff: string;
  if (runnerRecommended) {
    tradeoff = `Commits ${formatIdr(CHAOS_CONSTANTS.runnerCostIdr)} in temporary payroll upfront${eligibleSeat ? ` and shifts kitchen priority toward ${eligibleSeat.table.name} ahead of newer tickets` : ""}${kitchenHeld ? "; cannot bypass the 19:15 kitchen hold" : ""}.`;
  } else if (!canAffordRunner && staffConstrained) {
    tradeoff = `Stays within your ${formatIdr(scenario.budgetLimitIdr)} payroll limit, so ${waiters.active} waiter must handle all tables until base staff return at 19:30—expect heavier door losses than with a runner.`;
  } else if (kitchenHeld) {
    tradeoff =
      "Zero extra payroll, but the 15-minute kitchen hold still delays all meals until 19:15; prioritizing one table slightly delays competing orders.";
  } else {
    tradeoff = eligibleSeat
      ? `Zero extra payroll; prioritizing ${eligibleSeat.table.name} may slightly delay competing orders like ${competingTables[0] ?? "newly seated tables"}.`
      : "Zero extra payroll; recovery relies on faster table turns rather than added staff.";
  }

  return Object.freeze({
    engineLabel: "Local simulation planner",
    decisionToken,
    scenarioSeed: scenario.seed,
    headline,
    evidence: Object.freeze(evidence),
    actions: Object.freeze(actions),
    expectedEffect,
    tradeoff,
    recommendedCostIdr,
    budgetLimitIdr: scenario.budgetLimitIdr,
  });
}
