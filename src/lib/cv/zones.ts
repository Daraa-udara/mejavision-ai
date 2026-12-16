// Table zones for the live camera: 4-corner table tops (Meja 1–8), stored in
// normalised 0..1 coordinates per source, so they fit the same tables on a
// desktop, a split screen or a phone.

import type { ROI } from "../types";
import { clamp01, iou, isValidQuad, nms, quadFromRoi, type Pt, type Quad } from "./geometry";

export const MAX_ZONES = 8;
const key = (mode: string) => `mejavision-zones-v1:${mode}`;

/** Used only when there are no zones at all and no table was detected. */
export const DEFAULT_QUAD: Quad = [
  { x: 0.34, y: 0.42 },
  { x: 0.66, y: 0.42 },
  { x: 0.72, y: 0.74 },
  { x: 0.28, y: 0.74 },
];

export function loadZones(mode: string): Quad[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key(mode)) ?? "null") as unknown;
    if (!Array.isArray(raw)) return null;
    const quads = raw.filter((q): q is Quad => Array.isArray(q) && isValidQuad(q as Pt[]));
    return quads.length ? quads.slice(0, MAX_ZONES) : null;
  } catch {
    return null;
  }
}

export function saveZones(mode: string, quads: Quad[]) {
  try {
    localStorage.setItem(key(mode), JSON.stringify(quads.map((q) => q.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })))));
  } catch {
    /* storage blocked */
  }
}

/**
 * A table the detector reported in fewer than this share of the recent
 * frames is not one: a passer-by, a chair or a shelf seen for a moment
 * (on the demo café clip the real tables are in 97-100% of frames, the box
 * that became a zone over the chairs in 32%).
 */
export const MIN_SEEN_SHARE = 0.5;

/**
 * The same table reported twice: its top, and a taller box from the same top
 * edge that adds its legs and the floor under it (D-FINE does both for most
 * tables seen from above). `top` is the shorter box.
 */
function sameTable(top: ROI, tall: ROI): boolean {
  const w = Math.max(top.w, tall.w);
  return (
    Math.abs(top.x - tall.x) <= 0.15 * w &&
    Math.abs(top.w - tall.w) <= 0.15 * w &&
    Math.abs(top.y - tall.y) <= Math.max(0.01, 0.5 * top.h) &&
    top.y + top.h <= tall.y + tall.h + 0.01
  );
}

/**
 * The far strip of a detected table's box left out of its zone. The box is
 * upright while a table top seen from above at an angle is slanted: the box's
 * top corners are the floor or the shop behind the table, where cups and
 * bottles on a shelf stood inside the zone (an empty table turned "Dirty").
 */
export const FAR_EDGE_INSET = 0.15;

/** A detected table's box → its zone (the box without its far strip). */
export function quadFromTableBox(b: ROI): Quad {
  const cut = b.h * FAR_EDGE_INSET;
  return quadFromRoi({ x: b.x, y: b.y + cut, w: b.w, h: b.h - cut });
}

/**
 * Detected dining tables → table-top quads (best first, at most 8, in reading
 * order). `share`: of the recent frames, how many the table was in (tablesSeen).
 */
export function quadsFromTables(found: { box: ROI; score: number; share?: number }[], max = MAX_ZONES): Quad[] {
  // Shortest first, so each table keeps its top; the taller box only lends its score.
  const steady = found.filter((f) => (f.share ?? 1) >= MIN_SEEN_SHARE).sort((a, b) => a.box.h - b.box.h);
  const tables: { box: ROI; score: number }[] = [];
  for (const f of steady) {
    const same = tables.find((k) => sameTable(k.box, f.box));
    if (same) same.score = Math.max(same.score, f.score);
    else tables.push({ box: f.box, score: f.score });
  }
  const kept = nms(tables.map((f) => ({ ...f.box, score: f.score, label: "t" })), 0.3)
    .filter((b) => b.w > 0.02 && b.h > 0.02 && b.w < 0.95)
    .slice(0, max);
  kept.sort((a, b) => (Math.abs(a.y - b.y) > 0.08 ? a.y - b.y : a.x - b.x));
  return kept.map((b) => quadFromTableBox(b));
}

/**
 * Table sightings of the last `windowMs` → one entry per table: its best box
 * and score, and the share of frames it was in. `frames`: the times of every
 * detector pass in the window (passes that saw no table count too); without
 * them, the passes that saw any table.
 */
export function tablesSeen(
  sightings: { box: ROI; score: number; t: number }[],
  now: number,
  windowMs: number,
  frames?: number[],
): { box: ROI; score: number; share: number }[] {
  const recent = sightings.filter((s) => now - s.t < windowMs && s.t <= now).sort((a, b) => b.score - a.score);
  const passes = new Set((frames ?? recent.map((s) => s.t)).filter((t) => now - t < windowMs && t <= now)).size;
  const groups: { box: ROI; score: number; times: Set<number> }[] = [];
  for (const s of recent) {
    const g = groups.find((k) => iou(k.box, s.box) > 0.5);
    if (g) g.times.add(s.t);
    else groups.push({ box: s.box, score: s.score, times: new Set([s.t]) });
  }
  return groups.map((g) => ({ box: g.box, score: g.score, share: passes ? Math.min(1, g.times.size / passes) : 0 }));
}

