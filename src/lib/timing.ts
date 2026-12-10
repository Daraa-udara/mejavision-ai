// The MejaVision timer system: one source of truth for every time limit.
//
// There are two kinds of timer, and they must not be mixed:
//
// 1. Business timers, in RESTAURANT TIME (real minutes). They are what a
//    manager reads: how long a party has waited for its first food or drink,
//    how long it has been eating, how long a table has sat dirty. Their limits
//    are realistic restaurant numbers (a first item within 12 minutes, a meal
//    of 30-55 minutes, a reset within 5 minutes).
//      - Demo CCTV and the live camera run at real speed (1x). A 35-second
//        clip therefore never reaches a 12-minute limit, and that is correct:
//        nobody in it has waited 12 minutes.
//      - The 2D rush simulator and the 3D tour run a simulated restaurant
//        clock, sped up by a visible factor (30x, 60x, 120x: at 60x one real
//        second is one restaurant minute). While the rush is paused the clock
//        runs at real speed.
//
// 2. Camera filters, in REAL SECONDS (dwell 1.5 s, exit grace 5 s, tableware
//    hold...). They smooth detector noise: a guest hidden for 3 s behind a
//    waiter has not left. They never speed up, and the simulator, which sees
//    every table exactly, does not use them at all.

import type { TableState } from "./types";

export const MINUTE = 60_000;

/** Timer limits, in restaurant minutes. */
export const LIMITS = {
  /** Default service SLA: seated until the first food or drink is on the table. */
  slaMinutes: 12,
  /** A dirty table should be reset within this; longer is "reset overdue". */
  resetTargetMinutes: 5,
  /** Default minimum-spend window before a long, low-spend stay is flagged. */
  maxDwellMinutes: 120,
} as const;

/** How long a party eats once served, restaurant minutes (simulator and analytics). */
export const MEAL_MINUTES: [number, number] = [30, 55];
export const MEAL_AVG_MINUTES = (MEAL_MINUTES[0] + MEAL_MINUTES[1]) / 2;

/** Seated guests with nothing served give up after about twice the SLA. */
export function tableWalkawayMs(slaMs: number, voucher = false): number {
  return slaMs * (voucher ? 3.2 : 2) + MINUTE;
}

/** Simulator clock speeds (restaurant minutes per real second = speed / 60). */
export const SIM_SPEEDS = [30, 60, 120] as const;
export type SimSpeed = (typeof SIM_SPEEDS)[number];
export const DEFAULT_SIM_SPEED: SimSpeed = 60;

export function isSimSpeed(v: unknown): v is SimSpeed {
  return SIM_SPEEDS.includes(v as SimSpeed);
}

/** "60x: 1 s = 1 min" style explanation of a speed. */
export function speedHint(speed: number): string {
  const perSec = speed / 60;
  return perSec >= 1 ? `1 real second = ${perSec} restaurant minute${perSec === 1 ? "" : "s"}` : `1 real second = ${speed} restaurant seconds`;
}

/** A dirty table left longer than the reset target. */
export function isResetOverdue(t: TableState, clock: number): boolean {
  if (t.status !== "DIRTY") return false;
  const since = t.dirtySince ?? t.statusSince;
  return clock - since > LIMITS.resetTargetMinutes * MINUTE;
}

/** Minutes, for sentences: "8 min", "1 h 05 min". */
export function formatMinutes(ms: number): string {
  const m = Math.max(0, Math.round(ms / MINUTE));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
