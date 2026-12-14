// The live camera's detector, off the main thread. It receives a frame as a
// transferred ImageBitmap (closed after use), runs
//   Stage 1: the whole frame (people, tables, chairs, personal items…)
//   Stage 2: zoomed, square crops of a few table tops (+15% margin) for the
//            small things on them (cups, cutlery, bowls, food)
// projects every box back to frame coordinates, removes duplicates with
// class-aware NMS, and samples each table top into a 64×64 luminance patch
// for the surface check. The UI thread only draws.
//
// Model: D-FINE (Apache-2.0, DETR family, COCO 80 classes) on onnxruntime-web,
// WebGPU when available, else multi-threaded WebAssembly (single-threaded
// when the page is not cross-origin isolated). If the ONNX model cannot load,
// COCO-SSD mobilenet_v2 runs here instead on TF.js WebAssembly. Nothing in
// this worker uses WebGL, so it can never take the 3D floor's context away.

/// <reference lib="webworker" />
import { withRetries } from "./readiness";
import * as ort from "onnxruntime-web/webgpu";
import { fetchModel } from "../modelFetch";
import { COCO80 } from "../visionClasses";
import { MIN_SCORE_STAGE1, MIN_SCORE_STAGE2, dropReason, filterDetections } from "./workerFilter";
import type { CropRequest, FromWorker, RawDet, ToWorker, WorkerDet } from "./cvProtocol";

const ORT_VERSION = "1.31.1";
const SIZE = 640;

// Pinned revisions (a model update can never change behaviour silently).
const DFINE = {
  full: {
    name: "D-FINE-S",
    repo: "onnx-community/dfine_s_coco-ONNX",
    rev: "a3cf03147a9b86c78475139115c8ac142577352d",
  },
  lite: {
    name: "D-FINE-N",
    repo: "onnx-community/dfine_n_coco-ONNX",
    rev: "380d2839c327efaf65dd0fe0c2c10ab7fadd5473",
  },
  m: {
    name: "D-FINE-M",
    repo: "onnx-community/dfine_m_coco-ONNX",
    rev: "489756db2825cb068a588fe930af239a656d1fe1",
  },
  l: {
    name: "D-FINE-L",
    repo: "onnx-community/dfine_l_coco-ONNX",
    rev: "e09b218185400510b68d067bbd0c9379d905ffcd",
  },
} as const;
type DfineKey = keyof typeof DFINE;
/**
 * ONNX Runtime's own log level for a session: errors only. Its warnings (e.g.
 * "some nodes were not assigned to the preferred execution provider", normal
 * for WebGPU) are printed with console.error and looked like failures.
 */
const QUIET = 3;
// Downloaded with fetchModel (no referrer: Hugging Face refuses the live site's).
const modelUrl = (tier: DfineKey, file: string) => `https://huggingface.co/${DFINE[tier].repo}/resolve/${DFINE[tier].rev}/onnx/${file}`;

/** Debug passes: candidates down to this score are returned, with the reason each was dropped. */
const DEBUG_FLOOR = 0.05;

interface Detector {
  name: string;
  backend: string;
  fallback: boolean;
  /** Boxes in 0..1 of the 640×640 (or region) input, every COCO class (the caller keeps the ones it uses). */
  run(img: ImageData, minScore: number): Promise<{ label: string; score: number; x: number; y: number; w: number; h: number }[]>;
}

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

// ---------------------------------------------------------------------------
// Detectors
// ---------------------------------------------------------------------------