/** One corner dragged to `p`; null if that would fold the table top over. */
export function moveVertex(q: Quad, i: number, p: Pt): Quad | null {
  const next = q.map((v, k) => (k === i ? { x: clamp01(p.x), y: clamp01(p.y) } : v)) as Quad;
  return isValidQuad(next) ? next : null;
}

/** The whole table top moved by (dx, dy), kept inside the picture. */
export function moveQuad(q: Quad, dx: number, dy: number): Quad {
  const minX = Math.min(...q.map((p) => p.x)),
    maxX = Math.max(...q.map((p) => p.x));
  const minY = Math.min(...q.map((p) => p.y)),
    maxY = Math.max(...q.map((p) => p.y));
  const cx = Math.min(1 - maxX, Math.max(-minX, dx));
  const cy = Math.min(1 - maxY, Math.max(-minY, dy));
  return q.map((p) => ({ x: p.x + cx, y: p.y + cy })) as Quad;
}

/** A new table top centred on (x, y), sized like the default. */
export function quadAt(x: number, y: number): Quad {
  const w = 0.18,
    h = 0.16;
  const cx = Math.min(1 - w / 2 - 0.03, Math.max(w / 2 + 0.03, x));
  const cy = Math.min(1 - h / 2, Math.max(h / 2, y));
  return [
    { x: cx - w * 0.42, y: cy - h / 2 },
    { x: cx + w * 0.42, y: cy - h / 2 },
    { x: cx + w / 2, y: cy + h / 2 },
    { x: cx - w / 2, y: cy + h / 2 },
  ];
}

/** Scanning: a table counts once it was seen over this window... */
export const SNAP_WINDOW_MS = 1_500;
/** ...in at least this many detector passes (10–15 frames at full speed, 7 on a slow device)... */
export const SNAP_MIN_PASSES = 7;
/** ...and in this share of them. */
export const SNAP_MIN_SHARE = 0.8;

/**
 * Adaptive snap: the dining tables seen steadily over the last ~1.5 s, each
 * with its box averaged over the passes it was in (one jumpy frame does not
 * set the zone). Empty until enough passes have run. The quads made from
 * these are then locked: guests and dishes on the table never move them.
 */
export function steadyTables(
  sightings: { box: ROI; score: number; t: number }[],
  frames: number[],
  now: number,
  windowMs = SNAP_WINDOW_MS,
  minPasses = SNAP_MIN_PASSES,
  minShare = SNAP_MIN_SHARE,
): { box: ROI; score: number; share: number }[] {
  const passes = new Set(frames.filter((t) => now - t < windowMs && t <= now)).size;
  if (passes < minPasses) return [];
  const recent = sightings.filter((s) => now - s.t < windowMs && s.t <= now).sort((a, b) => b.score - a.score);
  const groups: { lead: ROI; score: number; boxes: ROI[]; times: Set<number> }[] = [];
  for (const s of recent) {
    const g = groups.find((k) => iou(k.lead, s.box) > 0.5);
    if (g) {
      if (!g.times.has(s.t)) g.boxes.push(s.box);
      g.times.add(s.t);
    } else groups.push({ lead: s.box, score: s.score, boxes: [s.box], times: new Set([s.t]) });
  }
  const mean = (bs: ROI[], k: keyof ROI) => bs.reduce((a, b) => a + b[k], 0) / bs.length;
  return groups
    .map((g) => ({ box: { x: mean(g.boxes, "x"), y: mean(g.boxes, "y"), w: mean(g.boxes, "w"), h: mean(g.boxes, "h") }, score: g.score, share: Math.min(1, g.times.size / passes) }))
    .filter((g) => g.share >= minShare);
}

/** Someone covering more than this share of a zone: its table top is not taken as "empty". */
export const CALIBRATE_MAX_PERSON_COVER = 0.3;

/** The largest share of the zone (its bounding box) that any one person box covers. */
export function personCover(q: Quad, people: ROI[]): number {
  const xs = q.map((p) => p.x),
    ys = q.map((p) => p.y);
  const z = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const area = z.w * z.h;
  if (area <= 0) return 0;
  let best = 0;
  for (const b of people) {
    const w = Math.max(0, Math.min(b.x + b.w, z.x + z.w) - Math.max(b.x, z.x));
    const h = Math.max(0, Math.min(b.y + b.h, z.y + z.h) - Math.max(b.y, z.y));
    best = Math.max(best, (w * h) / area);
  }
  return best;
}

/** + Add Table: a dragged rectangle → a table zone; null when it is too small to be one (a tap). */
export function quadFromRect(a: Pt, b: Pt, minSide = 0.03): Quad | null {
  const x0 = clamp01(Math.min(a.x, b.x)),
    x1 = clamp01(Math.max(a.x, b.x));
  const y0 = clamp01(Math.min(a.y, b.y)),
    y1 = clamp01(Math.max(a.y, b.y));
  if (x1 - x0 < minSide || y1 - y0 < minSide) return null;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}
