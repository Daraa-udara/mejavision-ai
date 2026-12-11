// Timers across a page reload. The floor engine's clock restarts at zero
// with every page load; the saved tables carry times on the old clock. The
// wall-clock time between the save and now is real time the guests spent at
// their tables, so it is counted: a party seated 10:00 before a reload
// shows 10:05 five seconds after it. After a long gap (the tab was closed
// for over 10 minutes) nobody can say what happened: the tables start
// fresh, zones kept.

import { createTable } from "../stateMachine";
import type { TableState } from "../types";
import { createCvState, rebaseCv } from "./cvStateMachine";

export const RESTORE_MAX_GAP_MS = 10 * 60_000;

/** Every time on a table moved by `delta` ms. */
export function rebaseTimes(tables: TableState[], delta: number): TableState[] {
  const sh = (v: number | null | undefined) => (v == null ? (v ?? null) : v + delta);
  return tables.map((t) => ({
    ...t,
    statusSince: t.statusSince + delta,
    personSince: sh(t.personSince),
    personLastSeen: sh(t.personLastSeen),
    tablewareSince: sh(t.tablewareSince),
    tablewareLastSeen: sh(t.tablewareLastSeen),
    waitStart: sh(t.waitStart),
    diningStart: sh(t.diningStart),
    dirtySince: sh(t.dirtySince),
    overrideUntil: sh(t.overrideUntil),
    seatedAt: sh(t.seatedAt),
    cv: t.cv ? rebaseCv(t.cv, delta) : t.cv,
  }));
}

/**
 * Saved camera tables onto the new clock. `savedClock`/`savedWall`: engine
 * clock and wall time of the save; `nowClock`/`nowWall`: the same now.
 */
export function restoreTables(
  tables: TableState[],
  savedClock: number,
  savedWall: number,
  nowClock: number,
  nowWall: number,
): { tables: TableState[]; fresh: boolean } {
  const gap = Number.isFinite(savedWall) && savedWall > 0 ? Math.max(0, nowWall - savedWall) : 0;
  if (gap > RESTORE_MAX_GAP_MS) {
    return {
      fresh: true,
      tables: tables.map((t) => ({
        ...createTable(t.id, t.name, t.zone, t.roi, nowClock, t.seats),
        quad: t.quad,
        visionSource: t.visionSource,
        cv: createCvState(nowClock),
      })),
    };
  }
  return { fresh: false, tables: rebaseTimes(tables, nowClock - (savedClock + gap)) };
}
