import { formatClock, formatIdr } from "@/lib/economics";
import { SimWorld, type SimTable, type SimWorldEvent } from "@/lib/simulation";
import { getStatusMeta } from "@/lib/status";
import { LIMITS, MINUTE } from "@/lib/timing";
import type { DisplayStatus, SimScene, SimStage, TableState, TableStatus } from "@/lib/types";
import type { SceneTable } from "@/components/FloorScene";
import {
  buildRunMetrics,
  compareChaosRuns,
  type ChaosComparison,
  type RunMetrics,
} from "./metrics";
import {
  buildRecoveryPlan,
  computeChoiceCostIdr,
  getDefaultChoiceFromPlan,
  type ManagerDecisionChoice,
  type RecoveryPlan,
} from "./planner";
import {
  CHAOS_CONSTANTS,
  formatIncidentPreview,
  formatScenarioName,
  formatSimClock,
  type ChaosScenario,
} from "./scenarios";

export type ChaosPhase = "ready" | "decision" | "running" | "paused" | "completed";
export type ViewSide = "response" | "standard";

export interface HighlightEvent {
  id: string;
  simSec: number;
  clock: string;
  side: ViewSide | "both";
  tone: "info" | "good" | "warn" | "alert";
  text: string;
  tableId?: string;
}

export interface AccountabilityEntry {
  id: string;
  simSec: number;
  clock: string;
  category: "incident" | "evidence" | "proposal" | "decision" | "action" | "schedule" | "outcome";
  title: string;
  detail: string;
}

export interface TableInspectDetail {
  id: string;
  name: string;
  seats: number;
  guests: number;
  status: DisplayStatus;
  statusLabel: string;
  stageText: string;
  timerText: string;
  dwellMins: number | null;
  billIdr: number | null;
  isLongStayLowSpend: boolean;
  priorityActive: boolean;
  actionNote: string | null;
}

export interface ChaosWorldViewSnapshot {
  side: ViewSide;
  aiMode: boolean;
  tables: SceneTable[];
  inspectById: Record<string, TableInspectDetail>;
  scene: SimScene;
  metrics: RunMetrics;
  waiters: { base: number; unavailable: number; relief: number; active: number };
  kitchenHeld: boolean;
  kitchenOrders: number;
}

export interface ChaosUiSnapshot {
  phase: ChaosPhase;
  scenario: ChaosScenario;
  elapsedSec: number;
  durationSec: number;
  clockLabel: string;
  progress: number;
  plan: RecoveryPlan | null;
  decisionKind: "approved" | "modified" | "rejected" | null;
  decisionChoice: ManagerDecisionChoice | null;
  standard: ChaosWorldViewSnapshot;
  response: ChaosWorldViewSnapshot;
  highlights: readonly HighlightEvent[];
  accountability: readonly AccountabilityEntry[];
  comparison: ChaosComparison | null;
  changedTableIds: readonly string[];
  kitchenHoldRemainingSec: number;
  staffShortageRemainingSec: number;
  reliefRunnerRemainingSec: number;
}

export interface DecisionResult {
  ok: boolean;
  error?: string;
}

const STAGE_TEXT: Record<SimStage, string> = {
  empty: "",
  needs_waiter: "needs a waiter",
  ordering: "taking order",
  in_kitchen: "in the kitchen",
  food_ready: "food at the pass",
  serving: "serving",
  eating: "",
  needs_clearing: "needs clearing",
  clearing: "clearing",
};

function createInitializedWorld(
  scenario: ChaosScenario,
  aiAssisted: boolean,
  onEvent?: (ev: SimWorldEvent) => void,
): SimWorld {
  const w = new SimWorld({
    tableCount: CHAOS_CONSTANTS.tableCount,
    slaMs: scenario.slaMs,
    avgCheckIdr: scenario.avgCheckIdr,
    aiAssisted,
    seed: scenario.seed,
    rush: true,
    assumptions: { ...scenario.assumptions },
    onEvent,
  });

  // Seed opening floor in exact table order (T1..T8) and opening queue [2, 4].
  w.seed(
    scenario.openingFloor.map((row) => ({
      id: row.id,
      phase: row.phase,
      guests: row.guests,
      sinceMs: row.minutes * MINUTE,
    })),
    [...scenario.openingQueue],
  );
  return w;
}

