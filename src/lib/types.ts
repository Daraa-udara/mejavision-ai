// Shared domain types for MejaVision AI.

export type TableStatus = "AVAILABLE" | "WAITING" | "URGENT" | "DINING" | "DIRTY";
export type DisplayStatus = TableStatus | "LOW_YIELD";
export type Zone = "A" | "B";
export type SourceMode = "demo" | "webcam" | "sim";
export type KitchenPriority = "normal" | "high" | "critical";
export type ManualEvent = "seat" | "serve" | "leave" | "clean";

/** Normalised rectangle, every value in 0..1 relative to the video frame. */
export interface ROI {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One frame's evidence for one table, produced by CV or the simulator. */
export interface TableObservation {
  personPresent: boolean;
  personCount: number;
  tablewarePresent: boolean;
  tablewareLabels: string[];
  plateScore: number;
}

export interface PosItem {
  id: string;
  name: string;
  qty: number;
  priceIdr: number;
}

export interface SoftUpsellState {
  offer: string;
  priceIdr: number;
  costIdr: number;
  sentAt: number;
}

export interface StaffDispatchTask {
  id: string;
  tableId: string;
  tableName: string;
  zone: Zone;
  kind: "UPSELL" | "POLICY_REMINDER" | "RECOVERY" | "RESET";
  title: string;
  detail: string;
  createdAt: number;
  completed: boolean;
}

export interface DispatchAnimation {
  id: string;
  tableId: string;
  label: string;
  kind: "upsell" | "clean" | "serve" | "policy";
  startedAt: number;
}

export interface TableState {
  id: string;
  name: string;
  zone: Zone;
  roi: ROI;
  seats: number;
  status: TableStatus;
  statusSince: number;
  /** Start of continuous person presence (dwell filter). */
  personSince: number | null;
  personLastSeen: number | null;
  tablewareSince: number | null;
  tablewareLastSeen: number | null;
  waitStart: number | null;
  diningStart: number | null;
  dirtySince: number | null;
  guests: number;
  kitchenPriority: KitchenPriority;
  voucher: { pct: number; maxIdr: number } | null;
  /** Manual/staff action wins over CV until this clock time. */
  overrideUntil: number | null;
  lastObs: TableObservation | null;
  /** POS & Cashflow Supervisor telemetry */
  posItems: PosItem[];
  posBillIdr: number;
  /**
   * The bill is a stand-in (guests × average check) because no till is
   * connected: Demo CCTV and Live Camera. Shown as "est." wherever it appears.
   */
  posEstimated?: boolean;
  /** Base seated/dining minutes accumulated (for realistic demo + scaled live ticking). */
  baseDwellMins: number;
  vipExempt: boolean;
  softUpsell: SoftUpsellState | null;
  courtesyReminderSent: boolean;
}

export type FloorEventKind =
  | "SEATED"
  | "SLA_ESCALATED"
  | "SERVED"
  | "LEFT"
  | "CLEANED"
  | "WALKAWAY";

export interface FloorEvent {
  id: string;
  t: number;
  wall: number;
  tableId: string;
  tableName: string;
  kind: FloorEventKind;
  waitMs?: number;
  dirtyMs?: number;
  slaMet?: boolean;
  revenueIdr?: number;
}

/** Shape of the guest arrival curve over the rush. */
export type RushPreset = "lunch" | "dinner" | "short";

/**
 * What the 2D rush simulator assumes about the restaurant. Both A/B worlds use
 * the same values; they differ only in how staff find out about work (AI alert
 * vs noticing it) and in which job they do first.
 */
export interface RushAssumptions {
  preset: RushPreset;
  /** Floor staff who take orders, run food and clear tables. */
  waiters: number;
  /** Orders the kitchen can cook at the same time. */
  cooks: number;
  /** Average kitchen time until an order's first item is ready, restaurant minutes. */
  cookMinutes: number;
  /** Average time before a waiter notices a table needs something, without AI (minutes). */
  manualNoticeMinutes: number;
  /** Time from the camera seeing it to the waiter's alert, with AI (seconds). */
  aiNoticeSeconds: number;
  /** How long a party waits at the door for a table before leaving (minutes). */
  doorPatienceMinutes: number;
}

export interface Settings {
  /** Service SLA in restaurant time: seated until the first food or drink (default 12 min). */
  slaSeconds: number;
  avgCheckIdr: number;
  tableCount: number;
  /** Simulator clock speed: 30, 60 or 120 restaurant seconds per real second. */
  demoSpeed: number;
  /** Camera filter, real seconds: a person must stay this long to count as seated. */
  dwellSeconds: number;
  /** Camera filter, real seconds: a person must be gone this long to count as left. */
  graceSeconds: number;
  /** AI Cashflow Supervisor: Minimum order policy during peak rush */
  minSpendIdr: number;
  /** Maximum dining dwell window in minutes before minimum-spend check triggers */
  maxDwellMins: number;
  /** @deprecated Dwell now runs on the restaurant clock; kept so older saves still load. */
  cashflowTimeScale: number;
  /** 2D rush simulator scenario. */
  rush: RushAssumptions;
}

export interface StaffMember {
  id: string;
  name: string;
  role: "runner" | "waiter" | "busser" | "expeditor";
  zone: Zone | "KITCHEN" | "FLOAT";
  onShift: boolean;
  hourlyIdr: number;
  shiftEndsInMins: number;
  extensionMins: number;
}

export type LedgerKind =
  | "voucher"
  | "reassignment"
  | "kitchen_priority"
  | "floor_policy"
  | "soft_upsell"
  | "courtesy_reminder";

export interface LedgerEntry {
  id: string;
  wall: number;
  kind: LedgerKind;
  label: string;
  costIdr: number;
  protectedIdr: number;
}

export interface AuditEntry {
  seq: number;
  wall: number;
  actor: "agent" | "manager" | "staff" | "system";
  action: string;
  detail: string;
  prevHash: string;
  hash: string;
}

export interface Kpis {
  revenueIdr: number;
  lostRevenueIdr: number;
  slaMet: number;
  slaTotal: number;
  walkaways: number;
  turns: number;
  waitMsTotal: number;
  dirtyIdleMsTotal: number;
  dirtyCleanCount: number;
}

export interface SimStats {
  served: number;
  walkaways: number;
  queueWalkaways: number;
  queueLostIdr: number;
  revenueIdr: number;
  lostRevenueIdr: number;
  slaMet: number;
  slaTotal: number;
  dirtyIdleMs: number;
  dirtyCount: number;
  turns: number;
  queueDepth: number;
  simMs: number;
  /** Orders in the kitchen (waiting or cooking). */
  kitchenOrders: number;
  /** Waiters busy right now, and on shift. */
  staffBusy: number;
  staffTotal: number;
  /** 0..1 through the rush (1 = the rush is over). */
  rushProgress: number;
}

/** Where a simulated table is in service, for the floor plan. */
export type SimStage =
  | "empty"
  | "needs_waiter"
  | "ordering"
  | "in_kitchen"
  | "food_ready"
  | "serving"
  | "eating"
  | "needs_clearing"
  | "clearing";

/** One point of the A/B over-time chart (both worlds share the clock). */
/** What the floor plan draws: who is doing what right now, in the world on screen. */
export interface SimScene {
  /** One entry per waiter on shift: the job in hand, or null when free. */
  waiters: ({ kind: "order" | "deliver" | "clear"; table: string } | null)[];
  /** One entry per cook: the table whose order is on the stove, or null. */
  cooks: (string | null)[];
  /** Party sizes waiting at the door, first in line first. */
  door: number[];
}

export interface SimSample {
  /** Simulation seconds. */
  t: number;
  aiLost: number;
  manualLost: number;
  aiQueue: number;
  manualQueue: number;
}

/** A normalised detection box (0..1 frame coords). */
export interface Detection {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  source: "coco" | "zoom" | "sim" | "rtdetr";
  tableId?: string;
}

export interface VisionStats {
  modelStatus: "idle" | "loading" | "ready" | "error";
  backend: string;
  inferenceMs: number;
  loopFps: number;
  lastZoomTable: string | null;
  lastZoomFactor: number;
  error: string | null;
}
