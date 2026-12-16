// One table, as every panel shows it. The video overlay, the "What the AI
// sees" cards and Live Floor Telemetry all read the guest count from here,
// so they can never disagree (they used to: telemetry showed the most guests
// seen during the visit, the video the guests seated now, and neither was
// held to the table's seats, e.g. "5/4" beside "2 Guests").

import { STATUS_META } from "./status";
import type { TableState, TableStatus } from "./types";

/** A guest count held to 0..seats (a zone with no seat count set is held to 0.. only). */
export function clampGuests(n: number, seats: number): number {
  const v = Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
  return Number.isFinite(seats) && seats > 0 ? Math.min(seats, v) : v;
}

/** Guests at the table now: a camera table's live count, else the table's own (simulator). */
export function guestsNow(t: Pick<TableState, "guests" | "seats" | "live">): number {
  return clampGuests(t.live ? t.live.occupantCount : t.guests, t.seats);
}

export interface TableSnapshot {
  id: string;
  name: string;
  status: TableStatus;
  statusLabel: string;
  guests: number;
  capacity: number;
}

export function tableSnapshot(t: TableState): TableSnapshot {
  return { id: t.id, name: t.name, status: t.status, statusLabel: STATUS_META[t.status].label, guests: guestsNow(t), capacity: t.seats };
}