function applyIncidentsAtZero(world: SimWorld, scenario: ChaosScenario): string[] {
  const changed: string[] = [];
  if (scenario.selection.sudden_rush) {
    world.appendQueuedParties(CHAOS_CONSTANTS.suddenRushParties);
  }
  if (scenario.selection.staff_shortage) {
    world.setBaseWaiterReduction(CHAOS_CONSTANTS.staffShortageUnavailable);
  }
  if (scenario.selection.kitchen_overload) {
    world.setKitchenHold(true);
  }
  if (scenario.selection.revenue_crisis) {
    for (const tableId of CHAOS_CONSTANTS.revenueCrisisTables) {
      const ok = world.setEatingOverride(tableId, {
        elapsedMs: CHAOS_CONSTANTS.revenueCrisisDwellMins * MINUTE,
        remainingMs: CHAOS_CONSTANTS.revenueCrisisRemainingMins * MINUTE,
        checkIdr: CHAOS_CONSTANTS.revenueCrisisCheckIdr,
      });
      if (ok) changed.push(tableId);
    }
  }
  return changed;
}

function adaptTable(
  tb: SimTable,
  world: SimWorld,
  stage: SimStage,
  scenario: ChaosScenario,
  priorityTableId: string | null,
  usedRunner: boolean,
  side: ViewSide,
): { sceneTable: SceneTable; inspect: TableInspectDetail } {
  const t = world.t;
  let status: TableStatus = "AVAILABLE";
  if (tb.phase === "seated") {
    status = t - tb.seatedAt > scenario.slaMs ? "URGENT" : "WAITING";
  } else if (tb.phase === "eating") {
    status = "DINING";
  } else if (tb.phase === "dirty") {
    status = "DIRTY";
  }

  const isLowSpend = Boolean(
    tb.phase === "eating" &&
      tb.longStayOverride &&
      tb.checkOverrideIdr !== undefined &&
      tb.checkOverrideIdr < CHAOS_CONSTANTS.minSpendIdr,
  );
  const disp: DisplayStatus = isLowSpend ? "LOW_YIELD" : status;
  const meta = getStatusMeta(disp);

  let timerMs = 0;
  let timer = "Open";
  let dwellMins: number | null = null;
  let billIdr: number | null = null;
  let overdue = false;

  if (tb.phase === "seated") {
    timerMs = Math.max(0, t - tb.seatedAt);
    timer = formatClock(timerMs);
    overdue = timerMs > scenario.slaMs;
  } else if (tb.phase === "eating") {
    timerMs = Math.max(0, t - tb.seatedAt);
    dwellMins = Math.round(timerMs / MINUTE);
    timer = `${dwellMins}m`;
    billIdr = tb.checkOverrideIdr ?? tb.guests * scenario.avgCheckIdr;
  } else if (tb.phase === "dirty") {
    timerMs = Math.max(0, t - tb.dirtyAt);
    timer = formatClock(timerMs);
    overdue = timerMs > LIMITS.resetTargetMinutes * MINUTE;
  }

  const heldInKitchen = stage === "in_kitchen" && world.isKitchenHeld();
  const stageText = heldInKitchen
    ? "kitchen hold"
    : overdue && tb.phase === "dirty"
      ? "reset overdue"
      : isLowSpend
        ? `${formatIdr(billIdr ?? 0)} · low spend`
        : STAGE_TEXT[stage];

  const tableState: TableState = {
    id: tb.id,
    name: tb.name,
    zone: tb.zone,
    roi: tb.roi,
    seats: tb.seats,
    status,
    statusSince: tb.phase === "dirty" ? tb.dirtyAt : tb.seatedAt,
    personSince: tb.phase === "seated" || tb.phase === "eating" ? tb.seatedAt : null,
    personLastSeen: tb.phase === "seated" || tb.phase === "eating" ? t : null,
    tablewareSince: tb.phase === "eating" || tb.phase === "dirty" ? tb.seatedAt : null,
    tablewareLastSeen: tb.phase === "eating" || tb.phase === "dirty" ? t : null,
    waitStart: tb.phase === "seated" ? tb.seatedAt : null,
    diningStart: tb.phase === "eating" ? tb.seatedAt : null,
    dirtySince: tb.phase === "dirty" ? tb.dirtyAt : null,
    guests: tb.guests,
    kitchenPriority: tb.priority,
    voucher: null,
    overrideUntil: null,
    lastObs: null,
    posItems: [],
    posBillIdr: billIdr ?? 0,
    baseDwellMins: 0,
    vipExempt: false,
    softUpsell: null,
    courtesyReminderSent: false,
    seatedAt: tb.phase === "seated" || tb.phase === "eating" ? tb.seatedAt : null,
    visionSource: "simulation",
  };

  let actionNote: string | null = null;
  if (side === "response") {
    if (tb.priority !== "normal") {
      actionNote = world.isKitchenHeld()
        ? "Priority queued — first to cook when kitchen resumes at 19:15."
        : "High-priority kitchen ticket active for this seating.";
    } else if (priorityTableId === tb.id && tb.phase === "eating") {
      actionNote = "Priority order was already served for this seating.";
    } else if (isLowSpend) {
      actionNote = "Monitored as low-spend overtime; guests are not forced out. Turnover routed to other tables.";
    } else if (usedRunner && world.getWaiterBreakdown().relief > 0 && (tb.phase === "dirty" || tb.phase === "seated")) {
      actionNote = "Covered by assisted dispatch + temporary relief runner (until 19:30).";
    }
  } else if (isLowSpend) {
    actionNote = "Long-stay low-spend party occupying seats until 19:25.";
  }

  return {
    sceneTable: {
      t: tableState,
      disp,
      hex: meta.hex,
      label: meta.label,
      timer,
      stage,
      stageText,
      overdue,
    },
    inspect: {
      id: tb.id,
      name: tb.name,
      seats: tb.seats,
      guests: tb.guests,
      status: disp,
      statusLabel: meta.label,
      stageText: stageText || meta.label,
      timerText: timer,
      dwellMins,
      billIdr,
      isLongStayLowSpend: isLowSpend,
      priorityActive: tb.priority !== "normal",
      actionNote,
    },
  };
}

