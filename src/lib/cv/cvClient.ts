// Main-thread handle for the CV worker: one frame in flight at a time.

import type { CropModel, CropRequest, FromWorker, ModelTier, RawDet, WorkerDet, WorkerInfo } from "./cvProtocol";

export interface FrameResult {
  dets: WorkerDet[];
  stage1Ms: number;
  stage2Ms: number;
  crops: number;
  patches: Map<string, Float32Array>;
  /** Debug passes only: every raw candidate and its verdict. */
  raw?: RawDet[];
}

export class CvClient {
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: FrameResult) => void; reject: (e: Error) => void }>();
  busy = false;

  private constructor(
    private worker: Worker,
    public info: WorkerInfo,
  ) {
    worker.addEventListener("message", (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type !== "result" && m.type !== "error") return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === "error") p.reject(new Error(m.error));
      else p.resolve({ dets: m.dets, stage1Ms: m.stage1Ms, stage2Ms: m.stage2Ms, crops: m.crops, patches: new Map(m.patches.map((x) => [x.key, x.data])), raw: m.raw });
    });
  }

  /** Starts the worker and loads the model (WebGPU → WASM → COCO-SSD fallback). */
  static start(tier: ModelTier, onProgress?: (text: string) => void, cropModel: CropModel | null = null): Promise<CvClient> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./cvWorker.ts", import.meta.url), { type: "module" });
      const onMsg = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === "progress") onProgress?.(m.text);
        else if (m.type === "ready") {
          worker.removeEventListener("message", onMsg);
          resolve(new CvClient(worker, { model: m.model, backend: m.backend, fallback: m.fallback, fallbackReason: m.fallbackReason }));
        } else if (m.type === "error" && m.id === -1) {
          worker.removeEventListener("message", onMsg);
          worker.terminate();
          reject(new Error(m.error));
        }
      };
      worker.addEventListener("message", onMsg);
      worker.addEventListener("error", (e) => reject(new Error(e.message || "CV worker failed to start")));
      worker.postMessage({ type: "init", tier, cropModel });
    });
  }

  setTables(tables: { key: string; grid: Float32Array }[]) {
    this.worker.postMessage({ type: "tables", tables });
  }

  /** One frame; the bitmap is transferred to the worker (and closed there). */
  async infer(bitmap: ImageBitmap, crops: CropRequest[], gain: number, patches: boolean, debug = false): Promise<FrameResult> {
    const id = this.nextId++;
    this.busy = true;
    try {
      return await new Promise<FrameResult>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker.postMessage({ type: "frame", id, bitmap, crops, gain, patches, debug }, [bitmap]);
      });
    } finally {
      this.busy = false;
    }
  }

  terminate() {
    for (const p of this.pending.values()) p.reject(new Error("stopped"));
    this.pending.clear();
    this.worker.terminate();
  }
}
