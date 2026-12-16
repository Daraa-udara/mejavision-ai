// Picture health for a live camera. Before a frame is trusted as evidence
// about the tables, check that it is a real, current picture of the same
// view: not a covered lens or a black frame, not a frozen picture, not a
// camera that was bumped so the table zones no longer line up, and bright
// and sharp enough for the detectors. Everything works on tiny grayscale
// thumbnails, a few times a second, in this tab.

/** Thumbnail used for brightness, freeze and view-change checks. */
export const THUMB_W = 64;
export const THUMB_H = 36;
/** Larger thumbnail used for the sharpness check. */
export const SHARP_W = 192;
export const SHARP_H = 108;

export type PictureIssue = "covered" | "frozen" | "moved" | "dark" | "blurry";

export interface HealthReport {
  /** Frames may be used as evidence about the tables. */
  usable: boolean;
  /** The most important problem, if any. */
  issue: PictureIssue | null;
  /** Mean luminance, 0..255. */
  brightness: number;
  /** Edge strength relative to contrast (higher = sharper). */
  sharpness: number;
  /** Share of the view that differs from the reference picture, 0..1. */
  changed: number;
  /** Brightness boost applied to frames before detection (1 = none). */
  gain: number;
}

export const HEALTHY: HealthReport = { usable: true, issue: null, brightness: 128, sharpness: 1, changed: 0, gain: 1 };

/** RGBA pixels → luminance. */
export function luminance(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length / 4;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return out;
}

export function meanStd(l: Float32Array): { mean: number; std: number } {
  let s = 0;
  for (let i = 0; i < l.length; i++) s += l[i];
  const mean = s / l.length;
  let v = 0;
  for (let i = 0; i < l.length; i++) v += (l[i] - mean) ** 2;
  return { mean, std: Math.sqrt(v / l.length) };
}

/**
 * Sharpness of the picture's most textured parts: the frame is cut into
 * 8×6 tiles, and only the top quarter by contrast count (each scored like
 * globalSharpness). A plain wall, a ceiling or a close-up shirt has no detail
 * to be sharp with; averaged in, it made a sharp webcam picture of a person
 * in front of a wall read as "blurry".
 */
export function sharpness(l: Float32Array, w: number, h: number, cols = 8, rows = 6): number {
  const tw = Math.floor(w / cols),
    th = Math.floor(h / rows);
  if (tw < 4 || th < 4) return globalSharpness(l, w, h);
  const tiles: { lap: number; std: number }[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x0 = c * tw,
        y0 = r * th;
      let s = 0,
        n = 0,
        sum = 0,
        sum2 = 0,
        m = 0;
      for (let y = y0; y < y0 + th; y++)
        for (let x = x0; x < x0 + tw; x++) {
          const v = l[y * w + x];
          sum += v;
          sum2 += v * v;
          m++;
          if (y < 1 || y >= h - 1 || x < 1 || x >= w - 1) continue;
          const i = y * w + x;
          s += Math.abs(4 * v - l[i - 1] - l[i + 1] - l[i - w] - l[i + w]);
          n++;
        }
      const mean = sum / m;
      tiles.push({ lap: n ? s / n : 0, std: Math.sqrt(Math.max(0, sum2 / m - mean * mean)) });
    }
  tiles.sort((a, b) => b.std - a.std);
  const top = tiles.slice(0, Math.max(1, Math.round(tiles.length / 4)));
  return top.reduce((a, t) => a + t.lap / Math.max(t.std, 4), 0) / top.length;
}

/**
 * Mean absolute Laplacian over the whole frame divided by its contrast.
 * Contrast-free, so a dim but sharp picture is not called blurry.
 */
export function globalSharpness(l: Float32Array, w: number, h: number): number {
  let s = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      s += Math.abs(4 * l[i] - l[i - 1] - l[i + 1] - l[i - w] - l[i + w]);
      n++;
    }
  const { std } = meanStd(l);
  return n ? s / n / Math.max(std, 4) : 0;
}