function buildWorldSnapshot(
  world: SimWorld,
  side: ViewSide,
  scenario: ChaosScenario,
  actionCostIdr: number,
  priorityTableId: string | null,
  usedRunner: boolean,
): ChaosWorldViewSnapshot {
  const stages = world.stages();
  const tables: SceneTable[] = [];
  const inspectById: Record<string, TableInspectDetail> = {};

  for (const tb of world.tables) {
    const adapted = adaptTable(
      tb,
      world,
      stages[tb.id] ?? "empty",
      scenario,
      priorityTableId,
      usedRunner,
      side,
    );
    tables.push(adapted.sceneTable);
    inspectById[tb.id] = adapted.inspect;
  }

  return {
    side,
    aiMode: world.cfg.aiAssisted,
    tables,
    inspectById,
    scene: world.scene(),
    metrics: buildRunMetrics(world.stats, world.getDeliveryMetrics(), actionCostIdr),
    waiters: world.getWaiterBreakdown(),
    kitchenHeld: world.isKitchenHeld(),
    kitchenOrders: world.stats.kitchenOrders,
  };
}

/**
 * Pure, deterministic simulation controller for Chaos Mode.
 * Owns mutable `standardWorld` and `responseWorld` strictly outside React state.
 * Guarantees lockstep integer-second progression, strict budget & token enforcement,
 * and exact reproducibility across replay, view switching, pause, and skip.
 */
export class ChaosSimulationController {
  private phase: ChaosPhase = "ready";
  private scenario: ChaosScenario;
  private standardWorld: SimWorld;
  private responseWorld: SimWorld;
  private elapsedSec = 0;
  private plan: RecoveryPlan | null = null;
  private decisionKind: "approved" | "modified" | "rejected" | null = null;
  private decisionChoice: ManagerDecisionChoice | null = null;
  private actionCostIdr = 0;
  private decisionApplied = false;
  private tokenSeq = 0;
  private eventSeq = 0;
  private highlights: HighlightEvent[] = [];
  private accountability: AccountabilityEntry[] = [];
  private changedTableIds: string[] = [];
  private comparison: ChaosComparison | null = null;

  constructor(initialScenario: ChaosScenario) {
    this.scenario = initialScenario;
    this.standardWorld = createInitializedWorld(initialScenario, false);
    this.responseWorld = createInitializedWorld(initialScenario, false);
  }

  getPhase(): ChaosPhase {
    return this.phase;
  }