async function onnxDetector(tier: DfineKey, gpuOnly = false): Promise<Detector> {
  ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
  const cores = (self.navigator as Navigator & { hardwareConcurrency?: number }).hardwareConcurrency ?? 2;
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, cores >> 1)) : 1;
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = "error";

  let session: ort.InferenceSession | null = null;
  let backend = "";
  // Why WebGPU was not used: no adapter, or the model itself failed (a download that broke off reads "Load failed").
  let gpuWhy = "WebGPU unavailable";
  const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) gpuWhy = "WebGPU unavailable (no adapter)";
      if (adapter) {
        // Half-precision weights need the shader-f16 feature; otherwise full precision.
        const file = adapter.features.has("shader-f16") ? "model_fp16.onnx" : "model.onnx";
        post({ type: "progress", text: `Loading ${DFINE[tier].name} (WebGPU)…` });
        session = await ort.InferenceSession.create(await fetchModel(modelUrl(tier, file)), { executionProviders: ["webgpu"], graphOptimizationLevel: "all", logSeverityLevel: QUIET });
        backend = "Worker · ONNX WebGPU";
      }
    } catch (e) {
      gpuWhy = `${DFINE[tier].name} failed on WebGPU: ${e instanceof Error ? e.message : String(e)}`;
      console.warn(`[cv worker] ${gpuWhy}; trying WebAssembly`);
      session = null;
    }
  }
  if (!session) {
    if (gpuOnly) throw new Error(gpuWhy);
    post({ type: "progress", text: `Loading ${DFINE[tier].name} (WebAssembly)…` });
    // Half-precision weights first (half the download); full precision if this browser's WASM build rejects them.
    try {
      session = await ort.InferenceSession.create(await fetchModel(modelUrl(tier, "model_fp16.onnx")), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: QUIET });
    } catch (e) {
      console.warn("[cv worker] fp16 model failed on WebAssembly, trying fp32:", e);
      session = await ort.InferenceSession.create(await fetchModel(modelUrl(tier, "model.onnx")), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: QUIET });
    }
    backend = `Worker · ONNX WASM ×${threads}${self.crossOriginIsolated ? "" : " (not isolated)"}`;
  }
  const s = session;
  const input = s.inputNames[0];
  return {
    name: `${DFINE[tier].name} (Apache-2.0)`,
    backend,
    fallback: false,
    async run(img, minScore) {
      const plane = img.width * img.height;
      const px = img.data;
      const data = new Float32Array(3 * plane);
      for (let i = 0; i < plane; i++) {
        data[i] = px[i * 4] / 255;
        data[plane + i] = px[i * 4 + 1] / 255;
        data[2 * plane + i] = px[i * 4 + 2] / 255;
      }
      const out = await s.run({ [input]: new ort.Tensor("float32", data, [1, 3, img.height, img.width]) });
      const logits = out.logits.data as Float32Array;
      const boxes = out.pred_boxes.data as Float32Array;
      const n = boxes.length / 4;
      const dets: { label: string; score: number; x: number; y: number; w: number; h: number }[] = [];
      for (let q = 0; q < n; q++) {
        let best = -Infinity,
          cls = -1;
        for (let c = 0; c < 80; c++) {
          const v = logits[q * 80 + c];
          if (v > best) {
            best = v;
            cls = c;
          }
        }
        const label = COCO80[cls];
        if (!label) continue;
        const score = 1 / (1 + Math.exp(-best));
        if (score < minScore) continue;
        const cx = boxes[q * 4],
          cy = boxes[q * 4 + 1],
          w = boxes[q * 4 + 2],
          h = boxes[q * 4 + 3];
        const x = Math.max(0, cx - w / 2),
          y = Math.max(0, cy - h / 2);
        dets.push({ label, score, x, y, w: Math.min(1, cx + w / 2) - x, h: Math.min(1, cy + h / 2) - y });
      }
      return dets;
    },
  };
}

