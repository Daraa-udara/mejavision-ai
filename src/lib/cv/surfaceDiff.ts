// Table-top surface check: finds a dish the detector has no class for (a
// plate of nasi goreng, a bowl of soto) by comparing the table top with a
// picture of it empty. Pure TypeScript (unit-tested in surfaceDiff.test.ts).
//
// The table top is "unwarped" into a 64×64 luminance patch (see
// geometry.quadGrid), so floor, chairs and shoes are never part of it.
// Then, per 4×4-pixel cell (16×16 cells):
// - People (boxes dilated by 12%, which also covers their arm and torso
//   shadows) and personal items (laptops, phones…) are masked out.
// - Brightness is normalised: the median cell ratio current / reference is
//   the lighting gain, so auto-exposure and a cloud passing change nothing.
// - Textured cells are compared with zero-mean normalised cross-correlation
//   (ZNCC): a change of brightness keeps it near 1, a new object breaks it.
// - If over 70% of the table changes at once while its structure is kept,
//   that is lighting (sun, exposure), not a dish: ignored.
// - A dish is a connected blob of 3–55% of the visible table top with real
//   edges in it (a soft sunbeam has none), lasting 2.0 s.
// - While the table is empty and quiet, the reference slowly follows the
//   light (alpha 0.015), so an afternoon's drift never becomes a phantom dish.

export const PATCH = 64;
const CELL = 4;
export const CELLS = PATCH / CELL; // 16

export interface SurfaceResult {
  /** Share of the visible table top that changed (0..1). */
  score: number;
  /** Largest dish-like blob, in patch coordinates 0..1, or null. */
  blob: { u0: number; v0: number; u1: number; v1: number; share: number } | null;
  /** The whole table changed in brightness only: ignored. */
  lighting: boolean;
  /** Share of the table top not masked. */
  visible: number;
  /** Lighting gain (current / reference). */
  gain: number;
}

interface CellStat {
  valid: boolean;
  changed: boolean;
  structural: boolean;
  zncc: number;
}

/** Thresholds from the sensitivity slider (0 = least sensitive, 1 = most). */
function thresholds(sensitivity: number) {
  const s = Math.min(1, Math.max(0, sensitivity));
  return {
    zncc: 0.3 + 0.35 * s, // below: structure changed
    tone: 1.7 - 0.9 * s, // relative brightness change (after gain) above: tonal change
    edge: 2.2 - 0.8 * s, // contrast gain above: new edges
  };
}