  getScenario(): ChaosScenario {
    return this.scenario;
  }

  /** Update setup scenario while in Ready (or reset back to Ready). */
  configureReady(scenario: ChaosScenario): ChaosUiSnapshot {
    this.scenario = scenario;
    this.phase = "ready";
    this.elapsedSec = 0;
    this.plan = null;
    this.decisionKind = null;
    this.decisionChoice = null;
    this.actionCostIdr = 0;
    this.decisionApplied = false;
    this.highlights = [];
    this.accountability = [];
    this.changedTableIds = [];
    this.comparison = null;
    this.standardWorld = createInitializedWorld(scenario, false);
    this.responseWorld = createInitializedWorld(scenario, false);
    return this.getSnapshot();
  }

  /** Apply selected incidents ONCE at t = 0 and pause at the manager decision point. */
  injectChaos(scenario: ChaosScenario = this.scenario): DecisionResult {
    if (scenario.activeIncidents.length === 0) {
      return { ok: false, error: "Select at least one incident before injecting chaos." };
    }

    this.scenario = scenario;
    this.phase = "decision";
    this.elapsedSec = 0;
    this.decisionKind = null;
    this.decisionChoice = null;
    this.actionCostIdr = 0;
    this.decisionApplied = false;
    this.highlights = [];
    this.accountability = [];
    this.comparison = null;

    this.standardWorld = createInitializedWorld(scenario, false);
    this.responseWorld = createInitializedWorld(scenario, false);

    applyIncidentsAtZero(this.standardWorld, scenario);
    const revenueChanged = applyIncidentsAtZero(this.responseWorld, scenario);

    const changedSet = new Set<string>(revenueChanged);
    // Highlight tables immediately under pressure too
    if (scenario.selection.sudden_rush || scenario.selection.staff_shortage) {
      changedSet.add("T5");
      changedSet.add("T1");
    }
    if (scenario.selection.kitchen_overload) {
      changedSet.add("T1");
      changedSet.add("T7");
    }
    this.changedTableIds = Array.from(changedSet);

    const token = `chaos_dec_${scenario.seed}_${++this.tokenSeq}`;
    this.plan = buildRecoveryPlan(scenario, this.responseWorld, token);

    const scenarioName = formatScenarioName(scenario.selection);
    const preview = formatIncidentPreview(scenario.selection);

    this.pushAccountability(
      "incident",
      `${scenarioName} injected`,
      `${preview}. Seed #${scenario.seed}, extra payroll cap ${formatIdr(scenario.budgetLimitIdr)}.`,
    );
    this.pushAccountability("evidence", "Observed floor evidence", this.plan.evidence.join(" · "));
    this.pushAccountability(
      "proposal",
      `Copilot proposed: ${this.plan.headline}`,
      `Engine: ${this.plan.engineLabel}. Extra cost: ${formatIdr(this.plan.recommendedCostIdr)}. Trade-off: ${this.plan.tradeoff}`,
    );

    this.pushHighlight("both", "alert", `${scenarioName}: ${preview}`);

    return { ok: true };
  }

  /** Restore the exact same incident, seed, and decision point with a fresh decision token. */
  retrySameCrisis(): DecisionResult {
    return this.injectChaos(this.scenario);
  }