async function cocoDetector(): Promise<Detector> {
  post({ type: "progress", text: "Loading COCO-SSD mobilenet_v2 (fallback)…" });
  const tf = await import("@tensorflow/tfjs-core");
  const wasm = await import("@tensorflow/tfjs-backend-wasm");
  await import("@tensorflow/tfjs-converter");
  wasm.setWasmPaths("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/");
  await tf.setBackend("wasm");
  await tf.ready();
  const coco = await import("@tensorflow-models/coco-ssd");
  const model = await coco.load({ base: "mobilenet_v2" });
  return {
    name: "COCO-SSD mobilenet_v2",
    backend: "Worker · TF.js WASM",
    fallback: true,
    async run(img, minScore) {
      const preds = await model.detect(img, 60, minScore);
      return preds.map((p) => ({
          label: p.class,
          score: p.score,
          x: p.bbox[0] / img.width,
          y: p.bbox[1] / img.height,
          w: p.bbox[2] / img.width,
          h: p.bbox[3] / img.height,
        }));
    },
  };
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

let detector: Detector | null = null;
/** Larger model for the table crops (WebGPU only); stage 2 uses `detector` until it is ready. */
let cropDetector: Detector | null = null;
let grids: { key: string; grid: Float32Array }[] = [];
const net = new OffscreenCanvas(SIZE, SIZE);
const netCtx = net.getContext("2d", { willReadFrequently: true })!;
let patchCanvas: OffscreenCanvas | null = null;

/** Draws a region of the frame into the 640×640 input (gain lifts a dark picture). */
function region(bitmap: ImageBitmap, r: { x: number; y: number; w: number; h: number }, gain: number): ImageData {
  netCtx.imageSmoothingEnabled = true;
  netCtx.imageSmoothingQuality = "high";
  netCtx.filter = gain > 1.01 ? `brightness(${gain.toFixed(2)})` : "none";
  netCtx.drawImage(bitmap, r.x * bitmap.width, r.y * bitmap.height, r.w * bitmap.width, r.h * bitmap.height, 0, 0, SIZE, SIZE);
  netCtx.filter = "none";
  return netCtx.getImageData(0, 0, SIZE, SIZE);
}

async function onFrame(m: Extract<ToWorker, { type: "frame" }>) {
  const { bitmap } = m;
  try {
    if (!detector) throw new Error("model not loaded");
    const t0 = performance.now();
    const full = { x: 0, y: 0, w: 1, h: 1 };
    const s1 = await detector.run(region(bitmap, full, m.gain), m.debug ? DEBUG_FLOOR : MIN_SCORE_STAGE1);
    const cands: WorkerDet[] = s1.map((d) => ({ ...d, stage: 1 }));
    const t1 = performance.now();
    for (const c of m.crops as CropRequest[]) {
      const r = c.roi;
      const s2 = await (cropDetector ?? detector).run(region(bitmap, r, m.gain), m.debug ? DEBUG_FLOOR : MIN_SCORE_STAGE2);
      for (const d of s2) cands.push({ label: d.label, score: d.score, x: r.x + d.x * r.w, y: r.y + d.y * r.h, w: d.w * r.w, h: d.h * r.h, stage: 2 });
    }
    const t2 = performance.now();
    // The fallback detector also keeps the people the crops find (workerFilter.ts).
    const fallback = detector.fallback;
    const dets = filterDetections(cands, fallback);
    let raw: RawDet[] | undefined;
    if (m.debug) {
      const kept = new Set(dets);
      raw = cands.map((d) => ({ ...d, verdict: dropReason(d, fallback) ?? (kept.has(d) || dets.some((k) => k.label === d.label && k.x === d.x && k.y === d.y && k.w === d.w && k.h === d.h) ? "kept" : "suppressed by NMS") }));
    }
    const patches = m.patches ? samplePatches(bitmap, m.gain) : [];
    post(
      { type: "result", id: m.id, dets, stage1Ms: t1 - t0, stage2Ms: t2 - t1, crops: m.crops.length, patches, raw },
      patches.map((p) => p.data.buffer),
    );
  } catch (e) {
    post({ type: "error", id: m.id, error: String(e) });
  } finally {
    bitmap.close(); // the frame's memory is released at once
  }
}

/** Each table top, unwarped into a 64×64 luminance patch (bilinear). */
function samplePatches(bitmap: ImageBitmap, gain: number): { key: string; data: Float32Array }[] {
  if (!grids.length) return [];
  const W = Math.min(960, bitmap.width);
  const H = Math.round((W * bitmap.height) / bitmap.width);
  if (!patchCanvas || patchCanvas.width !== W || patchCanvas.height !== H) patchCanvas = new OffscreenCanvas(W, H);
  const ctx = patchCanvas.getContext("2d", { willReadFrequently: true })!;
  ctx.filter = gain > 1.01 ? `brightness(${gain.toFixed(2)})` : "none";
  ctx.drawImage(bitmap, 0, 0, W, H);
  ctx.filter = "none";
  const px = ctx.getImageData(0, 0, W, H).data;
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  };
  return grids.map(({ key, grid }) => {
    const n = grid.length / 2;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const fx = Math.min(W - 1.001, Math.max(0, grid[i * 2] * W - 0.5));
      const fy = Math.min(H - 1.001, Math.max(0, grid[i * 2 + 1] * H - 0.5));
      const x0 = fx | 0,
        y0 = fy | 0,
        ax = fx - x0,
        ay = fy - y0;
      out[i] =
        (1 - ay) * ((1 - ax) * lum(x0, y0) + ax * lum(x0 + 1, y0)) + ay * ((1 - ax) * lum(x0, y0 + 1) + ax * lum(x0 + 1, y0 + 1));
    }
    return { key, data: out };
  });
}

