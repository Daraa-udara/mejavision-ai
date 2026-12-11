import type { Quad } from "./cv/geometry";
import type { CvPhase, CvTableState } from "./cv/cvStateMachine";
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
  /** Live camera: what is on and around the table (smoothed). */
  counts?: { utensils: number; food: number; chairs: number };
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
  /** When the current party sat down (null when nobody is seated). Optional: older saves lack it. */
  seatedAt?: number | null;
  /** How long the last party stayed, frozen when they left (shown while the table needs cleaning). */
  lastDwellMs?: number | null;
  /** Who drives this table: the live camera or the simulator. Camera readings only change "live" tables. */
  visionSource?: "live" | "simulation";
  /** Live camera summary for this table, refreshed every tick (3D view, KPI bar, table cards). */
  live?: LiveTableInfo;
  /** Camera tables: the table top's 4 corners (normalised); roi is its bounding box. */
  quad?: Quad;
  /** Camera tables: the live state machine (cv/cvStateMachine.ts). */
  cv?: CvTableState;
}

export interface LiveTableInfo {
  phase: CvPhase;
  occupantCount: number;
  /** The party's stay so far (frozen at departure). */
  dwellSeconds: number;
  /** NEEDS_CLEANING: its own timer from 00:00, against the reset SLA. */
  cleaningSeconds: number;
  /** The last party's stay, frozen when they left ("Stay 18:40"). */
  finalStaySeconds: number | null;
  seatedAt: number | null;
  hasFood: boolean;
  hasUtensils: boolean;
  utensilCount: number;
  personalCount: number;
  /** An unclassed dish (surface check) is on the table. */
  plated: boolean;
  /** Surface-change score of the table top (0..1), for tuning. */
  surfaceScore: number;
  /** Short note from the AI dish check, when enabled. */
  aiNote?: string;
  severity: "ok" | "warn" | "alert";
}

/** What the camera saw at one table (engine → floor engine). */
export interface CvObservation {
  seated: number;
  /** A guest who sat here was just seen walking away from the table (not hidden in place). */
  leaving?: boolean;
  /** Every seated guest was already here when the camera started, and has sat still a moment. */
  bootSettled?: boolean;
  /** AI Dish Verify accepted "food or drinks" for this seating (see aiVerifyLedger.ts). */
  aiDish?: boolean;
  /** The earliest seated guest arrived this long ago (seating is back-dated to it). */
  arrivedAgoMs: number | null;
  dish: boolean;
  utensils: number;
  utensilsAll: number;
  food: number;
  personal: number;
  plated: boolean;
  surfaceDirty: boolean;
  surfaceScore: number;
  labels: string[];
  aiNote?: string;
}

/** One completed table turn, measured by the camera. */
export interface TableTurnEvent {
  id: string;
  tableId: string;
  tableName: string;
  waitSec: number;
  diningSec: number;
  cleaningSec: number;
  peakGuests: number;
  served: boolean;
  slaBreached: boolean;
  /** Wall-clock time (ms since epoch). */
  completedAt: number;
  source: SourceMode;
}

/** A camera table past its red SLA, waiting for a person to act. */
export interface SlaAlert {
  id: string;
  /** Dedupe key: table + kind + session. */
  key: string;
  tableId: string;
  tableName: string;
  kind: "WAIT_SLA" | "CLEANING_SLA";
  /** Engine clock when the SLA was breached (for the live timer). */
  since: number;
  /** Wall clock (ms since epoch). */
  createdAt: number;
  status: "open" | "dispatched" | "cleared" | "dismissed" | "resolved";
  /** Small JPEG of the table (data URL), attached by the camera view. */
  thumb?: string;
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
  source: "coco" | "zoom" | "sim" | "rtdetr" | "stage1" | "stage2" | "surface";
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