  /** Approve the recommended plan (or a modified selection) with strict token, budget, and eligibility checks. */
  submitDecision(
    token: string,
    kind: "approved" | "modified" | "rejected",
    customChoice?: ManagerDecisionChoice,
  ): DecisionResult {
    if (this.phase !== "decision" || !this.plan) {
      return { ok: false, error: "No pending decision to execute." };
    }
    if (this.decisionApplied || token !== this.plan.decisionToken) {
      return { ok: false, error: "Stale or already-executed decision token." };
    }

    let choice: ManagerDecisionChoice;
    if (kind === "rejected") {
      choice = { assistedDispatch: false, useReliefRunner: false, priorityTableId: null };
    } else if (kind === "approved") {
      choice = getDefaultChoiceFromPlan(this.plan);
    } else {
      if (!customChoice) {
        return { ok: false, error: "Modified choice is required." };
      }
      choice = {
        assistedDispatch: Boolean(customChoice.assistedDispatch),
        useReliefRunner: Boolean(customChoice.useReliefRunner),
        priorityTableId: customChoice.priorityTableId ?? null,
      };
    }

    // Strict budget enforcement inside controller even if UI is bypassed
    const costIdr = computeChoiceCostIdr(choice);
    if (costIdr > this.scenario.budgetLimitIdr) {
      return {
        ok: false,
        error: `Selected actions cost ${formatIdr(costIdr)}, exceeding the ${formatIdr(this.scenario.budgetLimitIdr)} extra payroll limit.`,
      };
    }

    // Strict kitchen priority eligibility validation
    if (choice.priorityTableId !== null) {
      const tb = this.responseWorld.tables.find((t) => t.id === choice.priorityTableId);
      if (!tb || tb.phase !== "seated") {
        return {
          ok: false,
          error: `Table ${choice.priorityTableId} is not an eligible waiting party for kitchen priority.`,
        };
      }
    }

    // Lock decision before constructing fresh independent worlds so double clicks can never re-enter
    this.decisionApplied = true;
    this.decisionKind = kind;
    this.decisionChoice = choice;
    this.actionCostIdr = costIdr;

    // Rebuild fresh independent worlds from the immutable scenario at t = 0 with identical seed & incidents
    this.standardWorld = createInitializedWorld(this.scenario, false, (ev) =>
      this.handleWorldEvent("standard", ev),
    );
    this.responseWorld = createInitializedWorld(
      this.scenario,
      kind === "rejected" ? false : choice.assistedDispatch,
      (ev) => this.handleWorldEvent("response", ev),
    );

    applyIncidentsAtZero(this.standardWorld, this.scenario);
    applyIncidentsAtZero(this.responseWorld, this.scenario);

    // Apply ONLY approved actions to responseWorld
    const appliedNotes: string[] = [];
    if (kind === "rejected") {
      appliedNotes.push("Standard manual service selected (no assisted dispatch, no runner, Rp0 cost).");
    } else {
      if (choice.assistedDispatch) {
        appliedNotes.push("Assisted dispatch enabled (30s alerts, urgency-first ranking).");
      } else {
        appliedNotes.push("Manual dispatch retained (no AI alerts).");
      }
      if (choice.useReliefRunner) {
        this.responseWorld.setTempReliefWaiters(1);
        appliedNotes.push(
          `1 relief runner dispatched until 19:30 (${formatIdr(CHAOS_CONSTANTS.runnerCostIdr)} charged once).`,
        );
        this.pushHighlight(
          "response",
          "good",
          `Relief runner joined the floor (${this.responseWorld.getWaiterBreakdown().active} active waiters until 19:30)`,
        );
      }
      if (choice.priorityTableId) {
        const applied = this.responseWorld.applyOrderPriorityOnce(choice.priorityTableId, "high");
        const tableName =
          this.responseWorld.tables.find((t) => t.id === choice.priorityTableId)?.name ??
          choice.priorityTableId;
        if (applied) {
          appliedNotes.push(
            `High-priority kitchen ticket set once for ${tableName}${this.responseWorld.isKitchenHeld() ? " (queues first once cooking resumes at 19:15)" : ""}.`,
          );
          this.pushHighlight("response", "info", `${tableName} marked high-priority in kitchen`);
        }
      }
    }

    const decisionTitle =
      kind === "approved"
        ? "Manager approved recommended plan"
        : kind === "modified"
          ? "Manager approved modified plan"
          : "Manager rejected plan";

    this.pushAccountability(
      "decision",
      decisionTitle,
      `Committed extra cost: ${formatIdr(costIdr)} (limit ${formatIdr(this.scenario.budgetLimitIdr)}).`,
    );
    this.pushAccountability("action", "Actions applied at 19:00", appliedNotes.join(" "));

    this.standardWorld.setRunning(true);
    this.responseWorld.setRunning(true);
    this.phase = "running";
    return { ok: true };
  }

  /** Advance BOTH worlds in exact lockstep integer restaurant seconds. */
  advanceSeconds(seconds: number): ChaosUiSnapshot {
    if (this.phase !== "running") return this.getSnapshot();
    const steps = Math.max(0, Math.floor(seconds));
    for (let i = 0; i < steps && this.phase === "running"; i++) {
      this.stepOneSecond();
    }
    return this.getSnapshot();
  }

