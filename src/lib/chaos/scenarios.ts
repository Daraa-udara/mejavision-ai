import { RUSH_PRESETS, type SimPhase } from "@/lib/simulation";
import { MINUTE } from "@/lib/timing";
import type { RushAssumptions, Settings } from "@/lib/types";

export type IncidentId =
  | "sudden_rush"
  | "staff_shortage"
  | "kitchen_overload"
  | "revenue_crisis";

export interface ChaosSelection {
  sudden_rush: boolean;
  staff_shortage: boolean;
  kitchen_overload: boolean;
  revenue_crisis: boolean;
}

export interface OpeningTableFixture {
  readonly id: string;
  readonly phase: SimPhase;
  readonly guests: number;
  readonly minutes: number;
}

export const CHAOS_CONSTANTS = {
  defaultSeed: 42,
  durationSec: 3600, // 19:00 -> 20:00 (1 simulated hour)
  startClockMinutes: 19 * 60, // 19:00
  defaultSpeed: 120, // 120x: 3600s in 30 real seconds
  tableCount: 8,
  slaMinutes: 12,
  slaMs: 12 * MINUTE,
  avgCheckIdr: 85_000,
  minSpendIdr: 50_000,
  maxDwellMins: 120,
  runnerHourlyIdr: 28_000,
  runnerDurationMins: 30,
  runnerCostIdr: 14_000,
  budgetOptions: [0, 15_000] as const,
  defaultBudgetIdr: 15_000,
  openingQueue: [2, 4] as readonly number[],
  suddenRushParties: [4, 2, 3, 5, 4, 2] as readonly number[], // 20 extra guests
  staffShortageUnavailable: 2,
  staffShortageEndSec: 30 * 60, // 19:30
  kitchenHoldEndSec: 15 * 60, // 19:15
  revenueCrisisTables: ["T3", "T6"] as readonly string[],
  revenueCrisisDwellMins: 125,
  revenueCrisisRemainingMins: 25, // departs at 19:25 (1500s)
  revenueCrisisCheckIdr: 28_000,
} as const;

export const CHAOS_DINNER_ASSUMPTIONS: Readonly<RushAssumptions> = Object.freeze({
  ...RUSH_PRESETS.dinner,
  waiters: 3,
  cooks: 2,
  doorPatienceMinutes: 20,
});

export const CHAOS_SETTINGS: Readonly<Settings> = Object.freeze({
  slaSeconds: CHAOS_CONSTANTS.slaMinutes * 60,
  avgCheckIdr: CHAOS_CONSTANTS.avgCheckIdr,
  tableCount: CHAOS_CONSTANTS.tableCount,
  demoSpeed: CHAOS_CONSTANTS.defaultSpeed,
  dwellSeconds: 1.5,
  graceSeconds: 5,
  minSpendIdr: CHAOS_CONSTANTS.minSpendIdr,
  maxDwellMins: CHAOS_CONSTANTS.maxDwellMins,
  cashflowTimeScale: 1,
  rush: { ...CHAOS_DINNER_ASSUMPTIONS },
});

/** Reproducible opening fixture in exact table order (T1..T8). */
export const OPENING_FLOOR_FIXTURE: readonly OpeningTableFixture[] = Object.freeze([
  { id: "T1", phase: "seated", guests: 3, minutes: 9 },
  { id: "T2", phase: "eating", guests: 2, minutes: 40 },
  { id: "T3", phase: "eating", guests: 5, minutes: 41 },
  { id: "T4", phase: "empty", guests: 0, minutes: 0 },
  { id: "T5", phase: "dirty", guests: 0, minutes: 7 },
  { id: "T6", phase: "eating", guests: 4, minutes: 37 },
  { id: "T7", phase: "seated", guests: 2, minutes: 4 },
  { id: "T8", phase: "eating", guests: 2, minutes: 18 },
]);

export interface IncidentMeta {
  id: IncidentId;
  label: string;
  shortEffect: string;
  detail: string;
}

export const INCIDENT_CATALOG: readonly IncidentMeta[] = Object.freeze([
  {
    id: "sudden_rush",
    label: "Sudden rush",
    shortEffect: "20 extra guests",
    detail: "Six new groups (4, 2, 3, 5, 4, 2 guests) join the door queue at 19:00.",
  },
  {
    id: "staff_shortage",
    label: "Staff shortage",
    shortEffect: "2 waiters unavailable",
    detail: "Only 1 of 3 base waiters is on the floor until 19:30, then full base staffing returns.",
  },
  {
    id: "kitchen_overload",
    label: "Kitchen overload",
    shortEffect: "15-min kitchen hold",
    detail: "Orders keep queuing, but cooks cannot start preparing tickets until 19:15.",
  },
  {
    id: "revenue_crisis",
    label: "Revenue crisis",
    shortEffect: "2 long-stay low-spend tables",
    detail: "Meja 3 and Meja 6 sit at 125m with Rp28.000 bills (< Rp50.000 min) for 25 more minutes.",
  },
]);

