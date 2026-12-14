// Geometry for the live CV engine. Everything is in normalised frame
// coordinates (0..1 of the video's width and height), so zones, boxes and
// patches scale identically on a desktop, a split screen or a phone.

import type { ROI } from "../types";

export interface Pt {
  x: number;
  y: number;
}

/** A table top as seen by the camera: 4 corners, clockwise from top-left (TL, TR, BR, BL). */
export type Quad = [Pt, Pt, Pt, Pt];

export interface Box extends ROI {
  label: string;
  score: number;
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function quadFromRoi(r: ROI): Quad {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

export function polyBounds(poly: readonly Pt[]): ROI {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function centroid(poly: readonly Pt[]): Pt {
  let x = 0,
    y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

/** Shoelace area (absolute). */
export function polyArea(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/** Ray casting. */
export function inPoly(x: number, y: number, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Shortest distance from a point to a polygon (0 inside). */
export function distToPoly(x: number, y: number, poly: readonly Pt[]): number {
  if (inPoly(x, y, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const t = clamp01(((x - a.x) * dx + (y - a.y) * dy) / Math.max(1e-12, dx * dx + dy * dy));
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}

/** A quad is usable: 4 corners, not folded over, not microscopic. */
export function isValidQuad(q: readonly Pt[]): q is Quad {
  if (q.length !== 4 || q.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return false;
  if (polyArea(q) < 0.0004) return false;
  // Convex with a consistent winding: every cross product has the same sign.
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      b = q[(i + 1) % 4],
      c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

/**
 * The same table top with its corners in the order the rest of the code
 * relies on: clockwise on screen, starting with the far (top) edge, so
 * corners 0 and 1 are the far edge and 2 and 3 the near one, whatever order
 * they were clicked, saved or dragged into.
 */
export function canonicalQuad(q: readonly Pt[]): Quad {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4,
    cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  // Ascending angle with y pointing down is clockwise on screen.
  const pts = [...q].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // The far edge: the side whose two corners sit highest in the picture.
  let k = 0;
  for (let i = 1; i < 4; i++) if (pts[i].y + pts[(i + 1) % 4].y < pts[k].y + pts[(k + 1) % 4].y - 1e-12) k = i;
  return [0, 1, 2, 3].map((j) => pts[(k + j) % 4]) as Quad;
}

/**
 * The seating apron around a table top: where the people who sit at it
 * stand out in the picture. Wider than the table on every side, and taller
 * upwards, because a guest behind the table is seen above it. Corners come
 * back in canonical order (see canonicalQuad): 0, 1 far, 2, 3 near.
 */
export function apronOf(q0: Quad): Pt[] {
  const q = canonicalQuad(q0);
  const c = centroid(q);
  const b = polyBounds(q);
  const sx = 1.65,
    sy = 1.35;
  return q.map((p, i) => ({
    x: c.x + (p.x - c.x) * sx,
    // Top corners (0, 1) reach up by most of a table height, bottom ones down a little.
    y: c.y + (p.y - c.y) * sy + (i < 2 ? -0.55 * b.h : 0.25 * b.h),
  }));
}

/** Projective map of the unit square onto the quad (Heckbert): (0,0)→TL, (1,0)→TR, (1,1)→BR, (0,1)→BL. */
export interface Homography {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  g: number;
  h: number;
}

export function squareToQuad(q: Quad): Homography {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x,
    dx2 = p3.x - p2.x,
    dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y,
    dy2 = p3.y - p2.y,
    dy3 = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(dx3) < 1e-12 && Math.abs(dy3) < 1e-12) {
    return { a: p1.x - p0.x, b: p3.x - p0.x, c: p0.x, d: p1.y - p0.y, e: p3.y - p0.y, f: p0.y, g: 0, h: 0 };
  }
  const den = dx1 * dy2 - dx2 * dy1 || 1e-12;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return {
    a: p1.x - p0.x + g * p1.x,
    b: p3.x - p0.x + h * p3.x,
    c: p0.x,
    d: p1.y - p0.y + g * p1.y,
    e: p3.y - p0.y + h * p3.y,
    f: p0.y,
    g,
    h,
  };
}

export function mapPoint(H: Homography, u: number, v: number): Pt {
  const w = H.g * u + H.h * v + 1;
  return { x: (H.a * u + H.b * v + H.c) / w, y: (H.d * u + H.e * v + H.f) / w };
}

/**
 * Frame coordinates of every pixel centre of an n×n rectified patch of the
 * quad: [x0, y0, x1, y1, ...]. Sampling the frame there "unwarps" the table
 * top, so the patch covers exactly the table and nothing around it.
 */
export function quadGrid(q: Quad, n: number): Float32Array {
  const H = squareToQuad(q);
  const out = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const p = mapPoint(H, (i + 0.5) / n, (j + 0.5) / n);
      out[(j * n + i) * 2] = p.x;
      out[(j * n + i) * 2 + 1] = p.y;
    }
  return out;
}

export function iou(a: ROI, b: ROI): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const i = w * h;
  const u = a.w * a.h + b.w * b.h - i;
  return u > 0 ? i / u : 0;
}

/** Share of `a` covered by `b`. */
export function coverage(a: ROI, b: ROI): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / Math.max(1e-12, a.w * a.h);
}

export function dilate(r: ROI, by: number): ROI {
  return { x: r.x - r.w * by, y: r.y - r.h * by, w: r.w * (1 + 2 * by), h: r.h * (1 + 2 * by) };
}

/** Share of a box's sample points (lower `fromTop`..1 of its height) that lie in a polygon. */
export function boxInPoly(r: ROI, poly: readonly Pt[], fromTop = 0.4, n = 5): number {
  let hit = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = r.x + (r.w * (i + 0.5)) / n;
      const y = r.y + r.h * (fromTop + ((1 - fromTop) * (j + 0.5)) / n);
      if (inPoly(x, y, poly)) hit++;
    }
  return hit / (n * n);
}

/**
 * Class-aware non-maximum suppression: of two boxes of the same class that
 * overlap by more than `thr` IoU, keep the surer one. Different classes
 * never suppress each other (a cup on a table stays a cup).
 */
export function nms<T extends Box>(boxes: T[], thr = 0.5): T[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept: T[] = [];
  for (const b of sorted) if (!kept.some((k) => k.label === b.label && iou(k, b) > thr)) kept.push(b);
  return kept;
}

/** The square region around a table (its bounds plus `margin` on each side), clipped to the frame. */
export function squareCrop(r: ROI, margin: number, aspect: number): ROI {
  // Work in pixels-ish units: x is scaled by the frame aspect (w/h) so the crop is square on screen.
  const mx = r.w * margin,
    my = r.h * margin;
  const x0 = r.x - mx,
    y0 = r.y - my,
    w = r.w + 2 * mx,
    h = r.h + 2 * my;
  const side = Math.max(w * aspect, h); // in units of frame height
  const sw = Math.min(1, side / aspect),
    sh = Math.min(1, side);
  const cx = x0 + w / 2,
    cy = y0 + h / 2;
  const x = Math.min(1 - sw, Math.max(0, cx - sw / 2));
  const y = Math.min(1 - sh, Math.max(0, cy - sh / 2));
  return { x, y, w: sw, h: sh };
}
