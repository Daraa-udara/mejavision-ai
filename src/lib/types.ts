// Shared domain types for MejaVision AI.

export type TableStatus = "AVAILABLE" | "WAITING" | "URGENT" | "DINING" | "DIRTY";
export type Zone = "A" | "B";
export type SourceMode = "demo" | "upload" | "webcam" | "sim";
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

export interface Settings {
  slaSeconds: number;
  avgCheckIdr: number;
  tableCount: number;
  demoSpeed: 1 | 3 | 10;
  dwellSeconds: number;
  graceSeconds: number;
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
  | "floor_policy";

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
}

/** A normalised detection box (0..1 frame coords). */
export interface Detection {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  source: "coco" | "zoom" | "sim";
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