export function compareSurface(ref: Float32Array, cur: Float32Array, mask: Uint8Array, sensitivity = 0.5): SurfaceResult {
  const th = thresholds(sensitivity);
  const cells: CellStat[] = [];
  const rm = new Float32Array(CELLS * CELLS),
    cm = new Float32Array(CELLS * CELLS);
  let validCells = 0;
  // Cell means over visible pixels.
  for (let cy = 0; cy < CELLS; cy++)
    for (let cx = 0; cx < CELLS; cx++) {
      let n = 0,
        sr = 0,
        sc = 0;
      for (let y = cy * CELL; y < cy * CELL + CELL; y++)
        for (let x = cx * CELL; x < cx * CELL + CELL; x++) {
          const i = y * PATCH + x;
          if (!mask[i]) continue;
          n++;
          sr += ref[i];
          sc += cur[i];
        }
      const k = cy * CELLS + cx;
      const valid = n >= 10;
      if (valid) validCells++;
      rm[k] = n ? sr / n : 0;
      cm[k] = n ? sc / n : 0;
      cells.push({ valid, changed: false, structural: false, zncc: 1 });
    }
  const visible = validCells / (CELLS * CELLS);
  if (validCells < 8) return { score: 0, blob: null, lighting: false, visible, gain: 1 };

  const ratios: number[] = [];
  cells.forEach((c, k) => c.valid && ratios.push((cm[k] + 1) / (rm[k] + 1)));
  ratios.sort((a, b) => a - b);
  const gain = ratios[Math.floor(ratios.length / 2)];

  // Per cell: ZNCC and contrast over an 8×8 window centred on it (visible pixels only).
  let changedN = 0;
  const textured: number[] = [];
  for (let cy = 0; cy < CELLS; cy++)
    for (let cx = 0; cx < CELLS; cx++) {
      const k = cy * CELLS + cx;
      const c = cells[k];
      if (!c.valid) continue;
      let n = 0,
        sr = 0,
        sc = 0,
        srr = 0,
        scc = 0,
        src = 0;
      for (let y = Math.max(0, cy * CELL - 2); y < Math.min(PATCH, cy * CELL + CELL + 2); y++)
        for (let x = Math.max(0, cx * CELL - 2); x < Math.min(PATCH, cx * CELL + CELL + 2); x++) {
          const i = y * PATCH + x;
          if (!mask[i]) continue;
          const r = ref[i],
            q = cur[i];
          n++;
          sr += r;
          sc += q;
          srr += r * r;
          scc += q * q;
          src += r * q;
        }
      const mr = sr / n,
        mc = sc / n;
      const vr = Math.max(0, srr / n - mr * mr),
        vc = Math.max(0, scc / n - mc * mc);
      const stdR = Math.sqrt(vr) * gain,
        stdC = Math.sqrt(vc);
      let structural = false;
      if (stdR >= 3 && stdC >= 3) {
        c.zncc = (src / n - mr * mc) / Math.sqrt(vr * vc);
        textured.push(c.zncc);
        structural = c.zncc < th.zncc;
      } else if (stdC > th.edge * stdR + 4 || stdR > th.edge * stdC + 4) {
        structural = true; // edges appeared (a plate rim) or a texture was covered
        c.zncc = 0;
      }
      const expected = gain * rm[k];
      const tonal = Math.abs(cm[k] - expected) / (8 + 0.15 * expected) > th.tone;
      c.structural = structural;
      c.changed = structural || tonal;
      if (c.changed) changedN++;
    }
  const score = changedN / validCells;

  // Global lighting: most of the table changed, but its structure is intact.
  textured.sort((a, b) => a - b);
  const medianZ = textured.length ? textured[Math.floor(textured.length / 2)] : 1;
  if (score > 0.7 && medianZ > 0.6) return { score, blob: null, lighting: true, visible, gain };

  // Connected blobs of changed cells (4-neighbour).
  const seen = new Uint8Array(CELLS * CELLS);
  let best: SurfaceResult["blob"] = null;
  for (let k0 = 0; k0 < CELLS * CELLS; k0++) {
    if (seen[k0] || !cells[k0].changed) continue;
    const stack = [k0];
    seen[k0] = 1;
    let n = 0,
      structural = 0,
      x0 = CELLS,
      y0 = CELLS,
      x1 = 0,
      y1 = 0;
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % CELLS,
        y = (k / CELLS) | 0;
      n++;
      if (cells[k].structural) structural++;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx,
          ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= CELLS || ny >= CELLS) continue;
        const nk = ny * CELLS + nx;
        if (!seen[nk] && cells[nk].changed) {
          seen[nk] = 1;
          stack.push(nk);
        }
      }
    }
    const share = n / validCells;
    // A dish: 3–55% of the visible table, with real edges in it.
    if (share < 0.03 || share > 0.55 || structural < Math.max(2, n * 0.25)) continue;
    if (!best || share > best.share) best = { u0: x0 / CELLS, v0: y0 / CELLS, u1: (x1 + 1) / CELLS, v1: (y1 + 1) / CELLS, share };
  }
  return { score, blob: best, lighting: false, visible, gain };
}

/**
 * How busy the visible part of a table patch is: the mean gradient (grey
 * levels per patch pixel) where the table top is visible. Plates, bowls and
 * cutlery add strong edges to a table top.
 */
export function patchClutter(cur: Float32Array, mask: Uint8Array): number {
  let sum = 0,
    n = 0;
  for (let y = 1; y < PATCH - 1; y++)
    for (let x = 1; x < PATCH - 1; x++) {
      const i = y * PATCH + x;
      if (!mask[i] || !mask[i - 1] || !mask[i + 1] || !mask[i - PATCH] || !mask[i + PATCH]) continue;
      sum += Math.hypot(cur[i + 1] - cur[i - 1], cur[i + PATCH] - cur[i - PATCH]) / 2;
      n++;
    }
  return n >= 200 ? sum / n : Infinity; // too little of the table visible to judge: not "plain"
}

/**
 * The first empty reference is taken automatically only from a plain-looking
 * table top. Measured on the two demo clips: every empty table top (bare,
 * or with a menu or napkin holder) was at or under 11.8; the plated ones of
 * guests the detector can miss (the foreground and wall diners) 12.7 to 21.
 * Some plated tables (a cup, a glass) are calmer than that, so this guard
 * stops the worst case, a table full of plates, not every case: the manual
 * "Calibrate empty table" is never refused.
 */
export const MAX_AUTO_CLUTTER = 12.5;

export interface SurfaceContext {
  /** The table is EMPTY (no party, nothing confirmed on it). */
  empty: boolean;
  /** People or movement in or near the table. */
  motion: boolean;
  sensitivity: number;
}

