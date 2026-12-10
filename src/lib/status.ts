import type { DisplayStatus, Settings, TableState, TableStatus } from "./types";

export interface StatusStyle {
  label: string;
  text: string;
  textLight: string;
  bg: string;
  bgLight: string;
  border: string;
  hex: string;
  dot: string;
}

/**
 * Strict semantic color system:
 * - AVAILABLE: Emerald (#10B981)
 * - WAITING: Amber (#F59E0B)
 * - DINING: Cyan (#06B6D4)
 * - DIRTY: Slate-Orange (#D97706)
 * - LOW_YIELD / OVERTIME: Violet (#7C3AED)
 * - URGENT SLA ALERT: Crimson (#DC2626) — always paired with pulse ring + AlertTriangle icon
 */
export const STATUS_META: Record<TableStatus, StatusStyle> = {
  AVAILABLE: {
    label: "Available",
    text: "text-emerald-300",
    textLight: "text-emerald-700",
    bg: "bg-emerald-500/[0.08]",
    bgLight: "bg-emerald-50",
    border: "border-emerald-500/40",
    hex: "#10B981",
    dot: "bg-[#10B981]",
  },
  WAITING: {
    label: "Waiting",
    text: "text-amber-300",
    textLight: "text-amber-700",
    bg: "bg-amber-500/[0.09]",
    bgLight: "bg-amber-50",
    border: "border-amber-500/45",
    hex: "#F59E0B",
    dot: "bg-[#F59E0B]",
  },
  URGENT: {
    label: "Urgent SLA",
    text: "text-red-300",
    textLight: "text-red-700",
    bg: "bg-red-600/[0.15]",
    bgLight: "bg-red-50",
    border: "border-red-600/75",
    hex: "#DC2626",
    dot: "bg-[#DC2626]",
  },
  DINING: {
    label: "Dining",
    text: "text-cyan-300",
    textLight: "text-cyan-700",
    bg: "bg-cyan-500/[0.09]",
    bgLight: "bg-cyan-50",
    border: "border-cyan-500/40",
    hex: "#06B6D4",
    dot: "bg-[#06B6D4]",
  },
  DIRTY: {
    label: "Dirty",
    text: "text-amber-300",
    textLight: "text-amber-800",
    bg: "bg-amber-600/[0.12]",
    bgLight: "bg-amber-50",
    border: "border-amber-600/50",
    hex: "#D97706",
    dot: "bg-[#D97706]",
  },
};

export const LOW_YIELD_META: StatusStyle = {
  label: "Low-Yield / Overtime",
  text: "text-violet-300",
  textLight: "text-violet-700",
  bg: "bg-violet-600/[0.13]",
  bgLight: "bg-violet-50",
  border: "border-violet-500/55",
  hex: "#7C3AED",
  dot: "bg-[#7C3AED]",
};

export function getDisplayStatus(
  t: TableState,
  clockMs: number,
  settings: Settings,
  queueDepth: number,
): DisplayStatus {
  if (isTableLowYield(t, clockMs, settings, queueDepth)) return "LOW_YIELD";
  return t.status;
}

export function getStatusMeta(status: DisplayStatus): StatusStyle {
  return status === "LOW_YIELD" ? LOW_YIELD_META : STATUS_META[status];
}

/**
 * Minutes a party has been dining, on the same restaurant clock as every other
 * timer (real time on cameras, the sped-up clock in the simulator). There is
 * no separate time-scale any more: a dwell of 120 minutes means 120 minutes.
 */
export function tableDwellMinutes(t: TableState, clockMs: number, _settings?: Settings): number {
  void _settings;
  if (t.status !== "DINING") return 0;
  const elapsedMs = t.diningStart !== null ? Math.max(0, clockMs - t.diningStart) : 0;
  return Math.round(t.baseDwellMins + elapsedMs / 60_000);
}

/** Determines whether a table violates the minimum-spend-per-dwell-window policy during active rush/queue. */
export function isTableLowYield(
  t: TableState,
  clockMs: number,
  settings: Settings,
  queueDepth: number,
): boolean {
  if (t.status !== "DINING" || t.vipExempt) return false;
  const dwellMins = tableDwellMinutes(t, clockMs, settings);
  const spendShortfall = t.posBillIdr < settings.minSpendIdr;
  const overTime = dwellMins >= settings.maxDwellMins;
  // Trigger when over dwell limit + below min spend (especially impactful with an active queue, or >110% dwell).
  return overTime && spendShortfall && (queueDepth > 0 || dwellMins >= settings.maxDwellMins * 1.1);
}

/** Dynamic opportunity cost (IDR) for an overtime low-yield table blocking a queued party. */
export function tableOpportunityCostIdr(
  t: TableState,
  clockMs: number,
  settings: Settings,
  queueDepth: number,
): number {
  if (!isTableLowYield(t, clockMs, settings, queueDepth)) return 0;
  const dwellMins = tableDwellMinutes(t, clockMs, settings);
  const overtimeFactor = Math.max(1, dwellMins / Math.max(30, settings.maxDwellMins));
  const expectedNextCheck = Math.max(2, Math.min(t.seats, 3)) * settings.avgCheckIdr;
  const shortfall = Math.max(0, expectedNextCheck - t.posBillIdr);
  return Math.round(shortfall * Math.min(1.6, 0.85 + (overtimeFactor - 1) * 0.45));
}
