// Which raw detections the CV worker sends on (kept out of cvWorker.ts so it can be tested).
//
// Stage 1 is the whole frame, stage 2 the zoomed table crops. With D-FINE the
// crops only add the small things on a table (the full frame finds people).
// The COCO-SSD fallback misses most seated diners in the full frame: on the
// demo clip it finds nobody at Meja 1 or Meja 2, while the crops find them at
// 0.56-0.98. So on the fallback, people from the crops are kept too, and one
// person seen by two overlapping crops (whole in one, cut off in the next) is
// merged into one.

import { groupOf } from "../visionClasses";
import { nms } from "./geometry";
import type { RawDet, WorkerDet } from "./cvProtocol";

/** Lowest score sent to the main thread (the calibration sliders filter further). */
export const MIN_SCORE_STAGE1 = 0.2;
export const MIN_SCORE_STAGE2 = 0.12;
/** Fallback detector: a person from a table crop needs at least this (diners measured 0.39-0.98, noise under 0.15). */
export const FALLBACK_CROP_PERSON_FLOOR = 0.35;
/** A person box this much inside a higher-scoring one is the same person, cut off by a crop edge. */
const SAME_PERSON_INSIDE = 0.7;

const SMALL = new Set(["utensil", "food", "personal"]);

/** Why a candidate is not sent on (null: it is), the same rules for normal and debug passes. */
export function dropReason(d: WorkerDet, fallback: boolean): RawDet["verdict"] | null {
  const group = groupOf(d.label);
  if (!group) return "class not used";
  if (d.score < (d.stage === 1 ? MIN_SCORE_STAGE1 : MIN_SCORE_STAGE2)) return "below stage floor";
  if (d.stage === 2 && fallback && group === "person") return d.score < FALLBACK_CROP_PERSON_FLOOR ? "below stage floor" : null;
  if (d.stage === 2 && !SMALL.has(group)) return "stage 2 keeps small items only"; // stage 2 is for the small things on the table
  return null;
}

/** Share of `a`'s area that lies inside `b`. */
function inside(a: WorkerDet, b: WorkerDet): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return a.w * a.h > 0 ? (w * h) / (a.w * a.h) : 0;
}

/** The detections sent on: the rules above, then NMS (and, on the fallback, one box per person). */
export function filterDetections(cands: WorkerDet[], fallback: boolean): WorkerDet[] {
  const dets = nms(
    cands.filter((d) => dropReason(d, fallback) === null),
    0.5,
  );
  if (!fallback) return dets;
  // One box per person: the fuller box (a crop edge cuts the other one off,
  // and the seat check needs their hips) with the better score.
  const people: WorkerDet[] = [];
  for (const d of dets) {
    if (d.label !== "person") continue;
    const i = people.findIndex((k) => inside(d, k) > SAME_PERSON_INSIDE || inside(k, d) > SAME_PERSON_INSIDE);
    if (i < 0) people.push(d);
    else if (d.w * d.h > people[i].w * people[i].h) people[i] = { ...d, score: Math.max(d.score, people[i].score) };
  }
  return [...dets.filter((d) => d.label !== "person"), ...people];
}
