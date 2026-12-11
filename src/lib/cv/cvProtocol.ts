// Messages between the main thread (cvClient.ts) and the CV worker (cvWorker.ts).

import type { ROI } from "../types";

/** full: D-FINE-S (accuracy). lite: D-FINE-N (phones, slow devices). */
export type ModelTier = "full" | "lite";
/** A larger D-FINE for the zoomed table crops only (small cups and glasses). */
export type CropModel = "m" | "l";

export interface WorkerDet {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1: whole-frame pass. 2: zoomed table crop. */
  stage: 1 | 2;
}

export interface CropRequest {
  key: string;
  roi: ROI;
}

export type ToWorker =
  | { type: "init"; tier: ModelTier; cropModel?: CropModel | null }
  /** Table tops to sample as 64×64 patches (geometry.quadGrid), sent when zones change. */
  | { type: "tables"; tables: { key: string; grid: Float32Array }[] }
  | { type: "frame"; id: number; bitmap: ImageBitmap; crops: CropRequest[]; gain: number; patches: boolean };

export interface WorkerInfo {
  /** e.g. "D-FINE-S (Apache-2.0)" or "COCO-SSD mobilenet_v2". */
  model: string;
  /** e.g. "Worker · ONNX WebGPU", "Worker · ONNX WASM ×4", "Worker · TF.js WASM". */
  backend: string;
  /** The ONNX model could not load: running the COCO-SSD fallback. */
  fallback: boolean;
}

export type FromWorker =
  | ({ type: "ready" } & WorkerInfo)
  | { type: "progress"; text: string }
  | {
      type: "result";
      id: number;
      dets: WorkerDet[];
      stage1Ms: number;
      stage2Ms: number;
      crops: number;
      patches: { key: string; data: Float32Array }[];
    }
  | { type: "error"; id: number; error: string };
