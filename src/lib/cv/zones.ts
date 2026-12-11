// Table zones for the live camera: 4-corner table tops (Meja 1–8), stored in
// normalised 0..1 coordinates per source, so they fit the same tables on a
// desktop, a split screen or a phone.

import type { ROI } from "../types";
import { clamp01, isValidQuad, nms, quadFromRoi, type Pt, type Quad } from "./geometry";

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

/** Detected dining tables → table-top quads (best first, at most 8, in reading order). */
export function quadsFromTables(found: { box: ROI; score: number }[], max = MAX_ZONES): Quad[] {
  const kept = nms(found.map((f) => ({ ...f.box, score: f.score, label: "t" })), 0.3)
    .filter((b) => b.w > 0.02 && b.h > 0.02 && b.w < 0.95)
    .slice(0, max);
  kept.sort((a, b) => (Math.abs(a.y - b.y) > 0.08 ? a.y - b.y : a.x - b.x));
  return kept.map((b) => quadFromRoi({ x: b.x, y: b.y, w: b.w, h: b.h }));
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
