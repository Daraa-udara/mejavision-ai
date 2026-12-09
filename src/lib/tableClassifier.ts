// Table-top classifier: "does this table have food or drinks on it?"
//
// On a wide CCTV view a cup or plate is a few blurry pixels, too small for
// any box detector to name reliably (COCO-SSD and RT-DETR both miss most of
// them on the demo clip). This looks at the table crop as a whole instead,
// with SigLIP2 (Google, Apache-2.0), an image-text model, zero-shot: the
// crop's embedding is compared with fixed text descriptions of tables with
// food or drinks and of empty tables (tablePrompts.ts). Nothing was trained
// on the demo clip.
//
// Only the image encoder runs here, on onnxruntime-web (WebAssembly, MIT), in
// a Web Worker. Its 4-bit weights (63 MB, same answers as the full model on
// the demo clip; the 8-bit file computes wrongly under WebAssembly) load once
// from Hugging Face, pinned to one revision, the way COCO-SSD loads its
// weights from Google's servers.

import type { ROI } from "./types";
import { EMPTY_EMB_B64, FOOD_EMB_B64, PROMPT_DIM } from "./tablePrompts";
import { OnnxWorker } from "./onnxWorker";

const REVISION = "dedd1e35000301332db9d8d769b3c0f9d5af72ad";
export const TABLE_MODEL_URL = `https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/${REVISION}/onnx/vision_model_q4.onnx`;
const SIZE = 224;
/** The crop is the table outline plus this much on every side (more would pull in the next table's cups). */
export const CROP_MARGIN = 0.1;

function decode(b64: string): Float32Array[] {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const all = new Float32Array(bytes.buffer);
  const out: Float32Array[] = [];
  for (let i = 0; i < all.length; i += PROMPT_DIM) out.push(all.subarray(i, i + PROMPT_DIM));
  return out;
}

/**
 * Best food/drink description minus best empty-table description (cosine).
 * Above 0 the table looks more like it has food or drinks on it than not.
 */
export function foodMargin(img: Float32Array, food: Float32Array[], empty: Float32Array[]): number {
  let n = 0;
  for (let i = 0; i < img.length; i++) n += img[i] * img[i];
  n = Math.sqrt(n) || 1;
  const best = (set: Float32Array[]) => {
    let m = -Infinity;
    for (const v of set) {
      let d = 0;
      for (let i = 0; i < v.length; i++) d += v[i] * img[i];
      m = Math.max(m, d / n);
    }
    return m;
  };
  return best(food) - best(empty);
}

/** Preprocessed SigLIP input for one table crop: RGB in [-1, 1], channels first. */
export function cropInput(frame: CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number }, roi: ROI, canvas: HTMLCanvasElement): Float32Array {
  const FW = frame.videoWidth || (frame.width as number);
  const FH = frame.videoHeight || (frame.height as number);
  const x1 = Math.max(0, roi.x - roi.w * CROP_MARGIN) * FW;
  const y1 = Math.max(0, roi.y - roi.h * CROP_MARGIN) * FH;
  const x2 = Math.min(1, roi.x + roi.w * (1 + CROP_MARGIN)) * FW;
  const y2 = Math.min(1, roi.y + roi.h * (1 + CROP_MARGIN)) * FH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(frame, x1, y1, x2 - x1, y2 - y1, 0, 0, SIZE, SIZE);
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const plane = SIZE * SIZE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = px[i * 4] / 127.5 - 1;
    input[plane + i] = px[i * 4 + 1] / 127.5 - 1;
    input[2 * plane + i] = px[i * 4 + 2] / 127.5 - 1;
  }
  return input;
}

export class TableClassifier {
  private food = decode(FOOD_EMB_B64);
  private empty = decode(EMPTY_EMB_B64);
  /** The last 224x224 crop that was classified (for debugging). */
  readonly canvas = document.createElement("canvas");

  constructor(private model: OnnxWorker) {
    this.canvas.width = this.canvas.height = SIZE;
  }

  /** A classification is running; the live loop does not start another. */
  get busy() {
    return this.model.busy;
  }

  /**
   * Food/drink margin for one table (see foodMargin). The crop is taken
   * immediately (the frame may be redrawn while the worker runs).
   */
  async classify(frame: HTMLCanvasElement | HTMLVideoElement, roi: ROI): Promise<number> {
    const input = cropInput(frame, roi, this.canvas);
    const out = await this.model.run(input, [1, 3, SIZE, SIZE], ["pooler_output"]);
    return foodMargin(out.pooler_output, this.food, this.empty);
  }
}

let loading: Promise<TableClassifier> | null = null;

export function loadTableClassifier(): Promise<TableClassifier> {
  if (!loading) {
    loading = OnnxWorker.load(TABLE_MODEL_URL).then((w) => new TableClassifier(w));
    loading.catch(() => {
      loading = null; // allow retry
    });
  }
  return loading;
}
