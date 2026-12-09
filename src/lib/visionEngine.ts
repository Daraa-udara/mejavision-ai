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
//   observeTables()   – person ↔ seating-perimeter overlap + tableware evidence
//   VisionPipeline    – round-robin inference loop, decoupled from the 60fps overlay

import type { Detection, ROI, TableObservation, TableState } from "./types";
import { analyzePlate, isPlatePositive, type PlateResult } from "./plateAnalyzer";

type CocoModel = import("@tensorflow-models/coco-ssd").ObjectDetection;

export const TABLEWARE = new Set([
  "cup", "bowl", "bottle", "wine glass", "fork", "knife", "spoon",
  "pizza", "sandwich", "cake", "donut", "broccoli", "carrot", "hot dog", "banana", "apple", "orange",
]);
const SCAN_LABELS = new Set(["dining table", "chair", ...TABLEWARE]);

// ---------------------------------------------------------------------------
// Model loading
// ---------------------------------------------------------------------------
let modelPromise: Promise<{ model: CocoModel; backend: string }> | null = null;

export function loadModel(): Promise<{ model: CocoModel; backend: string }> {
  if (!modelPromise) {
    modelPromise = (async () => {
      const tf = await import("@tensorflow/tfjs");
      try {
        await tf.setBackend("webgl");
      } catch {
        /* fall through to whatever tfjs picks */
      }
      await tf.ready();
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
  const preds = await model.detect(c, maxBoxes, minScore);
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
  opts: { frames?: number; gt?: () => Detection[]; onProgress?: (p: number, label: string) => void } = {},
): Promise<ScanResult> {
  const frames = opts.frames ?? 4;
  const raw: Detection[] = [];
  const snap = document.createElement("canvas");
  let passes = 0;
  for (let f = 0; f < frames; f++) {
    await new Promise((r) => setTimeout(r, f === 0 ? 0 : 280));
    const { w, h } = frameSize(video);
    if (!w || !h) continue;
    // Freeze one frame so all 5 passes see identical pixels.
    snap.width = w;
    snap.height = h;
    snap.getContext("2d")!.drawImage(video, 0, 0, w, h);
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
    if (opts.gt) raw.push(...opts.gt());
  }
  opts.onProgress?.(1, "Clustering table zones");
  return { zones: clusterTableZones(raw.filter((d) => SCAN_LABELS.has(d.label)), Math.max(1, frames)), raw, passes };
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
    (d) => d.label !== "dining table" && !zones.some((z) => inside(d.x + d.w / 2, d.y + d.h / 2, expand(z, 0.25))),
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
}

export async function zoomInspect(model: CocoModel | null, frame: Frame, roi: ROI): Promise<ZoomResult> {
  const { w: FW, h: FH } = frameSize(frame);
  const region = clampRoi(expand(roi, 0.06));
  const longPx = Math.max(region.w * FW, region.h * FH);
  // Native-resolution crop, upscaled 6-8x (bounded so the tensor stays ~1024 px).
  const zoom = Math.max(2, Math.min(8, 1024 / longPx));
  let dets: Detection[] = [];
  if (model) {
    dets = (await detectRegion(model, frame, region, longPx * zoom, "zoom", 30, 0.28)).dets.filter(
      (d) => TABLEWARE.has(d.label) || d.label === "person",
    );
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
): Record<string, TableObservation> {
  const persons = frameDets.filter((d) => d.label === "person" && d.score >= 0.4);
  const ware = frameDets.filter((d) => TABLEWARE.has(d.label));
  const out: Record<string, TableObservation> = {};
  for (const t of tables) {
    const perimeter = expand(t.roi, 0.35);
    let personCount = 0;
    for (const p of persons) {
      const ix = Math.max(0, Math.min(p.x + p.w, perimeter.x + perimeter.w) - Math.max(p.x, perimeter.x));
      const iy = Math.max(0, Math.min(p.y + p.h, perimeter.y + perimeter.h) - Math.max(p.y, perimeter.y));
      const frac = (ix * iy) / Math.max(1e-6, p.w * p.h);
      const c = center(p);
      if (frac > 0.3 || inside(c.cx, c.cy, perimeter)) personCount++;
    }
    const z = zooms.get(t.id);
    const fresh = z && now - z.t < freshMs;
    const labels = new Set<string>();
    if (fresh) for (const d of z!.dets) if (TABLEWARE.has(d.label)) labels.add(d.label);
    for (const d of ware) {
      const c = center(d);
      if (inside(c.cx, c.cy, t.roi)) labels.add(d.label);
    }
    const plateScore = fresh ? z!.plate.score : t.lastObs?.plateScore ?? 0;
    const base = baselines.get(t.id) ?? null;
    const platePos = fresh ? isPlatePositive(plateScore, base) : false;
    if (platePos) labels.add("plate");
    // Learn the empty-surface baseline only while the table is idle and clean.
    if (fresh && t.status === "AVAILABLE" && personCount === 0 && labels.size === 0 && plateScore < 0.5) {
      baselines.set(t.id, base === null ? plateScore : base * 0.85 + plateScore * 0.15);
    }
    out[t.id] = {
      personPresent: personCount > 0,
      personCount,
      tablewarePresent: labels.size > 0,
      tablewareLabels: [...labels],
      plateScore,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Inference loop
// ---------------------------------------------------------------------------
export interface PipelineDeps {
  getModel: () => CocoModel | null;
  getTables: () => TableState[];
  gt?: () => Detection[];
  onObservations: (obs: Record<string, TableObservation>) => void;
  onStats: (s: { inferenceMs: number; loopFps: number; lastZoomTable: string | null; lastZoomFactor: number }) => void;
}

export class VisionPipeline {
  detections: Detection[] = [];
  zooms = new Map<string, ZoomResult>();
  baselines = new Map<string, number>();
  private running = false;
  private rr = 0;
  private fps = 0;

  constructor(private video: HTMLVideoElement, private deps: PipelineDeps) {}

  start() {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop() {
    this.running = false;
  }

  private async loop() {
    let last = performance.now();
    while (this.running) {
      const v = this.video;
      if (v.readyState >= 2 && v.videoWidth > 0 && !document.hidden) {
        const t0 = performance.now();
        const model = this.deps.getModel();
        const tables = this.deps.getTables();
        let frameDets: Detection[] = [];
        try {
          if (model) frameDets = (await detectRegion(model, v, { x: 0, y: 0, w: 1, h: 1 }, 800, "coco", 30, 0.4)).dets;
          if (this.deps.gt) frameDets = frameDets.concat(this.deps.gt());
          let zoomTable: TableState | null = null;
          let zoomFactor = 0;
          if (tables.length) {
            zoomTable = tables[this.rr++ % tables.length];
            const z = await zoomInspect(model, v, zoomTable.roi);
            z.dets.forEach((d) => (d.tableId = zoomTable!.id));
            this.zooms.set(zoomTable.id, z);
            zoomFactor = z.zoom;
          }
          // Drop zoom caches for tables that no longer exist.
          for (const id of this.zooms.keys()) if (!tables.some((t) => t.id === id)) this.zooms.delete(id);
          const now = performance.now();
          // A zoom result stays valid for ~2.5 round-robin cycles, so cleared
          // tableware stops counting soon after the next visit.
          const cycleMs = this.fps > 0 ? (tables.length / this.fps) * 1000 : 4000;
          const freshMs = Math.min(4000, Math.max(800, cycleMs * 2.5));
          const zoomDets = [...this.zooms.values()].filter((z) => now - z.t < freshMs).flatMap((z) => z.dets);
          this.detections = frameDets.concat(zoomDets);
          this.deps.onObservations(observeTables(tables, frameDets, this.zooms, this.baselines, now, freshMs));
          const dt = now - last;
          last = now;
          this.fps = this.fps ? this.fps * 0.85 + (1000 / Math.max(1, dt)) * 0.15 : 1000 / Math.max(1, dt);
          this.deps.onStats({
            inferenceMs: now - t0,
            loopFps: this.fps,
            lastZoomTable: zoomTable?.name ?? null,
            lastZoomFactor: zoomFactor,
          });
        } catch (e) {
          console.warn("[vision] frame skipped:", e);
        }
      }
      // Yield to the UI thread; without a model the analyzer alone runs ~8 Hz.
      await new Promise((r) => setTimeout(r, this.deps.getModel() ? 10 : 120));
    }
  }
}