export interface SurfaceVerdict {
  /** A dish-like blob has been there for 2.0 s or more. */
  dirty: boolean;
  /** Seconds the current blob has lasted (0 if none). */
  blobSeconds: number;
  result: SurfaceResult | null;
  hasReference: boolean;
  /** No reference yet and the table top looks too busy to be empty (see MAX_AUTO_CLUTTER). */
  cluttered?: boolean;
}

/** Per-table surface state: the empty reference, its slow adaptation, blob persistence. */
export class SurfaceMonitor {
  ref: Float32Array | null = null;
  refAt: number | null = null;
  private quietSince: number | null = null;
  private blobSince: number | null = null;
  private blobLast: number | null = null;
  last: SurfaceResult | null = null;
  /** A VLM check said the current blob is personal items only: ignore it until it goes. */
  suppressed = false;
  /** patchClutter of the latest patch seen while there was no reference (null: not measured). */
  clutter: number | null = null;

  constructor(
    public persistMs = 2_000,
    public autoCaptureMs = 10_000,
    public alpha = 0.015,
    public maxAutoClutter = MAX_AUTO_CLUTTER,
  ) {}

  /** "Calibrate empty table": this is what the table looks like empty. */
  capture(cur: Float32Array, now: number) {
    this.ref = Float32Array.from(cur);
    this.refAt = now;
    this.blobSince = this.blobLast = null;
    this.suppressed = false;
  }

  reset() {
    this.ref = null;
    this.refAt = null;
    this.quietSince = this.blobSince = this.blobLast = null;
    this.last = null;
    this.suppressed = false;
    this.clutter = null;
  }

  update(cur: Float32Array, mask: Uint8Array, now: number, ctx: SurfaceContext): SurfaceVerdict {
    const quiet = ctx.empty && !ctx.motion;
    if (!this.ref) {
      // First reference: once the table has been empty, still and plain for 10 s.
      // A table nobody was detected at but covered in plates (diners the
      // detector misses) must not become "what this table looks like empty".
      this.clutter = patchClutter(cur, mask);
      const plain = this.clutter <= this.maxAutoClutter;
      if (quiet && plain) {
        this.quietSince ??= now;
        if (now - this.quietSince >= this.autoCaptureMs) this.capture(cur, now);
      } else this.quietSince = null;
      return { dirty: false, blobSeconds: 0, result: null, hasReference: !!this.ref, ...(plain ? {} : { cluttered: true }) };
    }
    const r = compareSurface(this.ref, cur, mask, ctx.sensitivity);
    this.last = r;
    // Gaps up to 1.2 s are bridged: at 2 passes a second, consecutive sightings are 0.5 s apart.
    if (r.blob) {
      if (this.blobLast === null || now - this.blobLast > 1_200) this.blobSince = now;
      this.blobLast = now;
    } else if (this.blobLast !== null && now - this.blobLast > 1_200) {
      this.blobSince = this.blobLast = null;
      this.suppressed = false;
    }
    // Slow background adaptation (or a faster catch-up after a lighting change), only on a quiet, empty table.
    if (quiet && !r.blob) {
      const a = r.lighting ? this.alpha * 4 : this.alpha;
      const ref = this.ref;
      for (let i = 0; i < ref.length; i++) if (mask[i]) ref[i] += (cur[i] - ref[i]) * a;
    }
    const blobSeconds = this.blobSince !== null ? (now - this.blobSince) / 1000 : 0;
    return { dirty: !this.suppressed && blobSeconds * 1000 >= this.persistMs, blobSeconds, result: r, hasReference: true };
  }

  /** Seconds the current blob has lasted. */
  blobFor(now: number): number {
    return this.blobSince !== null ? (now - this.blobSince) / 1000 : 0;
  }
}

/**
 * Visible-pixel mask of a table patch: 0 where a person (box dilated by 12%)
 * or a personal item covers the table top. `grid` is geometry.quadGrid().
 */
export function surfaceMask(
  grid: Float32Array,
  people: { x: number; y: number; w: number; h: number }[],
  personal: { x: number; y: number; w: number; h: number }[],
): Uint8Array {
  const boxes = [
    ...people.map((r) => ({ x: r.x - r.w * 0.12, y: r.y - r.h * 0.12, w: r.w * 1.24, h: r.h * 1.24 })),
    ...personal.map((r) => ({ x: r.x - r.w * 0.05, y: r.y - r.h * 0.05, w: r.w * 1.1, h: r.h * 1.1 })),
  ];
  const n = grid.length / 2;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = grid[i * 2],
      y = grid[i * 2 + 1];
    let ok = 1;
    for (const b of boxes)
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        ok = 0;
        break;
      }
    mask[i] = ok;
  }
  return mask;
}
