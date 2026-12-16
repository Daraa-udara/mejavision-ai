// Clean View: the camera overlay for people who are not debugging the model
// (judges, managers). Table zones are coloured by status, each has one
// single-line label, and seated guests get small corner brackets with no text.
// Debug CV draws everything (cvEngine overlay, scores, chairs, latency).
// These helpers are pure so they can be tested without a canvas.

import type { OverlayDet } from "../../lib/cv/cvEngine";
import { STATUS_META } from "../../lib/status";
import { guestsNow } from "../../lib/tableSnapshot";
import type { LiveTableInfo, TableStatus, TableState } from "../../lib/types";

export type ViewMode = "clean" | "debug";
export const VIEW_KEY = "mejavision-view-mode";

/**
 * Zone colours in Clean View. Dining keeps the app's dining colour (the same
 * as the Live Floor Telemetry panel). Dirty is drawn red instead of orange so
 * it can't be mistaken for Waiting on video.
 */
export const CLEAN_HEX: Record<TableStatus, string> = {
  AVAILABLE: STATUS_META.AVAILABLE.hex,
  WAITING: STATUS_META.WAITING.hex,
  DINING: STATUS_META.DINING.hex,
  DIRTY: "#EF4444",
  URGENT: STATUS_META.URGENT.hex,
};

/** Clean View draws only a seated guest at a table. Chairs, bags, phones, passers-by and anything off a table are not drawn. */
export const isCleanGuest = (d: OverlayDet) => d.group === "person" && !!d.seated && !!d.tableId;

const mmss = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
};
const timerSeconds = (l: LiveTableInfo) => (l.phase === "NEEDS_CLEANING" ? l.cleaningSeconds : l.dwellSeconds);

/** "Meja 1 · Dining · 3 Guests · 00:40", or "Meja 3 · Available". A phone drops the guest count. */
export function cleanLabel(t: Pick<TableState, "name" | "status" | "live" | "guests" | "seats">, narrow = false): string {
  const parts = [t.name, STATUS_META[t.status].label];
  const l = t.live;
  if (l && t.status !== "AVAILABLE" && l.phase !== "EMPTY") {
    const g = guestsNow(t);
    if (!narrow && l.phase !== "NEEDS_CLEANING" && g > 0) parts.push(`${g} ${g === 1 ? "Guest" : "Guests"}`);
    parts.push(mmss(timerSeconds(l)));
  }
  return parts.join(" · ");
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Where a table's label goes: just above the top-left corner of the zone's
 * bounding box, kept inside the picture. If that spot is taken by another
 * label it moves up, then down, a row at a time.
 */
export function placeLabel(zone: Rect, w: number, h: number, bounds: Rect, taken: Rect[], gap = 3): Rect {
  const clampX = (x: number) => Math.min(Math.max(bounds.x + 2, x), bounds.x + bounds.w - w - 2);
  const clampY = (y: number) => Math.min(Math.max(bounds.y + 2, y), bounds.y + bounds.h - h - 2);
  const x = clampX(zone.x);
  const base = zone.y - h - gap >= bounds.y + 2 ? zone.y - h - gap : zone.y + gap;
  const step = h + 2;
  for (const dy of [0, -step, step, -2 * step, 2 * step, -3 * step, 3 * step]) {
    const r = { x, y: clampY(base + dy), w, h };
    if (!taken.some((o) => overlaps(o, r))) return r;
  }
  return { x, y: clampY(base), w, h };
}