  private stepOneSecond() {
    if (this.elapsedSec >= this.scenario.durationSec) {
      this.finalizeRun();
      return;
    }

    // Advance both worlds by exactly 1000ms (1 integer restaurant second)
    this.standardWorld.step(1000);
    this.responseWorld.step(1000);
    this.elapsedSec += 1;

    // Exact scheduled incident/action boundaries
    if (
      this.scenario.selection.kitchen_overload &&
      this.elapsedSec === CHAOS_CONSTANTS.kitchenHoldEndSec
    ) {
      const backlog = this.responseWorld.getKitchenQueue().length;
      this.standardWorld.setKitchenHold(false);
      this.responseWorld.setKitchenHold(false);
      this.pushHighlight(
        "both",
        "info",
        `19:15 · Kitchen resumed cooking (${backlog} ${backlog === 1 ? "ticket" : "tickets"} in backlog)`,
      );
      this.pushAccountability(
        "schedule",
        "Kitchen hold lifted at 19:15",
        `Cooks resumed preparing queued tickets on both runs (${backlog} queued in response world).`,
      );
    }

    if (this.elapsedSec === CHAOS_CONSTANTS.staffShortageEndSec) {
      if (this.scenario.selection.staff_shortage) {
        this.standardWorld.setBaseWaiterReduction(0);
        this.responseWorld.setBaseWaiterReduction(0);
        this.pushHighlight("both", "info", "19:30 · Base staffing restored (3 waiters)");
        this.pushAccountability(
          "schedule",
          "Staff shortage ended at 19:30",
          "Both unavailable base waiters returned on both runs.",
        );
      }
      if (this.decisionChoice?.useReliefRunner) {
        this.responseWorld.setTempReliefWaiters(0);
        this.pushHighlight("response", "info", "19:30 · Temporary relief runner shift ended");
        this.pushAccountability(
          "schedule",
          "Relief runner expired at 19:30",
          "Temporary 30-minute runner removed automatically; Rp14.000 charged once.",
        );
      }
    }

    if (this.elapsedSec >= this.scenario.durationSec) {
      this.finalizeRun();
    }
  }

  private finalizeRun() {
    this.standardWorld.setRunning(false);
    this.responseWorld.setRunning(false);
    this.phase = "completed";

    const stdMetrics = buildRunMetrics(
      this.standardWorld.stats,
      this.standardWorld.getDeliveryMetrics(),
      0,
    );
    const respMetrics = buildRunMetrics(
      this.responseWorld.stats,
      this.responseWorld.getDeliveryMetrics(),
      this.actionCostIdr,
    );

    const priorityName = this.decisionChoice?.priorityTableId
      ? this.responseWorld.tables.find((t) => t.id === this.decisionChoice?.priorityTableId)?.name ??
        this.decisionChoice.priorityTableId
      : null;

    this.comparison = compareChaosRuns(stdMetrics, respMetrics, {
      rejectedPlan: this.decisionKind === "rejected",
      usedRunner: Boolean(this.decisionChoice?.useReliefRunner),
      priorityTableName: priorityName,
      kitchenHoldActive: this.scenario.selection.kitchen_overload,
    });

    this.pushAccountability(
      "outcome",
      `20:00 Final outcome: ${this.comparison.headline}`,
      `${this.comparison.explanation}${this.comparison.downside ? ` Note: ${this.comparison.downside}` : ""}`,
    );
  }

  /** Execute every remaining model second deterministically to reach 20:00 immediately. */
  skipToResults(): ChaosUiSnapshot {
    if (this.phase === "paused") {
      this.phase = "running";
      this.standardWorld.setRunning(true);
      this.responseWorld.setRunning(true);
    }
    if (this.phase !== "running") return this.getSnapshot();
    const remaining = Math.max(0, this.scenario.durationSec - this.elapsedSec);
    return this.advanceSeconds(remaining);
  }

  pause(): ChaosUiSnapshot {
    if (this.phase === "running") {
      this.phase = "paused";
      this.standardWorld.setRunning(false);
      this.responseWorld.setRunning(false);
    }
    return this.getSnapshot();
  }

  resume(): ChaosUiSnapshot {
    if (this.phase === "paused") {
      this.phase = "running";
      this.standardWorld.setRunning(true);
      this.responseWorld.setRunning(true);
    }
    return this.getSnapshot();
  }

