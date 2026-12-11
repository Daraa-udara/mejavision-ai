// Browser-side edge vision pipeline (TensorFlow.js + COCO-SSD mobilenet_v2).
// Frames never leave the device: every pixel is processed in this tab. The
// only network traffic is the one-time download of the public model weights.
//
// Stages:
//   loadModel()       – tfjs (WebGL backend) + coco-ssd mobilenet_v2, warmed up
//   autoScanTables()  – first 4 frames × (full frame + 4 overlapping 2x2 HD tiles),
//                       clusters dining tables / chairs / tableware into locked zones
//   zoomInspect()     – per-table crop at native resolution, upscaled 6-8x, secondary
//                       inference for small tableware + Tabletop Surface Analyzer
//   observeTables()   – deduped persons, each assigned to ONE table + tableware evidence
//   VisionPipeline    – one frozen frame per loop: full frame + one 2x2 HD tile +
//                       one table zoom, a motion tracker, temporal smoothing;
//                       decoupled from the 60fps overlay

import type { Detection, ROI, TableObservation, TableState } from "./types";
import { analyzePlate, isPlatePositive, sameCircle, type PlateResult } from "./plateAnalyzer";

import type { TableClassifier } from "./tableClassifier";
import { FOOD, UTENSILS, groupOf, isSmall, type LiveVisionOptions as AllLiveOptions } from "./visionClasses";

/** The options this (pre-worker) pipeline uses. */
type LiveVisionOptions = Pick<AllLiveOptions, "large" | "small" | "cutlery">;
import type { PersonDetector } from "./personDetector";
type CocoModel = import("@tensorflow-models/coco-ssd").ObjectDetection;

export const TABLEWARE = new Set([
  "cup", "bowl", "bottle", "wine glass", "fork", "knife", "spoon",
  "pizza", "sandwich", "cake", "donut", "broccoli", "carrot", "hot dog", "banana", "apple", "orange",
]);
const SCAN_LABELS = new Set(["dining table", "chair", ...TABLEWARE]);
/**
 * Cutlery helps the auto-scan find tables, but it is no evidence of a table's
 * state: a clean table is often laid with knives and forks before anyone sits
 * down, and a waiter laying them is not "served". Only food and drink (cups,
 * glasses, bottles, bowls, plates, food) count.
 */
const CUTLERY = new Set(["fork", "knife", "spoon"]);

/** Minimum confidence for a person to count as a guest (after deduplication). */
export const PERSON_MIN_SCORE = 0.3;
/**
 * Inside a known table zone a cup or glass is expected, and on real CCTV it is
 * only a few pixels wide, so the zoom pass accepts lower confidence. Tested on
 * the café frame: at this level tableware appeared only on tables that really
 * had some; tables with just a menu, or nothing, stayed clear.
 */
const ZOOM_WARE_MIN_SCORE = 0.15;
const PERSON_HOLD_MS = 1200;
/** Walking: the box centre moved more than this share of its width within MOTION_WINDOW_MS. */
const MOTION_FRAC = 0.45;
const MOTION_WINDOW_MS = 1200;
/**
 * A track must be followed this long before it can count as still: a person
 * walking in is otherwise "still" on the first frame they appear and flashes
 * as a seated guest.
 */
const MIN_TRACK_MS = 400;

interface Track {
  box: Detection;
  hist: { t: number; cx: number; cy: number }[];
  lastSeen: number;
}

/**
 * Minimal person tracker (greedy IoU matching frame to frame). Its only job
 * is to tell a walking person from a seated one, so a waiter or a guest on
 * the way out is never counted as sitting at the tables they pass.
 */
export class MotionTracker {
  private tracks: Track[] = [];
  private windowMs = MOTION_WINDOW_MS;
  private minTrackMs = MIN_TRACK_MS;
  private ttlMs = 1500;

  /**
   * For a detector that runs only every `cadenceMs`: a track must span two
   * passes before it can count as still, and survives one missed pass.
   */
  setCadence(cadenceMs: number) {
    this.windowMs = Math.max(MOTION_WINDOW_MS, cadenceMs * 2.2);
    this.minTrackMs = Math.max(MIN_TRACK_MS, cadenceMs * 0.8);
    this.ttlMs = Math.max(1500, cadenceMs * 2.5);
  }

  /** Returns the persons that are NOT moving (seated or standing still). */
  update(persons: Detection[], now: number): Set<Detection> {
    // Keep a track through a short dropout, so its history (and with it the
    // MIN_TRACK_MS wait) is not restarted every time the detector blinks.
    this.tracks = this.tracks.filter((tr) => now - tr.lastSeen < this.ttlMs);
    const free = new Set(this.tracks);
    const still = new Set<Detection>();
    const pairs: { d: Detection; tr: Track; o: number }[] = [];
    for (const d of persons) for (const tr of this.tracks) {
      const o = iou(d, tr.box);
      if (o > 0.2) pairs.push({ d, tr, o });
    }
    pairs.sort((a, b) => b.o - a.o);
    const matched = new Map<Detection, Track>();
    for (const { d, tr } of pairs) {
      if (matched.has(d) || !free.has(tr)) continue;
      matched.set(d, tr);
      free.delete(tr);
    }
    for (const d of persons) {
      const c = center(d);
      let tr = matched.get(d);
      if (!tr) {
        tr = { box: d, hist: [], lastSeen: now };
        this.tracks.push(tr);
      }
      tr.box = d;
      tr.lastSeen = now;
      tr.hist = tr.hist.filter((h) => now - h.t <= this.windowMs);
      tr.hist.push({ t: now, cx: c.cx, cy: c.cy });
      const scale = Math.max(d.w, 0.08);
      const moved = Math.max(...tr.hist.map((h) => Math.hypot(h.cx - c.cx, h.cy - c.cy)));
      const followed = now - tr.hist[0].t >= this.minTrackMs;
      if (followed && moved <= MOTION_FRAC * scale) still.add(d);
    }
    return still;
  }

  clear() {
    this.tracks = [];
  }
}
const WARE_CONFIRM_MS = 3000;
const WARE_HOLD_MS = 2500;
/** A guest count is the 70th percentile of the counts in this window, so one double-counted frame is ignored. */
const COUNT_WINDOW_MS = 2000;

/** Identifies a table zone by its id AND its outline, so moving a zone invalidates what was learned for it. */
export const zoneKey = (t: { id: string; roi: ROI }) =>
  `${t.id}@${t.roi.x.toFixed(3)},${t.roi.y.toFixed(3)},${t.roi.w.toFixed(3)},${t.roi.h.toFixed(3)}`;