export const DEFAULT_SELECTION: Readonly<ChaosSelection> = Object.freeze({
  sudden_rush: true,
  staff_shortage: true,
  kitchen_overload: false,
  revenue_crisis: false,
});

export const EXTREME_SELECTION: Readonly<ChaosSelection> = Object.freeze({
  sudden_rush: true,
  staff_shortage: true,
  kitchen_overload: true,
  revenue_crisis: true,
});

export interface ChaosScenario {
  readonly seed: number;
  readonly selection: Readonly<ChaosSelection>;
  readonly activeIncidents: readonly IncidentId[];
  readonly budgetLimitIdr: number;
  readonly durationSec: number;
  readonly startClockMinutes: number;
  readonly slaMs: number;
  readonly avgCheckIdr: number;
  readonly assumptions: Readonly<RushAssumptions>;
  readonly openingFloor: readonly OpeningTableFixture[];
  readonly openingQueue: readonly number[];
}

export function getActiveIncidents(selection: ChaosSelection): IncidentId[] {
  const out: IncidentId[] = [];
  if (selection.sudden_rush) out.push("sudden_rush");
  if (selection.staff_shortage) out.push("staff_shortage");
  if (selection.kitchen_overload) out.push("kitchen_overload");
  if (selection.revenue_crisis) out.push("revenue_crisis");
  return out;
}

export function isFridayMeltdown(selection: ChaosSelection): boolean {
  return (
    selection.sudden_rush &&
    selection.staff_shortage &&
    !selection.kitchen_overload &&
    !selection.revenue_crisis
  );
}

export function isExtremeMode(selection: ChaosSelection): boolean {
  return (
    selection.sudden_rush &&
    selection.staff_shortage &&
    selection.kitchen_overload &&
    selection.revenue_crisis
  );
}

export function formatScenarioName(selection: ChaosSelection): string {
  if (isFridayMeltdown(selection)) return "Friday Night Meltdown";
  if (isExtremeMode(selection)) return "Extreme mode";
  const active = getActiveIncidents(selection);
  if (active.length === 0) return "No incident selected";
  if (active.length === 1) {
    return INCIDENT_CATALOG.find((c) => c.id === active[0])?.label ?? "Custom crisis";
  }
  return `Custom crisis (${active.length} incidents)`;
}

export function formatIncidentPreview(selection: ChaosSelection): string {
  const parts: string[] = [];
  for (const meta of INCIDENT_CATALOG) {
    if (selection[meta.id]) parts.push(meta.shortEffect);
  }
  return parts.length > 0 ? parts.join(" · ") : "Select at least one incident to inject";
}

export function buildChaosScenario(
  selection: ChaosSelection,
  budgetLimitIdr: number = CHAOS_CONSTANTS.defaultBudgetIdr,
  seed: number = CHAOS_CONSTANTS.defaultSeed,
): ChaosScenario {
  const cleanSelection: ChaosSelection = {
    sudden_rush: Boolean(selection.sudden_rush),
    staff_shortage: Boolean(selection.staff_shortage),
    kitchen_overload: Boolean(selection.kitchen_overload),
    revenue_crisis: Boolean(selection.revenue_crisis),
  };
  const safeBudget = Math.max(0, Math.round(budgetLimitIdr));
  const safeSeed = Number.isFinite(seed) ? Math.max(1, Math.round(seed)) : CHAOS_CONSTANTS.defaultSeed;

  return Object.freeze({
    seed: safeSeed,
    selection: Object.freeze(cleanSelection),
    activeIncidents: Object.freeze(getActiveIncidents(cleanSelection)),
    budgetLimitIdr: safeBudget,
    durationSec: CHAOS_CONSTANTS.durationSec,
    startClockMinutes: CHAOS_CONSTANTS.startClockMinutes,
    slaMs: CHAOS_CONSTANTS.slaMs,
    avgCheckIdr: CHAOS_CONSTANTS.avgCheckIdr,
    assumptions: CHAOS_DINNER_ASSUMPTIONS,
    openingFloor: OPENING_FLOOR_FIXTURE,
    openingQueue: CHAOS_CONSTANTS.openingQueue,
  });
}

/** Format simulated elapsed seconds (0..3600) as 24-hour restaurant clock "19:00" .. "20:00". */
export function formatSimClock(elapsedSec: number, startMinutes = CHAOS_CONSTANTS.startClockMinutes): string {
  const totalMins = startMinutes + Math.floor(Math.max(0, elapsedSec) / 60);
  const hh = Math.floor(totalMins / 60) % 24;
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