  private handleWorldEvent(side: ViewSide, ev: SimWorldEvent) {
    const tableName =
      "tableId" in ev
        ? this.responseWorld.tables.find((t) => t.id === ev.tableId)?.name ?? ev.tableId
        : "";
    if (ev.kind === "SERVED") {
      const waitMins = (ev.waitMs / MINUTE).toFixed(1);
      this.pushHighlight(
        side,
        ev.slaMet ? "good" : "warn",
        `${tableName} served in ${waitMins}m${ev.slaMet ? " (on target)" : " (over 12m target)"}`,
        ev.tableId,
      );
    } else if (ev.kind === "CLEANED") {
      this.pushHighlight(side, "info", `${tableName} cleared and reopened`, ev.tableId);
    } else if (ev.kind === "LEFT" && ev.wasLongStay) {
      this.pushHighlight(
        side,
        "info",
        `${tableName} long-stay party departed (${formatIdr(ev.revenueIdr)} check)`,
        ev.tableId,
      );
    } else if (ev.kind === "TABLE_WALKAWAY") {
      this.pushHighlight(
        side,
        "alert",
        `${tableName} party of ${ev.guests} left after waiting (${formatIdr(ev.lostIdr)} lost)`,
        ev.tableId,
      );
    } else if (ev.kind === "QUEUE_WALKAWAY") {
      this.pushHighlight(
        side,
        "alert",
        `Door party of ${ev.guests} walked away (${formatIdr(ev.lostIdr)} lost)`,
      );
    }
  }

  private pushHighlight(
    side: ViewSide | "both",
    tone: HighlightEvent["tone"],
    text: string,
    tableId?: string,
  ) {
    this.highlights.unshift({
      id: `hl_${++this.eventSeq}`,
      simSec: this.elapsedSec,
      clock: formatSimClock(this.elapsedSec, this.scenario.startClockMinutes),
      side,
      tone,
      text,
      tableId,
    });
    if (this.highlights.length > 24) this.highlights.length = 24;
  }

  private pushAccountability(
    category: AccountabilityEntry["category"],
    title: string,
    detail: string,
  ) {
    this.accountability.push({
      id: `acc_${++this.eventSeq}`,
      simSec: this.elapsedSec,
      clock: formatSimClock(this.elapsedSec, this.scenario.startClockMinutes),
      category,
      title,
      detail,
    });
  }

  getSnapshot(): ChaosUiSnapshot {
    const usedRunner = Boolean(this.decisionChoice?.useReliefRunner);
    const priorityTableId = this.decisionChoice?.priorityTableId ?? null;

    return {
      phase: this.phase,
      scenario: this.scenario,
      elapsedSec: this.elapsedSec,
      durationSec: this.scenario.durationSec,
      clockLabel: formatSimClock(this.elapsedSec, this.scenario.startClockMinutes),
      progress: Math.min(1, this.elapsedSec / Math.max(1, this.scenario.durationSec)),
      plan: this.plan,
      decisionKind: this.decisionKind,
      decisionChoice: this.decisionChoice,
      standard: buildWorldSnapshot(
        this.standardWorld,
        "standard",
        this.scenario,
        0,
        null,
        false,
      ),
      response: buildWorldSnapshot(
        this.responseWorld,
        "response",
        this.scenario,
        this.actionCostIdr,
        priorityTableId,
        usedRunner,
      ),
      highlights: [...this.highlights],
      accountability: [...this.accountability],
      comparison: this.comparison,
      changedTableIds: [...this.changedTableIds],
      kitchenHoldRemainingSec:
        this.scenario.selection.kitchen_overload &&
        this.phase !== "ready" &&
        this.elapsedSec < CHAOS_CONSTANTS.kitchenHoldEndSec
          ? CHAOS_CONSTANTS.kitchenHoldEndSec - this.elapsedSec
          : 0,
      staffShortageRemainingSec:
        this.scenario.selection.staff_shortage &&
        this.phase !== "ready" &&
        this.elapsedSec < CHAOS_CONSTANTS.staffShortageEndSec
          ? CHAOS_CONSTANTS.staffShortageEndSec - this.elapsedSec
          : 0,
      reliefRunnerRemainingSec:
        usedRunner &&
        (this.phase === "running" || this.phase === "paused") &&
        this.elapsedSec < CHAOS_CONSTANTS.staffShortageEndSec
          ? CHAOS_CONSTANTS.staffShortageEndSec - this.elapsedSec
          : 0,
    };
  }
}