// A dropped connection on a fresh browser must not quietly leave the camera on the COCO-SSD fallback.
const retrying = (what: string) => (i: number, n: number) => post({ type: "progress", text: `Loading the ${what} failed (try ${i} of ${n}); retrying…` });

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "frame") return onFrame(m);
  if (m.type === "tables") {
    grids = m.tables;
    return;
  }
  if (m.type === "init") {
    // Every failed attempt is reported with the model that came up, so a
    // fallback on someone's browser says why (it was only in the console).
    const failures: string[] = [];
    const why = (what: string, e: unknown) => failures.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 240));
    detector = null;
    try {
      detector = await withRetries(() => onnxDetector(m.tier), retrying("detector"));
    } catch (err) {
      why(DFINE[m.tier].name, err);
      console.warn("[cv worker] ONNX model unavailable:", err);
    }
    // D-FINE-S did not load (memory, a blocked download): the smaller D-FINE-N
    // is still far better than COCO-SSD, so it is tried before the fallback.
    if (!detector && m.tier === "full") {
      try {
        detector = await onnxDetector("lite");
      } catch (err) {
        why(DFINE.lite.name, err);
      }
    }
    if (!detector) {
      console.warn("[cv worker] falling back to COCO-SSD:", failures.join(" | "));
      try {
        detector = await cocoDetector();
      } catch (err2) {
        post({ type: "error", id: -1, error: `No detector could load: ${String(err2)} (${failures.join(" | ")})` });
        return;
      }
    }
    // Warm-up: the first inference compiles kernels (WebGPU shaders, WASM paths).
    try {
      await detector.run(new ImageData(SIZE, SIZE), 0.99);
    } catch {
      /* warm-up only */
    }
    // The crop model loads before "ready" so a stepped scorecard is reproducible.
    if (m.cropModel && !detector.fallback && detector.backend.includes("WebGPU")) {
      try {
        cropDetector = await withRetries(() => onnxDetector(m.cropModel!, true), retrying("crop model"));
        await cropDetector.run(new ImageData(SIZE, SIZE), 0.99);
      } catch (err) {
        console.warn("[cv worker] crop model unavailable, crops use the main model:", err);
        cropDetector = null;
      }
    }
    const name = cropDetector ? `${detector.name} + ${cropDetector.name.replace(" (Apache-2.0)", "")} crops` : detector.name;
    post({ type: "ready", model: name, backend: detector.backend, fallback: detector.fallback, ...(failures.length ? { fallbackReason: failures.join(" | ") } : {}) });
  }
};
