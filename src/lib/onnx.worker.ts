// Runs one ONNX model (onnxruntime-web, WebAssembly) off the main thread, so
// a slow inference never stalls the video loop or the UI. One worker per
// model: the table classifier and the person detector run in parallel.

/// <reference lib="webworker" />
import * as ort from "onnxruntime-web/wasm";
import { fetchModel } from "./modelFetch";

let session: ort.InferenceSession | null = null;

type In =
  | { type: "init"; url: string; wasmPaths: string }
  | { type: "run"; id: number; input: Float32Array; dims: number[]; outputs: string[] };

self.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      ort.env.wasm.wasmPaths = m.wasmPaths;
      ort.env.wasm.numThreads = 1;
      session = await ort.InferenceSession.create(await fetchModel(m.url), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: 3 /* errors only: its warnings print as console errors */ });
      self.postMessage({ type: "ready" });
    } else if (m.type === "run") {
      if (!session) throw new Error("model not loaded");
      const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", m.input, m.dims) });
      const result: Record<string, Float32Array> = {};
      for (const name of m.outputs) result[name] = Float32Array.from(out[name].data as Float32Array);
      self.postMessage({ type: "result", id: m.id, result }, Object.values(result).map((a) => a.buffer));
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.type === "run" ? m.id : -1, error: String(err) });
  }
};
