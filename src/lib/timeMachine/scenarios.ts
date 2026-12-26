// Reproducible reference shifts for MejaVision Time Machine (Section 6 inputs).
// Never hardcodes expected outcomes — every trace, timestamp, and Rupiah total
// is computed at runtime from these inputs by engine.ts.

import {
  TIME_MACHINE_MODEL_VERSION,
  TM_CONSTANTS,
  type OpeningDinerSpec,
  type ScriptedArrivalSpec,
  type ShiftScenario,
  type ShiftScenarioId,
} from "./types";

const SHARED_OPENING_DINERS: readonly OpeningDinerSpec[] = [
  { partyId: "O01", tableId: "T2", guests: 2, leavesAtSec: 26 * 60 }, // 19:26:00
  { partyId: "O02", tableId: "T4", guests: 2, leavesAtSec: 26 * 60 + 15 }, // 19:26:15
  { partyId: "O03", tableId: "T5", guests: 4, leavesAtSec: 27 * 60 }, // 19:27:00
  { partyId: "O04", tableId: "T7", guests: 3, leavesAtSec: 50 * 60 }, // 19:50:00
  { partyId: "O05", tableId: "T8", guests: 2, leavesAtSec: 52 * 60 }, // 19:52:00
];

const FRIDAY_ARRIVALS: readonly ScriptedArrivalSpec[] = [
  { partyId: "P01", guests: 4, arrivesAtSec: 0 }, // 19:00:00
  { partyId: "P02", guests: 5, arrivesAtSec: 2 * 60 }, // 19:02:00
  { partyId: "P03", guests: 5, arrivesAtSec: 4 * 60 }, // 19:04:00
  { partyId: "P04", guests: 4, arrivesAtSec: 12 * 60 }, // 19:12:00
  { partyId: "P05", guests: 2, arrivesAtSec: 12 * 60 + 15 }, // 19:12:15
  { partyId: "P06", guests: 2, arrivesAtSec: 12 * 60 + 30 }, // 19:12:30
];

const SATURDAY_ARRIVALS: readonly ScriptedArrivalSpec[] = [
  { partyId: "P01", guests: 4, arrivesAtSec: 0 }, // 19:00:00
  { partyId: "P02", guests: 5, arrivesAtSec: 2 * 60 }, // 19:02:00
  { partyId: "P03", guests: 5, arrivesAtSec: 4 * 60 }, // 19:04:00
  { partyId: "P04", guests: 4, arrivesAtSec: 12 * 60 }, // 19:12:00
  { partyId: "P05", guests: 2, arrivesAtSec: 12 * 60 + 15 }, // 19:12:15
  { partyId: "P06", guests: 2, arrivesAtSec: 16 * 60 }, // 19:16:00 (only difference!)
];

export const TIME_MACHINE_SCENARIOS: Readonly<Record<ShiftScenarioId, ShiftScenario>> = {
  "friday-missed-four-top": {
    id: "friday-missed-four-top",
    modelVersion: TIME_MACHINE_MODEL_VERSION,
    title: "Friday dinner · The missed four-top",
    subtitle: "Tight queue arrivals test dispatch trade-offs vs. extra staffing",
    description:
      "Three groups arrive within 30 seconds while only one waiter covers three freshly vacated tables.",
    startMinutes: TM_CONSTANTS.shiftStartMinutes,
    durationSec: TM_CONSTANTS.shiftDurationSec,
    baseWaiters: 1,
    cooks: 2,
    openingDiners: SHARED_OPENING_DINERS,
    arrivals: FRIDAY_ARRIVALS,
    defaultCutSec: 28 * 60, // 19:28:00
    defaultPriorityTableId: "T5",
    featuredTargetPartyId: "P04",
  },
  "saturday-more-time": {
    id: "saturday-more-time",
    modelVersion: TIME_MACHINE_MODEL_VERSION,
    title: "Saturday dinner · A little more time",
    subtitle: "P06 arrives 3m 30s later — tests when a free reorder beats paid staffing",
    description:
      "Identical floor and staff, except the final two-top arrives at 19:16:00 instead of 19:12:30.",
    startMinutes: TM_CONSTANTS.shiftStartMinutes,
    durationSec: TM_CONSTANTS.shiftDurationSec,
    baseWaiters: 1,
    cooks: 2,
    openingDiners: SHARED_OPENING_DINERS,
    arrivals: SATURDAY_ARRIVALS,
    defaultCutSec: 28 * 60, // 19:28:00
    defaultPriorityTableId: "T5",
    featuredTargetPartyId: "P04",
  },
};

export const SCENARIO_LIST: readonly ShiftScenario[] = [
  TIME_MACHINE_SCENARIOS["friday-missed-four-top"],
  TIME_MACHINE_SCENARIOS["saturday-more-time"],
];

export function formatShiftClock(sec: number, startMinutes = TM_CONSTANTS.shiftStartMinutes): string {
  const clamped = Math.max(0, Math.floor(sec));
  const totalSec = startMinutes * 60 + clamped;
  const h = Math.floor(totalSec / 3600) % 24;
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatShiftClockShort(
  sec: number,
  startMinutes = TM_CONSTANTS.shiftStartMinutes,
): string {
  const clamped = Math.max(0, Math.floor(sec));
  const totalSec = startMinutes * 60 + clamped;
  const h = Math.floor(totalSec / 3600) % 24;
  const m = Math.floor((totalSec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
