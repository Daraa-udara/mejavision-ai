// Pure, UI-independent types for MejaVision Time Machine.

export const TIME_MACHINE_MODEL_VERSION = 1 as const;

export const TM_CONSTANTS = {
  shiftStartMinutes: 19 * 60, // 19:00:00
  shiftDurationSec: 90 * 60, // 5400s -> 19:00:00 through 20:30:00 inclusive
  avgCheckPerGuestIdr: 85_000,
  slaSec: 12 * 60, // 720s
  doorEligibilitySec: 60,
  doorPatienceSec: 20 * 60, // 1200s (seatable at <= 1200, expires strictly > 1200)
  seatedWalkawaySec: 25 * 60, // 1500s
  noticeDelaySec: 60,
  orderDurationSec: 120,
  cookDurationSec: 300,
  deliverDurationSec: 60,
  dineDurationSec: 2100,
  clearDurationSec: 120,
  runnerDurationSec: 15 * 60, // 900s
  runnerHourlyIdr: 28_000,
  runnerCostIdr: 7_000, // 15-min block at Rp28.000/hr
  budgetOptions: [0, 7_000] as const,
  defaultBudgetIdr: 7_000,
  checkpointIntervalSec: 30,
  featuredScanStartSec: 28 * 60, // 19:28:00
  featuredScanEndSec: 32 * 60, // 19:32:00
} as const;

export type ShiftScenarioId = "friday-missed-four-top" | "saturday-more-time";

export interface OpeningDinerSpec {
  readonly partyId: string;
  readonly tableId: string;
  readonly guests: number;
  readonly leavesAtSec: number;
}

export interface ScriptedArrivalSpec {
  readonly partyId: string;
  readonly guests: number;
  readonly arrivesAtSec: number;
}

export interface ShiftScenario {
  readonly id: ShiftScenarioId;
  readonly modelVersion: typeof TIME_MACHINE_MODEL_VERSION;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly startMinutes: number;
  readonly durationSec: number;
  readonly baseWaiters: number;
  readonly cooks: number;
  readonly openingDiners: readonly OpeningDinerSpec[];
  readonly arrivals: readonly ScriptedArrivalSpec[];
  readonly defaultCutSec: number;
  readonly defaultPriorityTableId: string;
  readonly featuredTargetPartyId: string;
}

export type InterventionKind = "none" | "clear_next" | "relief_runner";

export interface Intervention {
  readonly kind: InterventionKind;
  readonly tableId?: string;
}

export type PartyLifecycle =
  | "not_arrived"
  | "waiting_door"
  | "seated_waiting"
  | "dining"
  | "departed"
  | "walked_door"
  | "walked_seated";

export interface PartySnapshot {
  partyId: string;
  guests: number;
  isOpening: boolean;
  arrivedAtSec: number;
  status: PartyLifecycle;
  tableId: string | null;
  seatedAtSec: number | null;
  firstServedAtSec: number | null;
  departedAtSec: number | null;
  walkedAtSec: number | null;
  slaMet: boolean | null;
  revenueIdr: number;
  lostIdr: number;
}

export type TablePhase = "empty" | "seated" | "eating" | "dirty";

export type WaiterTaskKind = "order" | "deliver" | "clear";

export interface PendingWaiterTask {
  taskId: string;
  kind: WaiterTaskKind;
  tableId: string;
  partyId: string;
  createdAtSec: number;
  noticeAtSec: number;
  insertOrder: number;
  priorityHead: boolean;
}

export interface ActiveWaiterSlot {
  workerId: string;
  isTemp: boolean;
  availableAtSec: number;
  expiresAtSec: number | null;
  task: {
    taskId: string;
    kind: WaiterTaskKind;
    tableId: string;
    partyId: string;
    startedAtSec: number;
    endsAtSec: number;
  } | null;
}

export interface ActiveCookSlot {
  cookId: string;
  ticket: {
    ticketId: string;
    tableId: string;
    partyId: string;
    startedAtSec: number;
    endsAtSec: number;
  } | null;
}

export interface KitchenTicket {
  ticketId: string;
  tableId: string;
  partyId: string;
  createdAtSec: number;
}

export interface TableRuntimeSnapshot {
  id: string;
  name: string;
  zone: "A" | "B";
  seats: number;
  roi: { x: number; y: number; w: number; h: number };
  phase: TablePhase;
  partyId: string | null;
  guests: number;
  seatedAtSec: number | null;
  foodReadyAtSec: number | null;
  servedAtSec: number | null;
  leavesAtSec: number | null;
  dirtyAtSec: number | null;
  cleanReadyAtSec: number | null;
  orderTaken: boolean;
  foodDelivered: boolean;
}

export interface QueueEntrySnapshot {
  partyId: string;
  guests: number;
  arrivedAtSec: number;
}

export interface TickMetrics {
  lostSalesIdr: number;
  partiesLost: number;
  guestsLost: number;
  completedRevenueIdr: number;
  addedPayrollIdr: number;
  firstDeliveries: number;
  slaMet: number;
  remainingQueueParties: number;
  remainingQueueGuests: number;
}

