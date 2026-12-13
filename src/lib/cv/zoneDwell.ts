// Anchor-point zone triggering with debounced entry/exit and dwell time, after
// supervision's PolygonZone (roboflow/supervision, detection/zones/polygon_zone.py):
//
// - A person is in a table's seating zone when anchor POINTS of their box are
//   inside it (triggering_anchors / require_all_anchors), not when their box
//   merely overlaps it: someone walking past right beside a table has their
//   upper body over its edge, but their hip and feet stay in the aisle.
// - Entry and exit are debounced (minimum_crossing_threshold): the zone a track
//   is confirmed in only changes after that many consecutive observations on
//   the other side, so an anchor flickering across the edge changes nothing.
// - A track missing from a frame (a detector dropout; the tracker holds its box)
//   is absent, not outside: up to max_absent_frames such frames keep its state
//   and dwell time instead of resetting them.
// - Dwell (time_in_zone) runs from the first observation of the run that
//   confirmed the entry, so a confirmed entry is dated when it really began.
//
// Pure TypeScript (no browser APIs), shared by the Demo CCTV and the live camera.

import type { ROI } from "../types";
import { inPoly, type Pt } from "./geometry";

/**
 * Points of a person's box (supervision's Position, plus SEAT):
 * - SEAT: the hip, 60% down the box, where a seated body meets the chair or table edge;
 * - BOTTOM_CENTER: the feet, or for a guest behind a table, where the table cuts the box off;
 * - CENTER: the middle of the box.
 */
export type Anchor = "SEAT" | "BOTTOM_CENTER" | "CENTER";

export interface ZoneRules {
  anchors: Anchor[];
  /** Every anchor inside (true), or any one of them (false). */
  requireAll: boolean;
  /** Consecutive observations on the other side before an entry or exit is confirmed. */
  minimumCrossing: number;
  /**
   * ...or at least two of them, this far apart (ms). supervision counts video
   * frames at a steady rate; here the rate runs from 4 to 30 frames a second,
   * and three frames at 4 fps is 0.75 s of a still guest waiting to count.
   */
  minimumCrossingMs?: number;
  /** Consecutive frames a track may be missing before its zone state is dropped. */
  maxAbsentFrames: number;
}

/**
 * Hip or feet inside the seating zone. "Any" because a guest behind a table
 * has their hip above it (their box ends where the table hides their legs),
 * while a guest in front of it has their hip at its near edge. Entry or exit
 * takes three frames, or two 0.25 s apart: 0.2-0.25 s from 4 to 10 fps, long
 * enough that one stray frame at a zone corner is never confirmed (walkers are
 * kept out by their motion, not by this), short enough for a guest who
 * reappears from behind someone standing in front of them.
 */
export const ZONE_RULES: ZoneRules = { anchors: ["SEAT", "BOTTOM_CENTER"], requireAll: false, minimumCrossing: 3, minimumCrossingMs: 250, maxAbsentFrames: 30 };

export function anchorPoint(box: ROI, a: Anchor): Pt {
  const x = box.x + box.w / 2;
  if (a === "BOTTOM_CENTER") return { x, y: box.y + box.h };
  if (a === "SEAT") return { x, y: box.y + box.h * 0.6 };
  return { x, y: box.y + box.h / 2 };
}

/** The box's anchors are inside the polygon (all of them, or any, per the rules). */
export function anchorsInside(box: ROI, poly: readonly Pt[], rules: Pick<ZoneRules, "anchors" | "requireAll"> = ZONE_RULES): boolean {
  const hit = (a: Anchor) => {
    const p = anchorPoint(box, a);
    return inPoly(p.x, p.y, poly);
  };
  return rules.requireAll ? rules.anchors.every(hit) : rules.anchors.some(hit);
}

/** One track's zone bookkeeping (supervision keeps the same per tracker id). */
export interface ZoneState {
  /** The zone the track is confirmed inside (null: confirmed outside every zone). */
  zone: string | null;
  /** The zone the current run of observations points to, and its length. */
  pending: string | null;
  run: number;
  /** First observation of that run (the confirmed entry is dated from it). */
  runSince: number | null;
  /** When the confirmed stay in `zone` began. */
  enteredAt: number | null;
  /** Consecutive frames the track has been missing. */
  absent: number;
}

export const freshZone = (): ZoneState => ({ zone: null, pending: null, run: 0, runSince: null, enteredAt: null, absent: 0 });

/**
 * One frame for one track. `observed`: the zone whose anchors it is inside
 * this frame (null: none), or undefined when the track was not seen (absent).
 * Returns the confirmed zone after this frame.
 */
export function stepZone(s: ZoneState, observed: string | null | undefined, now: number, rules: ZoneRules = ZONE_RULES): string | null {
  if (observed === undefined) {
    // Missing, not outside: keep everything until it has been gone too long.
    if (++s.absent >= rules.maxAbsentFrames) Object.assign(s, freshZone());
    return s.zone;
  }
  s.absent = 0;
  if (observed === s.zone) {
    // Back on the confirmed side: a run towards another zone was a flicker.
    s.pending = null;
    s.run = 0;
    s.runSince = null;
    return s.zone;
  }
  if (observed !== s.pending) {
    s.pending = observed;
    s.run = 0;
    s.runSince = now;
  }
  ++s.run;
  const longEnough = rules.minimumCrossingMs !== undefined && s.run >= 2 && now - (s.runSince ?? now) >= rules.minimumCrossingMs;
  if (s.run < rules.minimumCrossing && !longEnough) return s.zone;
  s.zone = observed;
  s.enteredAt = observed === null ? null : s.runSince;
  s.pending = null;
  s.run = 0;
  s.runSince = null;
  return s.zone;
}

/** Time in the confirmed zone (ms), or 0 when outside every zone. */
export function timeInZone(s: ZoneState, now: number): number {
  return s.zone !== null && s.enteredAt !== null ? Math.max(0, now - s.enteredAt) : 0;
}
