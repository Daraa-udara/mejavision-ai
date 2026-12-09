// Main-thread handle for one model running in onnx.worker.ts.

export const ORT_VERSION = "1.31.1";
const WASM_PATHS = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

export class OnnxWorker {
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: Record<string, Float32Array>) => void; reject: (e: Error) => void }>();
  /** An inference is running. */
  busy = false;

  private constructor(private worker: Worker) {
    worker.addEventListener("message", (e: MessageEvent) => {
      const m = e.data as { type: string; id: number; result?: Record<string, Float32Array>; error?: string };
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === "result") p.resolve(m.result!);
      else p.reject(new Error(m.error));
    });
  }

  /** Starts a worker and loads the model at `url` into it. */
  static load(url: string): Promise<OnnxWorker> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./onnx.worker.ts", import.meta.url), { type: "module" });
      const onMsg = (e: MessageEvent) => {
        if (e.data?.type === "ready") {
          worker.removeEventListener("message", onMsg);
          resolve(new OnnxWorker(worker));
        } else if (e.data?.type === "error" && e.data.id === -1) {
          worker.removeEventListener("message", onMsg);
          worker.terminate();
          reject(new Error(e.data.error));
        }
      };
      worker.addEventListener("message", onMsg);
      worker.addEventListener("error", (e) => reject(new Error(e.message || "model worker failed")));
      worker.postMessage({ type: "init", url, wasmPaths: WASM_PATHS });
    });
  }

  /** One inference; `input` is transferred to the worker. */
  async run(input: Float32Array, dims: number[], outputs: string[]): Promise<Record<string, Float32Array>> {
    const id = this.nextId++;
    this.busy = true;
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker.postMessage({ type: "run", id, input, dims, outputs }, [input.buffer]);
      });
    } finally {
      this.busy = false;
    }
  }
}