export interface SimWorldCheckpoint {
  sec: number;
  tables: TableRuntimeSnapshot[];
  queue: QueueEntrySnapshot[];
  parties: Record<string, PartySnapshot>;
  waiters: ActiveWaiterSlot[];
  cooks: ActiveCookSlot[];
  pendingTasks: PendingWaiterTask[];
  kitchenQueue: KitchenTicket[];
  metrics: TickMetrics;
  nextTaskSeq: number;
  nextTicketSeq: number;
  nextEventSeq: number;
  interventionApplied: boolean;
}

export type ShiftEventKind =
  | "ARRIVAL"
  | "SEATED"
  | "TASK_NOTICED"
  | "TASK_STARTED"
  | "TASK_COMPLETED"
  | "TICKET_QUEUED"
  | "COOK_STARTED"
  | "COOK_FINISHED"
  | "FIRST_DELIVERY"
  | "DEPARTURE"
  | "DOOR_WALKAWAY"
  | "SEATED_WALKAWAY"
  | "TABLE_CLEANED"
  | "INTERVENTION_APPLIED"
  | "WORKER_ADDED"
  | "WORKER_REMOVED"
  | "COST_COMMITTED";

export interface ShiftEvent {
  seq: number;
  sec: number;
  kind: ShiftEventKind;
  partyId?: string;
  tableId?: string;
  workerId?: string;
  taskId?: string;
  amountIdr?: number;
  summary: string;
}

export interface ShiftTrace {
  readonly scenarioId: ShiftScenarioId;
  readonly modelVersion: typeof TIME_MACHINE_MODEL_VERSION;
  readonly durationSec: number;
  readonly cutSec: number | null;
  readonly intervention: Intervention;
  readonly events: readonly ShiftEvent[];
  readonly checkpoints: ReadonlyMap<number, SimWorldCheckpoint>;
  readonly finalCheckpoint: SimWorldCheckpoint;
  readonly finalMetrics: ShiftMetrics;
  readonly parties: Readonly<Record<string, PartySnapshot>>;
}

export interface ShiftMetrics {
  lostSalesIdr: number;
  partiesLost: number;
  guestsLost: number;
  completedRevenueIdr: number;
  addedPayrollIdr: number;
  firstDeliveries: number;
  slaMet: number;
  slaRate: number | null;
  remainingQueueParties: number;
  remainingQueueGuests: number;
}

export interface InterventionEligibility {
  eligible: boolean;
  reason: string | null;
  costIdr: number;
}

export interface PartyComparison {
  partyId: string;
  guests: number;
  arrivedAtSec: number;
  original: PartySnapshot;
  alternate: PartySnapshot;
  outcome: "helped" | "displaced" | "faster" | "slower" | "unchanged" | "incomplete";
  note: string;
}

export interface BranchComparison {
  cutSec: number;
  intervention: Intervention;
  original: ShiftMetrics;
  alternate: ShiftMetrics;
  avoidedLossIdr: number;
  estimatedNetBenefitIdr: number;
  slaDeltaPp: number | null;
  firstDifferenceSec: number | null;
  firstDifferenceEvent: ShiftEvent | null;
  partiesHelped: PartyComparison[];
  partiesDisplaced: PartyComparison[];
  incompleteParties: PartyComparison[];
  partyComparisons: PartyComparison[];
  headline: string;
  summary: string;
}

export interface RankedOption {
  intervention: Intervention;
  label: string;
  eligible: boolean;
  unavailableReason: string | null;
  costIdr: number;
  comparison: BranchComparison | null;
}

export interface CopilotRecommendation {
  engineLabel: "Copilot · Retrospective simulation";
  cutSec: number;
  budgetLimitIdr: number;
  winner: RankedOption;
  runnerUp: RankedOption | null;
  options: RankedOption[];
  explanation: string;
  tradeoff: string;
}

export type CandidateScanStatus =
  | "rescued"
  | "action_taken_no_rescue"
  | "too_late_to_change_dispatch"
  | "ineligible";

export interface LastChanceInterval {
  startSec: number;
  endSec: number;
}

export interface LastChanceCandidateSummary {
  sec: number;
  status: CandidateScanStatus;
  reason: string | null;
  estimatedNetBenefitIdr: number | null;
  displacedPartyIds: string[];
  targetSeatedAtSec: number | null;
}

export interface LastChanceResult {
  scenarioId: ShiftScenarioId;
  targetPartyId: string;
  intervention: Intervention;
  budgetLimitIdr: number;
  windowStartSec: number;
  windowEndSec: number;
  intervals: LastChanceInterval[];
  latestSuccessSec: number | null;
  extendsToWindowEnd: boolean;
  justInTimeSec: number | null;
  oneSecondTooLateSec: number | null;
  justInTimeComparison: BranchComparison | null;
  oneSecondTooLateComparison: BranchComparison | null;
  oneSecondTooLateStatus: CandidateScanStatus | null;
  oneSecondTooLateReason: string | null;
  summaries: LastChanceCandidateSummary[];
  summaryText: string;
}

export interface SavedComparisonRecipe {
  v: 1;
  id: string;
  name: string;
  savedAtMs: number;
  scenarioId: ShiftScenarioId;
  cutSec: number;
  intervention: Intervention;
  budgetLimitIdr: number;
}