/** Mean absolute pixel difference between two thumbnails. */
export function meanAbsDiff(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

const zscore = (l: Float32Array) => {
  const { mean, std } = meanStd(l);
  const d = Math.max(std, 4);
  return l.map((v) => (v - mean) / d);
};

/**
 * Share of the view that changed against the reference, in 8x6 px cells of
 * the 64x36 thumbnail. Both pictures are normalised first, so the lights
 * dimming does not count; people moving change a few cells, a camera that
 * was turned or knocked changes most of them.
 */
export function changedShare(ref: Float32Array, cur: Float32Array, w = THUMB_W, h = THUMB_H, cell = { w: 8, h: 6 }): number {
  const a = zscore(ref);
  const b = zscore(cur);
  let changed = 0;
  let cells = 0;
  for (let cy = 0; cy + cell.h <= h; cy += cell.h)
    for (let cx = 0; cx + cell.w <= w; cx += cell.w) {
      let s = 0;
      for (let y = cy; y < cy + cell.h; y++) for (let x = cx; x < cx + cell.w; x++) s += Math.abs(a[y * w + x] - b[y * w + x]);
      if (s / (cell.w * cell.h) > CELL_CHANGED) changed++;
      cells++;
    }
  return cells ? changed / cells : 0;
}

// Thresholds, calibrated on the café CCTV clip (848x480) and on the same
// clip degraded. Over the whole clip, guests and staff walking changed at
// most 23% of the view; shifting the camera by 3% changed 73-92%, zooming
// 10% changed 73-85%. Sharpness: the clip 1.17-1.26, blurred 2 px 0.57-0.61
// (still detects fine), blurred 4 px 0.27-0.28. A covered lens: mean 5.
/** A cell differs from the reference by this much (in standard deviations). */
const CELL_CHANGED = 0.55;
/** More than this share of the view changed: the camera moved. */
export const MOVED_SHARE = 0.5;
/** Below this mean luminance with almost no contrast: lens covered or no picture. */
const COVERED_MEAN = 18;
const COVERED_STD = 7;
/** Below this mean luminance the picture is dark: frames are brightened before detection. */
const DARK_MEAN = 70;
/**
 * Below this the picture is out of focus or smeared. Textured-tile sharpness
 * (sharpness()) on 192×108 thumbnails of the café clip: sharp 0.91-0.98,
 * Gaussian blur σ1 0.74-0.80, σ2 0.48-0.55 (still detects fine), σ3
 * 0.32-0.36, σ4 0.24-0.28. A sharp person in front of a plain wall: 0.85-1.02
 * (the whole-frame score gave it 0.19-0.21, a false "blurry"). A 1080p webcam
 * scaled down to the thumbnail only reads sharper.
 */
export const BLURRY_SHARPNESS = 0.3;
/** Thumbnails that differ by less than this are the same picture (a real sensor always has some noise). */
const FROZEN_DIFF = 0.04;

const COVERED_MS = 1000;
const FROZEN_MS = 20_000;
const MOVED_MS = 3000;
const BLURRY_MS = 5000;

/** Brightness boost for a dark picture: aims for a mean around 110, at most 2.2x. */
export function gainFor(brightness: number): number {
  if (brightness >= DARK_MEAN) return 1;
  return Math.min(2.2, Math.max(1, 110 / Math.max(brightness, 20)));
}

export class CameraHealth {
  private ref: Float32Array | null = null;
  private prev: Float32Array | null = null;
  private coveredSince: number | null = null;
  private sameSince: number | null = null;
  private movedSince: number | null = null;
  private blurSince: number | null = null;
  /** The view changed (camera moved or turned) and nobody has confirmed the zones since. */
  private moved = false;

  /** Take the current view as the one the zones were drawn on. */
  resetReference() {
    this.ref = null;
    this.moved = false;
    this.movedSince = null;
  }

  /** The picture changed shape (phone rotated): the zones were drawn for the other orientation. */
  flagViewChange() {
    this.moved = true;
  }

  get viewChanged() {
    return this.moved;
  }

  update(thumb: Float32Array, sharp: Float32Array, now: number): HealthReport {
    const { mean, std } = meanStd(thumb);
    const sharpnessNow = sharpness(sharp, SHARP_W, SHARP_H);

    const coveredNow = mean < COVERED_MEAN && std < COVERED_STD;
    this.coveredSince = coveredNow ? (this.coveredSince ?? now) : null;
    const covered = coveredNow && (mean < 6 || now - this.coveredSince! >= COVERED_MS);

    const same = this.prev !== null && meanAbsDiff(this.prev, thumb) < FROZEN_DIFF;
    this.sameSince = same ? (this.sameSince ?? now) : null;
    this.prev = thumb;
    const frozen = !covered && this.sameSince !== null && now - this.sameSince >= FROZEN_MS;

    let changed = 0;
    if (!covered && !frozen) {
      if (!this.ref) this.ref = thumb;
      changed = changedShare(this.ref, thumb);
      if (changed > MOVED_SHARE) {
        this.movedSince ??= now;
        if (now - this.movedSince >= MOVED_MS) this.moved = true;
      } else {
        this.movedSince = null;
        // Slow drift (daylight, a lamp switched on) follows the view.
        if (!this.moved && changed < 0.15) this.ref = this.ref.map((v, i) => v * 0.97 + thumb[i] * 0.03);
      }
    }

    const blurryNow = !covered && sharpnessNow < BLURRY_SHARPNESS;
    this.blurSince = blurryNow ? (this.blurSince ?? now) : null;
    const blurry = blurryNow && now - this.blurSince! >= BLURRY_MS;
    const dark = !covered && mean < DARK_MEAN;

    const issue: PictureIssue | null = covered ? "covered" : frozen ? "frozen" : this.moved ? "moved" : blurry ? "blurry" : dark ? "dark" : null;
    return {
      usable: !covered && !frozen,
      issue,
      brightness: mean,
      sharpness: sharpnessNow,
      changed,
      gain: covered ? 1 : gainFor(mean),
    };
  }
}

/** What to tell the person at the camera, per issue. */
export const ISSUE_TEXT: Record<PictureIssue, { title: string; hint: string }> = {
  covered: { title: "No picture", hint: "The lens looks covered or the picture is black. Tables are held as they are until the picture returns." },
  frozen: { title: "Picture frozen", hint: "The picture has not changed at all for 20 s, so the camera may have stalled. Tables are held; restart the camera if it does not recover." },
  moved: { title: "The camera view changed", hint: "The camera was moved or turned, so the table zones may no longer sit on the tables." },
  blurry: { title: "Picture is blurry", hint: "Clean the lens or let the camera refocus. Detection works best on a sharp picture." },
  dark: { title: "Low light", hint: "Frames are brightened before detection. More light gives better results." },
};