/** A cup or bowl larger than this share of its table is a misread (e.g. a pendant lamp read as "bowl"). */
const MAX_WARE_TABLE_SHARE = 0.6;

// ---------------------------------------------------------------------------
// Model loading
// ---------------------------------------------------------------------------
let modelPromise: Promise<{ model: CocoModel; backend: string }> | null = null;
/** Must match the installed @tensorflow/tfjs-backend-wasm (its .wasm files load from the CDN). */
const TFJS_WASM_VERSION = "4.22.0";

export function loadModel(): Promise<{ model: CocoModel; backend: string }> {
  if (!modelPromise) {
    modelPromise = (async () => {
      const tf = await import("@tensorflow/tfjs");
      // GPU (WebGL) where the device has it; otherwise WebAssembly, which
      // runs on every modern browser and is several times faster than plain
      // JavaScript (devices without WebGL: some VMs, locked-down or old
      // browsers); plain JavaScript only as the last resort.
      const tryBackend = async (name: string) => {
        try {
          if (!(await tf.setBackend(name))) return false;
          await tf.ready();
          return tf.getBackend() === name;
        } catch {
          return false;
        }
      };
      if (!(await tryBackend("webgl"))) {
        let wasmReady = false;
        try {
          const wasm = await import("@tensorflow/tfjs-backend-wasm");
          wasm.setWasmPaths(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${TFJS_WASM_VERSION}/dist/`);
          wasmReady = await tryBackend("wasm");
        } catch {
          /* no WebAssembly */
        }
        if (!wasmReady && !(await tryBackend("cpu"))) throw new Error("No way to run the detector in this browser.");
      }
      const coco = await import("@tensorflow-models/coco-ssd");
      const model = await coco.load({ base: "mobilenet_v2" });
      // Warm-up so the first real frame doesn't stall on shader compilation.
      const warm = document.createElement("canvas");
      warm.width = warm.height = 64;
      await model.detect(warm);
      return { model, backend: tf.getBackend() };
    })();
    modelPromise.catch(() => {
      modelPromise = null; // allow retry
    });
  }
  return modelPromise;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
export const iou = (a: ROI, b: ROI): number => {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const u = a.w * a.h + b.w * b.h - inter;
  return u > 0 ? inter / u : 0;
};

export const expand = (r: ROI, f: number): ROI => ({
  x: r.x - r.w * f,
  y: r.y - r.h * f,
  w: r.w * (1 + 2 * f),
  h: r.h * (1 + 2 * f),
});

const clampRoi = (r: ROI): ROI => {
  const x = Math.max(0, Math.min(1, r.x));
  const y = Math.max(0, Math.min(1, r.y));
  return { x, y, w: Math.max(0.01, Math.min(1 - x, r.w)), h: Math.max(0.01, Math.min(1 - y, r.h)) };
};

const center = (r: ROI) => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2 });
const inside = (px: number, py: number, r: ROI) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
const area = (r: ROI) => Math.max(0, r.w) * Math.max(0, r.h);
const interArea = (a: ROI, b: ROI) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Non-maximum suppression per label. The full frame, the HD tiles and the
 * table zooms see the same objects, so without this one guest is counted
 * two or three times.
 */
export function dedupeDetections(dets: Detection[], iouThr = 0.6, containThr = 0.75): Detection[] {
  const kept: Detection[] = [];
  // A tile often returns only the upper body of a guest the full frame saw
  // whole: one box inside the other, same top edge, similar width. Two
  // different people who overlap (a waiter passing a seated guest) differ in
  // top edge or width, and must both survive.
  const sameObject = (k: Detection, d: Detection) => {
    if (iou(k, d) > iouThr) return true;
    if (interArea(k, d) / Math.max(1e-9, Math.min(area(k), area(d))) <= containThr) return false;
    const widthRatio = Math.min(k.w, d.w) / Math.max(k.w, d.w);
    const topGap = Math.abs(k.y - d.y) / Math.max(k.h, d.h);
    return widthRatio > 0.7 && topGap < 0.15;
  };
  for (const d of [...dets].sort((a, b) => b.score - a.score)) {
    const dup = kept.some((k) => k.label === d.label && sameObject(k, d));
    if (!dup) kept.push(d);
  }
  return kept;
}

/** Upright things: from an elevated camera never much wider than tall. */
const UPRIGHT = new Set(["cup", "wine glass", "bottle"]);

/**
 * Shape check in PIXELS (normalised boxes distort the aspect by the frame's
 * 16:9). A "cup" 41x17 px on the clip was the edge of a menu: a cup or glass
 * seen from above is about as wide as it is tall, or taller.
 */
export function plausibleShape(label: string, wPx: number, hPx: number): boolean {
  return !(UPRIGHT.has(label) && wPx > hPx * 1.8);
}

/** Tableware must sit on the table and be table-sized or smaller. */
export function isPlausibleTableware(d: Detection, roi: ROI, cutlery = false): boolean {
  if (!TABLEWARE.has(d.label) || (!cutlery && CUTLERY.has(d.label))) return false;
  const c = center(d);
  return inside(c.cx, c.cy, roi) && area(d) <= area(roi) * MAX_WARE_TABLE_SHARE;
}

/**
 * Assign every person to at most ONE table: the one whose seating perimeter
 * overlaps the person's upper body (where a seated guest meets the table)
 * the most. Previously a guest between two tables was counted at both, and a
 * waiter walking past counted at every table they overlapped.
 */
export function assignPersons(tables: { id: string; roi: ROI }[], persons: Detection[]): Map<string, Detection[]> {
  const out = new Map<string, Detection[]>(tables.map((t) => [t.id, []]));
  for (const p of persons) {
    const upper: ROI = { x: p.x, y: p.y, w: p.w, h: p.h * 0.5 };
    const uc = center(upper);
    let best: { id: string; score: number } | null = null;
    for (const t of tables) {
      const perimeter = expand(t.roi, 0.35);
      const frac = interArea(upper, perimeter) / Math.max(1e-9, area(upper));
      if (frac <= 0.3 && !inside(uc.cx, uc.cy, perimeter)) continue;
      const tc = center(t.roi);
      const score = frac - 0.5 * Math.hypot(tc.cx - uc.cx, tc.cy - uc.cy);
      if (!best || score > best.score) best = { id: t.id, score };
    }
    if (!best) {
      // Seated on the far side, facing the camera: the table hides the lower
      // body, so the box ends on the table's far half (inside it, not on its
      // edge: someone at the table behind ends there) and sits over it.
      const bottom = p.y + p.h;
      for (const t of tables) {
        if (bottom < t.roi.y + t.roi.h * 0.1 || bottom > t.roi.y + t.roi.h * 0.6) continue;
        const over = (Math.min(p.x + p.w, t.roi.x + t.roi.w) - Math.max(p.x, t.roi.x)) / Math.max(1e-9, p.w);
        if (over < 0.3) continue;
        if (!best || over > best.score) best = { id: t.id, score: over };
      }
    }
    if (best) out.get(best.id)!.push(p);
  }
  return out;
}

/** Tiny grayscale signature, used to tell a still frame from a moving one. */
function frameSignature(src: HTMLCanvasElement): Float32Array {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  const sig = new Float32Array(256);
  for (let i = 0; i < 256; i++) sig[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return sig;
}
const signatureDiff = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
};

type Frame = HTMLVideoElement | HTMLCanvasElement;
const frameSize = (f: Frame) =>
  f instanceof HTMLVideoElement ? { w: f.videoWidth, h: f.videoHeight } : { w: f.width, h: f.height };

let regionCanvas: HTMLCanvasElement | null = null;
let plateCanvas: HTMLCanvasElement | null = null;
const canvas = (which: "region" | "plate") => {
  if (which === "region") return (regionCanvas ??= document.createElement("canvas"));
  return (plateCanvas ??= document.createElement("canvas"));
};

/**
 * Run COCO-SSD on a region of the frame, resampled so its long side is
 * `targetLong` px. Returns detections normalised to the FULL frame.
 */
export async function detectRegion(
  model: CocoModel,
  frame: Frame,
  region: ROI,
  targetLong: number,
  source: Detection["source"],
  maxBoxes = 30,
  minScore = 0.35,
): Promise<{ dets: Detection[]; scale: number; crop: HTMLCanvasElement }> {
  const { w: FW, h: FH } = frameSize(frame);
  const sx = region.x * FW, sy = region.y * FH, sw = region.w * FW, sh = region.h * FH;
  const scale = targetLong / Math.max(sw, sh);
  const c = canvas("region");
  c.width = Math.max(1, Math.round(sw * scale));
  c.height = Math.max(1, Math.round(sh * scale));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(frame, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const preds = (await model.detect(c, maxBoxes, minScore)).filter((p) => plausibleShape(p.class, p.bbox[2], p.bbox[3]));
  const dets = preds.map((p) => ({
    label: p.class,
    score: p.score,
    x: (sx + p.bbox[0] / scale) / FW,
    y: (sy + p.bbox[1] / scale) / FH,
    w: p.bbox[2] / scale / FW,
    h: p.bbox[3] / scale / FH,
    source,
  }));
  return { dets, scale, crop: c };
}

// ---------------------------------------------------------------------------
// Multi-tile 2x2 HD auto-scan + table zone clustering
// ---------------------------------------------------------------------------
const TILES: ROI[] = [
  { x: 0, y: 0, w: 0.6, h: 0.6 },
  { x: 0.4, y: 0, w: 0.6, h: 0.6 },
  { x: 0, y: 0.4, w: 0.6, h: 0.6 },
  { x: 0.4, y: 0.4, w: 0.6, h: 0.6 },
];

export interface ScanResult {
  zones: ROI[];
  raw: Detection[];
  passes: number;
}

export async function autoScanTables(
  model: CocoModel | null,
  video: HTMLVideoElement,
  opts: { frames?: number; onProgress?: (p: number, label: string) => void } = {},
): Promise<ScanResult> {
  const frames = opts.frames ?? 4;
  const raw: Detection[] = [];
  const snap = document.createElement("canvas");
  let passes = 0;
  let distinct = 0;
  let prevSig: Float32Array | null = null;
  for (let f = 0; f < frames; f++) {
    await new Promise((r) => setTimeout(r, f === 0 ? 0 : 280));
    const { w, h } = frameSize(video);
    if (!w || !h) continue;
    // Freeze one frame so all 5 passes see identical pixels.
    snap.width = w;
    snap.height = h;
    snap.getContext("2d")!.drawImage(video, 0, 0, w, h);
    // A frame that is (nearly) identical to the previous one is not new
    // evidence: re-detecting it would make one false positive look confirmed.
    const sig = frameSignature(snap);
    if (prevSig && signatureDiff(sig, prevSig) < 1.5) continue;
    prevSig = sig;
    distinct++;
    if (model) {
      opts.onProgress?.((f * 5) / (frames * 5), `Frame ${f + 1}/${frames}: full-frame pass`);
      raw.push(...(await detectRegion(model, snap, { x: 0, y: 0, w: 1, h: 1 }, 960, "coco", 40, 0.3)).dets);
      passes++;
      for (let t = 0; t < TILES.length; t++) {
        opts.onProgress?.((f * 5 + t + 1) / (frames * 5), `Frame ${f + 1}/${frames}: HD tile ${t + 1}/4`);
        raw.push(...(await detectRegion(model, snap, TILES[t], 1280, "zoom", 40, 0.3)).dets);
        passes++;
      }
    }
  }
  opts.onProgress?.(1, "Clustering table zones");
  return { zones: clusterTableZones(raw.filter((d) => SCAN_LABELS.has(d.label)), Math.max(1, distinct)), raw, passes };
}

/** Exported for testing. Greedy merge of table boxes + clustering of orphan chairs/tableware. */
export function clusterTableZones(dets: Detection[], frames: number): ROI[] {
  // 1. Dining tables: merge overlapping boxes across frames/tiles.
  const tables: { roi: ROI; n: number }[] = [];
  for (const d of dets.filter((x) => x.label === "dining table").sort((a, b) => b.score - a.score)) {
    const hit = tables.find((t) => iou(t.roi, d) > 0.3);
    if (hit) {
      const k = hit.n;
      hit.roi = {
        x: (hit.roi.x * k + d.x) / (k + 1),
        y: (hit.roi.y * k + d.y) / (k + 1),
        w: (hit.roi.w * k + d.w) / (k + 1),
        h: (hit.roi.h * k + d.h) / (k + 1),
      };
      hit.n++;
    } else tables.push({ roi: { x: d.x, y: d.y, w: d.w, h: d.h }, n: 1 });
  }
  const minSupport = frames >= 3 ? 2 : 1;
  const zones: ROI[] = tables.filter((t) => t.n >= minSupport && t.roi.w < 0.7 && t.roi.h < 0.7).map((t) => t.roi);

  // 2. Orphan chairs / tableware (wide-angle CCTV often misses the table itself).
  const orphans = dets.filter(
    (d) =>
      d.label !== "dining table" &&
      !(TABLEWARE.has(d.label) && area(d) > 0.02) && // a "bowl" 2% of the frame is a lamp or a sofa, not a bowl
      !zones.some((z) => inside(d.x + d.w / 2, d.y + d.h / 2, expand(z, 0.25))),
  );
  const clusters: Detection[][] = [];
  for (const d of orphans) {
    const c = center(d);
    const hit = clusters.find((cl) => cl.some((o) => Math.hypot(center(o).cx - c.cx, center(o).cy - c.cy) < 0.1));
    if (hit) hit.push(d);
    else clusters.push([d]);
  }
  for (const cl of clusters) {
    const ware = cl.filter((d) => TABLEWARE.has(d.label)).length;
    const chairs = cl.filter((d) => d.label === "chair").length;
    if (!((ware >= 1 && cl.length >= 2 * Math.min(frames, 2)) || chairs >= 3)) continue;
    const x1 = Math.min(...cl.map((d) => d.x)), y1 = Math.min(...cl.map((d) => d.y));
    const x2 = Math.max(...cl.map((d) => d.x + d.w)), y2 = Math.max(...cl.map((d) => d.y + d.h));
    const r = expand({ x: x1, y: y1, w: Math.max(0.06, x2 - x1), h: Math.max(0.06, y2 - y1) }, 0.12);
    if (!zones.some((z) => iou(z, r) > 0.25)) zones.push(r);
  }

  // 3. Order like a floor plan: row-major.
  return zones
    .map(clampRoi)
    .sort((a, b) => (Math.abs(a.y - b.y) > 0.12 ? a.y - b.y : a.x - b.x))
    .slice(0, 12);
}

// ---------------------------------------------------------------------------
// Per-table optical ROI zoom + Tabletop Surface Analyzer
// ---------------------------------------------------------------------------
export interface ZoomResult {
  dets: Detection[];
  zoom: number;
  plate: PlateResult;
  t: number;
  /** zoneKey() of the outline this crop was taken from; a moved zone ignores old crops. */
  key?: string;
  /** Set once this crop has been used to learn the empty-table baseline (learn once per crop, not once per loop). */
  baselineUsed?: boolean;
  /** The surface analyzer found its circle in the same place as on the previous crop of this zone. */
  plateStable?: boolean;
}

/** Label used when the table-top classifier sees food or drinks on a table. */
export const SCENE_LABEL = "food or drink";

/** One table-top classifier verdict (tableClassifier.ts): margin above 0 = food or drinks. */
export interface SceneResult {
  score: number;
  /** When the crop was taken. */
  t: number;
  /** zoneKey() of the outline the crop was taken from. */
  key: string;
  /** Already counted as a fresh sighting by the smoother. */
  counted?: boolean;
}

export async function zoomInspect(model: CocoModel | null, frame: Frame, roi: ROI, wareMinScore = ZOOM_WARE_MIN_SCORE): Promise<ZoomResult> {
  const { w: FW, h: FH } = frameSize(frame);
  const region = clampRoi(expand(roi, 0.06));
  const longPx = Math.max(region.w * FW, region.h * FH);
  // Native-resolution crop, upscaled 2-8x (bounded so the tensor stays ~1024 px).
  const zoom = Math.max(2, Math.min(8, 1024 / longPx));
  let dets: Detection[] = [];
  if (model) {
    // Two scales: SSD anchors suit different object sizes, and on real CCTV a
    // cup found at 300 px can vanish at 1024 px (and the other way round).
    const near = (await detectRegion(model, frame, region, longPx * zoom, "zoom", 30, wareMinScore)).dets;
    const far = (await detectRegion(model, frame, region, Math.max(longPx * 2, 300), "zoom", 30, wareMinScore)).dets;
    dets = dedupeDetections(near.concat(far).filter((d) => TABLEWARE.has(d.label)));
  }
  // Surface analyzer on the centre 60% of the table ROI, at 96x96.
  const pc = canvas("plate");
  pc.width = pc.height = 96;
  const pctx = pc.getContext("2d", { willReadFrequently: true })!;
  pctx.imageSmoothingQuality = "high";
  pctx.drawImage(
    frame,
    (roi.x + roi.w * 0.2) * FW,
    (roi.y + roi.h * 0.2) * FH,
    roi.w * 0.6 * FW,
    roi.h * 0.6 * FH,
    0,
    0,
    96,
    96,
  );
  const plate = analyzePlate(pctx.getImageData(0, 0, 96, 96));
  return { dets, zoom, plate, t: performance.now() };
}

// ---------------------------------------------------------------------------
// Detections → per-table observations
// ---------------------------------------------------------------------------
export function observeTables(
  tables: TableState[],
  frameDets: Detection[],
  zooms: Map<string, ZoomResult>,
  baselines: Map<string, number>,
  now = performance.now(),
  freshMs = 4000,
  stillPersons?: Set<Detection>,
  scenes?: Map<string, SceneResult>,
  sceneFreshMs = 8000,
  live?: LiveVisionOptions | null,
): Record<string, TableObservation> {
  const personMin = live?.large ?? PERSON_MIN_SCORE;
  const chairs = live ? frameDets.filter((d) => groupOf(d.label) === "chair" && d.score >= personMin) : [];
  const persons = frameDets.filter(
    (d) =>
      d.label === "person" &&
      d.score >= personMin &&
      // Seated: still, or (live camera) sitting on a chair even while moving about.
      (!stillPersons || stillPersons.has(d) || onChair(d, chairs)),
  );
  const seated = assignPersons(tables, persons);
  const cutlery = live?.cutlery ?? false;
  const out: Record<string, TableObservation> = {};
  for (const t of tables) {
    const personCount = seated.get(t.id)?.length ?? 0;
    const key = zoneKey(t);
    const z0 = zooms.get(t.id);
    // A crop taken before the zone was moved or resized describes another spot.
    const z = z0 && (z0.key === undefined || z0.key === key) ? z0 : undefined;
    const fresh = z && now - z.t < freshMs;
    const labels = new Set<string>();
    // Every utensil and dish on this table (cutlery included: it is counted
    // even when it does not count as "used"), for the live camera's counts.
    const items: Detection[] = [];
    if (fresh)
      for (const d of z!.dets) {
        if (isPlausibleTableware(d, expand(t.roi, 0.06), cutlery)) labels.add(d.label);
        if (live && d.score >= live.small && isPlausibleTableware(d, expand(t.roi, 0.06), true)) items.push(d);
      }
    for (const d of frameDets) {
      if (live && d.score < (isSmall(d.label) ? live.small : live.large)) continue;
      if (isPlausibleTableware(d, t.roi, cutlery)) labels.add(d.label);
      if (live && isPlausibleTableware(d, t.roi, true)) items.push(d);
    }
    const plateScore = fresh ? z!.plate.score : t.lastObs?.plateScore ?? 0;
    const base = baselines.get(key) ?? null;
    const platePos = fresh ? z!.plateStable !== false && isPlatePositive(plateScore, base, z!.plate.circleScore) : false;
    if (platePos) labels.add("plate");
    const sc = scenes?.get(t.id);
    if (sc && sc.key === key && now - sc.t < sceneFreshMs && sc.score > 0) labels.add(SCENE_LABEL);
    // Learn the empty-surface baseline only while the table is idle and clean.
    if (fresh && !z!.baselineUsed && t.status === "AVAILABLE" && personCount === 0 && labels.size === 0 && plateScore < 0.5) {
      baselines.set(key, base === null ? plateScore : base * 0.85 + plateScore * 0.15);
      z!.baselineUsed = true;
    }
    out[t.id] = {
      personPresent: personCount > 0,
      personCount,
      tablewarePresent: labels.size > 0,
      tablewareLabels: [...labels],
      plateScore,
    };
    if (live) {
      const unique = dedupeDetections(items, 0.4, 0.8);
      const perimeter = expand(t.roi, 0.35);
      out[t.id].counts = {
        utensils: unique.filter((d) => UTENSILS.has(d.label)).length,
        // A plate or a "food or drink" verdict has no box of its own: one dish.
        food: unique.filter((d) => FOOD.has(d.label)).length || (labels.has("plate") || labels.has(SCENE_LABEL) ? 1 : 0),
        chairs: chairs.filter((c) => inside(center(c).cx, center(c).cy, perimeter)).length,
      };
    }
  }
  return out;
}

/** The person's lower body is on a chair (they sit, even if they lean or gesture). */
export function onChair(p: Detection, chairs: Detection[]): boolean {
  if (!chairs.length) return false;
  const lower: ROI = { x: p.x, y: p.y + p.h * 0.4, w: p.w, h: p.h * 0.6 };
  return chairs.some((c) => interArea(lower, c) / Math.max(1e-9, area(c)) >= 0.3);
}

// ---------------------------------------------------------------------------
// Inference loop
// ---------------------------------------------------------------------------
export interface PipelineDeps {
  getModel: () => CocoModel | null;
  /** The table-top classifier, once loaded (null until then, or if it failed to load). */
  getClassifier?: () => TableClassifier | null;
  /** The RT-DETR person detector, once loaded. */
  getPersonDetector?: () => PersonDetector | null;
  getTables: () => TableState[];
  onObservations: (obs: Record<string, TableObservation>) => void;
  onStats: (s: { inferenceMs: number; loopFps: number; lastZoomTable: string | null; lastZoomFactor: number }) => void;
  /** The video jumped backwards (a looped clip restarted): evidence was reset, the tables should be too. */
  onSceneJump?: () => void;
  /**
   * Brightness gain applied when the frame is copied, before any detector
   * sees it (e.g. 1.8 for a dark live camera). 1 or absent: as it is.
   */
  getFrameGain?: () => number;
  /** The loop runs at most once per this many ms (Lite mode on phones). */
  getMinLoopMs?: () => number;
  /**
   * Live camera settings: per-group confidence, cutlery as evidence, chair
   * seating, RT-DETR's tables/chairs/utensils/food. null or absent: the
   * Demo CCTV's tuned behaviour, unchanged.
   */
  getLive?: () => LiveVisionOptions | null;
}

export class VisionPipeline {
  /** What the overlay draws: deduped guests (tableId set when assigned) + accepted tableware. */
  detections: Detection[] = [];
  zooms = new Map<string, ZoomResult>();
  baselines = new Map<string, number>();
  /** Latest pass of each HD tile, with the persons that were still when it ran. */
  private tiles = new Map<number, { dets: Detection[]; still: Set<Detection>; t: number }>();
  /** Per table: recent guest counts, to bridge one-frame detector dropouts. */
  private personHist = new Map<string, { t: number; n: number }[]>();
  /** Per table and label: times the label was seen, to confirm before trusting it. */
  private wareHits = new Map<string, Map<string, number[]>>();
  private running = false;
  private rr = 0;
  private tileRr = 0;
  private tracker = new MotionTracker();
  private still = new Set<Detection>();
  private fps = 0;
  /** Bumped by resetEvidence(): results of a loop that straddled a reset are thrown away. */
  private epoch = 0;
  private lastVideoT: number | null = null;
  private frameCanvas: HTMLCanvasElement | null = null;

  /** Pretend the loop runs at this rate (the scorecard steps through a clip at a fixed rate). */
  fixedFps: number | null = null;
  /** Scorecard only: start a table-top classification every this many ms of clip time, and wait for it. */
  sceneEveryMs: number | null = null;
  /** Latest table-top classifier verdict per table. */
  scenes = new Map<string, SceneResult>();
  private sceneRr = 0;
  private lastSceneAt = -Infinity;
  /** Measured time of one classification (ms). */
  private sceneMs: number | null = null;
  /** Scorecard only: start an RT-DETR person pass every this many ms of clip time, and wait for it. */
  preciseEveryMs: number | null = null;
  /** Latest RT-DETR pass: its people, which of them are still, its other objects (live camera), when the frame was taken. */
  private precise: { dets: Detection[]; still: Set<Detection>; objects: Detection[]; counted: boolean; t: number } | null = null;
  /** Per table: recent utensil / food counts, so one missed frame does not drop them. */
  private countHist = new Map<string, { t: number; utensils: number; food: number; chairs: number }[]>();
  /** Live camera overlay: every detection worth drawing, grouped, with the table it belongs to. */
  liveDetections: Detection[] = [];
  private preciseTracker = new MotionTracker();
  private lastPreciseAt = -Infinity;
  private preciseMs: number | null = null;

  constructor(private video: HTMLVideoElement | null, private deps: PipelineDeps) {}

  start() {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop() {
    this.running = false;
  }

  /** Forget cached tile and zoom detections (the scene jumped, e.g. a looped clip). */
  resetEvidence() {
    this.tiles.clear();
    this.zooms.clear();
    this.scenes.clear();
    this.precise = null;
    this.preciseTracker.clear();
    this.personHist.clear();
    this.wareHits.clear();
    this.countHist.clear();
    this.tracker.clear();
    this.detections = [];
    this.liveDetections = [];
    this.epoch++;
  }

  /**
   * Copy the current video frame once. Every pass of a loop (full frame, HD
   * tile, table zoom, plate analyzer) then sees the same instant; reading the
   * live <video> per pass mixed frames ~100 ms apart, so one walking person
   * could be two boxes that never merge.
   */
  private grab(v: HTMLVideoElement): HTMLCanvasElement {
    const c = (this.frameCanvas ??= document.createElement("canvas"));
    if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
      c.width = v.videoWidth;
      c.height = v.videoHeight;
    }
    const ctx = c.getContext("2d")!;
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    // Low light: brighten the copy every detector reads by adding the frame
    // onto itself ("lighter" = additive), which every browser supports
    // (canvas filters are missing on older Safari).
    let extra = (this.deps.getFrameGain?.() ?? 1) - 1;
    if (extra > 0.02) {
      ctx.globalCompositeOperation = "lighter";
      while (extra > 0.02) {
        ctx.globalAlpha = Math.min(1, extra);
        ctx.drawImage(v, 0, 0, c.width, c.height);
        extra -= 1;
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
    return c;
  }

  /**
   * Video evidence over time. A guest count is the highest in the last
   * PERSON_HOLD_MS (the detector drops a seated guest for a frame now and
   * then). A tableware label counts once it was seen in at least two passes
   * within WARE_CONFIRM_MS, then stays until WARE_HOLD_MS after its last
   * sighting: one stray low-confidence hit never changes a table.
   */
  private smooth(
    raw: Record<string, TableObservation>,
    fresh: Map<string, Set<string>>,
    now: number,
    zoomCycleMs: number,
    sceneCycleMs = zoomCycleMs,
  ): Record<string, TableObservation> {
    // On a slow device a table is zoomed only every few seconds: the windows
    // stretch with the zoom cycle so its tableware does not blink on and off.
    // The table-top classifier visits each table on its own, slower cycle.
    const windows = (label: string) => {
      const cycle = label === SCENE_LABEL ? sceneCycleMs : zoomCycleMs;
      return { confirmMs: Math.max(WARE_CONFIRM_MS, cycle * 2.2), holdMs: Math.max(WARE_HOLD_MS, cycle * 1.5) };
    };
    const out: Record<string, TableObservation> = {};
    for (const [id, o] of Object.entries(raw)) {
      const hist = (this.personHist.get(id) ?? []).filter((h) => now - h.t <= Math.max(PERSON_HOLD_MS, COUNT_WINDOW_MS));
      hist.push({ t: now, n: o.personCount });
      this.personHist.set(id, hist);
      // Present if seen at all in the last PERSON_HOLD_MS (bridges dropouts).
      // How many: the 70th percentile of the non-zero counts, so a frame where
      // one guest was boxed twice does not raise the party size.
      const present = hist.some((h) => h.n > 0 && now - h.t <= PERSON_HOLD_MS);
      const counts = hist.filter((h) => h.n > 0).map((h) => h.n).sort((a, b) => a - b);
      const personCount = present && counts.length ? counts[Math.min(counts.length - 1, Math.floor(counts.length * 0.7))] : 0;

      const hits = this.wareHits.get(id) ?? new Map<string, number[]>();
      for (const label of fresh.get(id) ?? []) hits.set(label, [...(hits.get(label) ?? []), now]);
      const confirmed: string[] = [];
      for (const [label, times] of hits) {
        const { confirmMs, holdMs } = windows(label);
        const recent = times.filter((x) => now - x <= Math.max(confirmMs, holdMs));
        if (!recent.length) {
          hits.delete(label);
          continue;
        }
        hits.set(label, recent);
        const inWindow = recent.filter((x) => now - x <= confirmMs).length;
        if (inWindow >= 2 && now - recent[recent.length - 1] <= holdMs) confirmed.push(label);
      }
      this.wareHits.set(id, hits);
      let itemCounts = o.counts;
      if (itemCounts) {
        // Highest count over the hold window: a cup the detector misses for a
        // frame is still on the table.
        const holdMs = Math.max(WARE_HOLD_MS, zoomCycleMs * 1.5);
        const ch = (this.countHist.get(id) ?? []).filter((h) => now - h.t <= holdMs);
        ch.push({ t: now, ...itemCounts });
        this.countHist.set(id, ch);
        itemCounts = {
          utensils: Math.max(...ch.map((h) => h.utensils)),
          food: Math.max(...ch.map((h) => h.food)),
          chairs: Math.max(...ch.map((h) => h.chairs)),
        };
      }
      out[id] = {
        ...o,
        counts: itemCounts,
        personCount,
        personPresent: personCount > 0,
        tablewareLabels: confirmed,
        tablewarePresent: confirmed.length > 0,
      };
    }
    return out;
  }

  /**
   * One pass over one frame: full frame + one HD tile + one table zoom,
   * tracking and smoothing. The live loop calls it with the wall clock; the
   * accuracy scorecard calls it frame by frame with the clip's own time, so
   * its runs are repeatable.
   */
  async step(
    frame: HTMLCanvasElement,
    tables: TableState[],
    at?: number,
  ): Promise<{
    obs: Record<string, TableObservation>;
    frameDets: Detection[];
    still: Set<Detection>;
    now: number;
    freshMs: number;
    zoomTable: TableState | null;
    zoomFactor: number;
  }> {
    const model = this.deps.getModel();
    const live = this.deps.getLive?.() ?? null;
    const personMin = live?.large ?? PERSON_MIN_SCORE;
    // Live camera: small things (utensils, food) may be found at a lower
    // confidence than people and furniture.
    const passMin = live ? Math.min(live.large, live.small) : PERSON_MIN_SCORE;
    const keep = (d: Detection) => !live || d.score >= (isSmall(d.label) ? live.small : live.large);
    let fullDets: Detection[] = [];
    let tileDetsNow: Detection[] = [];
    let ti = -1;
    if (model) {
      fullDets = (await detectRegion(model, frame, { x: 0, y: 0, w: 1, h: 1 }, 800, "coco", 30, passMin)).dets.filter(keep);
      // One 2x2 HD tile per loop: small, distant guests that the
      // downscaled full frame misses are found here.
      ti = this.tileRr++ % TILES.length;
      tileDetsNow = (await detectRegion(model, frame, TILES[ti], 1280, "coco", 40, passMin)).dets.filter(keep);
    }
    let zoomTable: TableState | null = null;
    let zoomFactor = 0;
    let zoomNow: ZoomResult | null = null;
    if (tables.length) {
      zoomTable = tables[this.rr++ % tables.length];
      // The zoom pass looks inside a known table, where cups are expected: a
      // little below the small-object threshold (0.15 at the default 0.25).
      const z = await zoomInspect(model, frame, zoomTable.roi, live ? Math.max(0.1, live.small - 0.1) : ZOOM_WARE_MIN_SCORE);
      if (at !== undefined) z.t = at;
      z.key = zoneKey(zoomTable);
      const prev = this.zooms.get(zoomTable.id);
      z.plateStable = prev?.key === z.key && sameCircle(prev.plate.circle, z.plate.circle);
      z.dets.forEach((d) => (d.tableId = zoomTable!.id));
      this.zooms.set(zoomTable.id, z);
      zoomFactor = z.zoom;
      zoomNow = z;
    }
    // Drop zoom caches for tables that no longer exist.
    for (const id of this.zooms.keys()) if (!tables.some((t) => t.id === id)) this.zooms.delete(id);
    const now = at ?? performance.now();
    const loopMs = this.fixedFps ? 1000 / this.fixedFps : this.fps > 0 ? 1000 / this.fps : 250;
    // A zoom result stays valid for ~2.5 round-robin cycles, so cleared
    // tableware stops counting soon after the next visit.
    const zoomCycleMs = Math.max(1, tables.length) * loopMs;
    const freshMs = Math.min(4000, Math.max(800, Math.max(zoomCycleMs, TILES.length * loopMs) * 2.5));

    // Table-top classifier: one table at a time, in a worker. Live, a new
    // crop starts whenever the previous one is done and the loop does not
    // wait; the scorecard waits, at the classifier's measured pace.
    const classifier = this.deps.getClassifier?.();
    if (classifier && tables.length) {
      const due = this.sceneEveryMs !== null ? now - this.lastSceneAt >= this.sceneEveryMs : !classifier.busy;
      if (due) {
        const tb = tables[this.sceneRr++ % tables.length];
        const key = zoneKey(tb);
        const epoch = this.epoch;
        const startedAt = performance.now();
        this.lastSceneAt = now;
        const job = classifier
          .classify(frame, tb.roi)
          .then((score) => {
            if (epoch !== this.epoch) return;
            this.scenes.set(tb.id, { score, t: now, key });
            const took = performance.now() - startedAt;
            this.sceneMs = this.sceneMs ? this.sceneMs * 0.8 + took * 0.2 : took;
          })
          .catch(() => {});
        if (this.sceneEveryMs !== null) await job;
      }
    }
    for (const id of this.scenes.keys()) if (!tables.some((t) => t.id === id)) this.scenes.delete(id);

    // RT-DETR people, at the detector's own pace (same scheme as above).
    const detector = this.deps.getPersonDetector?.();
    if (detector) {
      const due = this.preciseEveryMs !== null ? now - this.lastPreciseAt >= this.preciseEveryMs : !detector.busy;
      if (due) {
        const epoch = this.epoch;
        const startedAt = performance.now();
        this.lastPreciseAt = now;
        // Live camera: one RT-DETR pass gives people AND tables, chairs,
        // utensils and food (same cost); the demo keeps its people-only pass.
        const job = (live ? detector.detectAll(frame) : detector.detect(frame))
          .then((all) => {
            if (epoch !== this.epoch) return;
            const took = performance.now() - startedAt;
            this.preciseMs = this.preciseMs ? this.preciseMs * 0.8 + took * 0.2 : took;
            this.preciseTracker.setCadence(this.preciseEveryMs ?? this.preciseMs);
            const people = all.filter((d) => d.label === "person" && d.score >= (live ? live.large : 0));
            const objects = live ? dedupeDetections(all.filter((d) => d.label !== "person" && keep(d))) : [];
            this.precise = { dets: dedupeDetections(people), still: new Set(), objects, counted: false, t: now };
            this.precise.still = this.preciseTracker.update(this.precise.dets, now);
          })
          .catch(() => {});
        if (this.preciseEveryMs !== null) await job;
      }
    }
    const sceneCycleMs = Math.max(1, tables.length) * Math.max(loopMs, this.sceneEveryMs ?? this.sceneMs ?? 1000);
    const sceneFreshMs = Math.min(30_000, sceneCycleMs * 2.5);

    // People: only what was seen in THIS loop feeds the motion tracker.
    const freshDets = dedupeDetections(fullDets.concat(tileDetsNow));
    const freshPersons = freshDets.filter((d) => d.label === "person" && d.score >= personMin);
    // A guest found only in one HD tile is seen once per tile cycle: the
    // tracker must remember them at least that long.
    this.tracker.setCadence(TILES.length * loopMs);
    const still = this.tracker.update(freshPersons, now);
    if (ti >= 0) {
      const tileStill = new Set(
        tileDetsNow.filter((d) => d.label === "person" && freshPersons.some((k) => still.has(k) && iou(k, d) > 0.5)),
      );
      this.tiles.set(ti, { dets: tileDetsNow, still: tileStill, t: now });
    }
    // The other tiles' latest pass (at most ~one tile cycle old) keeps the
    // per-loop guest counts consistent. A cached box keeps the "still or
    // walking" verdict it had when it was fresh, and a fresh box of the
    // same object always wins over it, so a walker leaves no seated ghost.
    const tileTtl = Math.min(1500, Math.max(500, TILES.length * loopMs * 1.25));
    const cached: Detection[] = [];
    for (const [i, c] of this.tiles) {
      if (i === ti || now - c.t > tileTtl) continue;
      for (const d of c.dets) {
        if (freshDets.some((f) => f.label === d.label && iou(f, d) > 0.3)) continue;
        cached.push(d);
        if (c.still.has(d)) still.add(d);
      }
    }
    // RT-DETR's latest people fill in the guests COCO-SSD did not find
    // (a COCO-SSD box of the same person wins: it is newer).
    const cadence = this.preciseEveryMs ?? this.preciseMs ?? 1200;
    if (this.precise && now - this.precise.t <= Math.min(6000, Math.max(1500, cadence * 1.5))) {
      for (const d of this.precise.dets) {
        if (freshDets.concat(cached).some((f) => f.label === "person" && iou(f, d) > 0.3)) continue;
        cached.push(d);
        if (this.precise.still.has(d)) still.add(d);
      }
      // Its tables, chairs, cups and dishes fill in what COCO-SSD missed.
      for (const d of this.precise.objects) {
        if (freshDets.concat(cached).some((f) => f.label === d.label && iou(f, d) > 0.3)) continue;
        cached.push(d);
      }
    }
    const preciseNew = !!this.precise && !this.precise.counted;
    if (this.precise) this.precise.counted = true;
    const frameDets = dedupeDetections(freshDets.concat(cached));
    const raw = observeTables(tables, frameDets, this.zooms, this.baselines, now, freshMs, still, this.scenes, sceneFreshMs, live);
    // Tableware sightings that are NEW in this loop (cached tiles and zooms
    // are not re-counted), so confirmation needs two separate passes.
    const fresh = new Map<string, Set<string>>();
    for (const t of tables) {
      const set = new Set<string>();
      const cutlery = live?.cutlery ?? false;
      for (const d of freshDets) if (isPlausibleTableware(d, t.roi, cutlery)) set.add(d.label);
      // A new RT-DETR result is a sighting once, when it arrives.
      if (preciseNew) for (const d of this.precise!.objects) if (isPlausibleTableware(d, t.roi, cutlery)) set.add(d.label);
      if (zoomNow && zoomTable?.id === t.id) {
        for (const d of zoomNow.dets) if (isPlausibleTableware(d, expand(t.roi, 0.06), cutlery)) set.add(d.label);
        if (raw[t.id]?.tablewareLabels.includes("plate")) set.add("plate");
      }
      // A classifier verdict counts as a sighting once, when it arrives.
      const sc = this.scenes.get(t.id);
      if (sc && !sc.counted) {
        sc.counted = true;
        if (sc.score > 0 && sc.key === zoneKey(t)) set.add(SCENE_LABEL);
      }
      fresh.set(t.id, set);
    }
    const obs = this.smooth(raw, fresh, now, zoomCycleMs, sceneCycleMs);
    return { obs, frameDets, still, now, freshMs, zoomTable, zoomFactor };
  }

  private async loop() {
    let last = performance.now();
    while (this.running) {
      const loopStart = performance.now();
      const v = this.video;
      if (!v) return;
      // A paused or ended clip is not analysed: the observations go stale and
      // the floor engine holds every table as it is instead of re-reading one
      // frozen frame as live evidence.
      if (v.readyState >= 2 && v.videoWidth > 0 && !document.hidden && !v.paused && !v.ended) {
        const vt = v.currentTime;
        if (this.lastVideoT !== null && vt + 0.5 < this.lastVideoT) {
          this.resetEvidence();
          this.deps.onSceneJump?.();
        }
        this.lastVideoT = vt;
        const epoch = this.epoch;
        const t0 = performance.now();
        const tables = this.deps.getTables();
        try {
          const frame = this.grab(v);
          const r = await this.step(frame, tables);
          // The clip looped (or the evidence was reset) while this loop ran:
          // its detections belong to the old scene, so they are dropped.
          if (epoch === this.epoch) {
            this.still = r.still;
            this.deps.onObservations(r.obs);
            this.detections = this.overlayDetections(tables, r.frameDets, r.now, r.freshMs, r.obs);
            const live = this.deps.getLive?.() ?? null;
            this.liveDetections = live ? this.liveOverlay(tables, r.frameDets, r.now, r.freshMs, live) : [];
          }
          const dt = r.now - last;
          last = r.now;
          this.fps = this.fps ? this.fps * 0.85 + (1000 / Math.max(1, dt)) * 0.15 : 1000 / Math.max(1, dt);
          this.deps.onStats({
            inferenceMs: r.now - t0,
            loopFps: this.fps,
            lastZoomTable: r.zoomTable?.name ?? null,
            lastZoomFactor: r.zoomFactor,
          });
        } catch (e) {
          console.warn("[vision] frame skipped:", e);
        }
      } else {
        // Paused or hidden: the next loop's duration must not be read as fps.
        last = performance.now();
      }
      // Yield to the UI thread; without a model the analyzer alone runs ~8 Hz.
      const minMs = this.deps.getMinLoopMs?.() ?? 0;
      const spent = performance.now() - loopStart;
      await new Promise((r) => setTimeout(r, Math.max(this.deps.getModel() ? 10 : 120, minMs - spent)));
    }
  }

  /**
   * Live camera overlay: people (with the table they are seated at), tables,
   * chairs, and every utensil and dish found on or near a table zone.
   */
  private liveOverlay(tables: TableState[], frameDets: Detection[], now: number, freshMs: number, live: LiveVisionOptions): Detection[] {
    const chairs = frameDets.filter((d) => groupOf(d.label) === "chair" && d.score >= live.large);
    const persons = frameDets.filter((d) => d.label === "person" && d.score >= live.large);
    const seated = assignPersons(tables, persons.filter((d) => this.still.has(d) || onChair(d, chairs)));
    const owner = new Map<Detection, string>();
    for (const [id, ps] of seated) for (const p of ps) owner.set(p, id);
    const out: Detection[] = persons.map((p) => ({ ...p, tableId: owner.get(p) }));
    for (const d of frameDets) {
      const g = groupOf(d.label);
      if (!g || g === "person" || d.score < (isSmall(d.label) ? live.small : live.large)) continue;
      const t = tables.find((tb) => inside(center(d).cx, center(d).cy, expand(tb.roi, 0.06)));
      out.push({ ...d, tableId: t?.id });
    }
    for (const t of tables) {
      const z = this.zooms.get(t.id);
      if (z && (z.key === undefined || z.key === zoneKey(t)) && now - z.t < freshMs)
        for (const d of z.dets) if (d.score >= live.small && isPlausibleTableware(d, expand(t.roi, 0.06), true)) out.push({ ...d, tableId: t.id });
    }
    return dedupeDetections(out);
  }

  /** Only the evidence the state machine actually used, so the overlay never shows a box that was ignored. */
  private overlayDetections(
    tables: TableState[],
    frameDets: Detection[],
    now: number,
    freshMs: number,
    obs: Record<string, TableObservation>,
  ): Detection[] {
    const persons = frameDets.filter((d) => d.label === "person" && d.score >= PERSON_MIN_SCORE);
    const seated = assignPersons(tables, persons.filter((d) => this.still.has(d)));
    const owner = new Map<Detection, string>();
    for (const [id, ps] of seated) for (const p of ps) owner.set(p, id);
    const out: Detection[] = persons.map((p) => ({ ...p, tableId: owner.get(p) }));
    const ware: Detection[] = [];
    for (const t of tables) {
      const ok = new Set(obs[t.id]?.tablewareLabels ?? []); // only confirmed tableware is drawn
      for (const d of frameDets) if (ok.has(d.label) && isPlausibleTableware(d, t.roi)) ware.push({ ...d, tableId: t.id });
      const z = this.zooms.get(t.id);
      if (z && (z.key === undefined || z.key === zoneKey(t)) && now - z.t < freshMs)
        for (const d of z.dets)
          if (ok.has(d.label) && isPlausibleTableware(d, expand(t.roi, 0.06))) ware.push({ ...d, tableId: t.id });
    }
    return out.concat(dedupeDetections(ware));
  }
}
