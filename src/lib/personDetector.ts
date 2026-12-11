// Second, more accurate person detector: RT-DETR R18 (Apache-2.0, COCO
// box AP 46.5 against ~22 for COCO-SSD MobileNet v2). It finds the small,
// partly hidden guests at the back of a wide CCTV view that COCO-SSD misses.
//
// It runs in a Web Worker (about 1 s a frame on one CPU core), so it cannot
// replace COCO-SSD's fast loop. Instead its people are merged in at its own,
// slower pace, with their own still-or-walking tracking (visionEngine.ts).

import { OnnxWorker } from "./onnxWorker";
import type { Detection } from "./types";
import { COCO80, groupOf } from "./visionClasses";

const REVISION = "f2bee7444f4c29003df7e9ef07c4c1c6632eca6f";
// Dynamically quantised 8-bit weights (21 MB). Checked against the 16-bit
// model on onnxruntime-web: the same people in every frame tried.
export const PERSON_MODEL_URL = `https://huggingface.co/onnx-community/rtdetr_r18vd/resolve/${REVISION}/onnx/model_quantized.onnx`;
const SIZE = 640;
const NUM_CLASSES = 80;
/** RT-DETR's class 0 is "person". */
const PERSON = 0;
export const RTDETR_PERSON_MIN_SCORE = 0.35;
/** Lowest score kept for tables, chairs, utensils and food (the live camera filters further). */
export const RTDETR_OBJECT_MIN_SCORE = 0.2;

/**
 * Decode every class the restaurant cares about (people, tables, chairs,
 * utensils, food). Per query the best-scoring class wins; classes outside
 * the five groups (laptops, handbags…) are dropped.
 */
export function decodeObjects(logits: Float32Array, boxes: Float32Array, minScore = RTDETR_OBJECT_MIN_SCORE): Detection[] {
  const out: Detection[] = [];
  const queries = boxes.length / 4;
  for (let q = 0; q < queries; q++) {
    let best = -Infinity;
    let cls = -1;
    for (let c = 0; c < NUM_CLASSES; c++) {
      const v = logits[q * NUM_CLASSES + c];
      if (v > best) {
        best = v;
        cls = c;
      }
    }
    const label = COCO80[cls];
    if (!label || !groupOf(label)) continue;
    const score = 1 / (1 + Math.exp(-best));
    if (score < (label === "person" ? RTDETR_PERSON_MIN_SCORE : minScore)) continue;
    const [cx, cy, w, h] = [boxes[q * 4], boxes[q * 4 + 1], boxes[q * 4 + 2], boxes[q * 4 + 3]];
    const x = Math.max(0, cx - w / 2);
    const y = Math.max(0, cy - h / 2);
    out.push({ label, score, x, y, w: Math.min(1, cx + w / 2) - x, h: Math.min(1, cy + h / 2) - y, source: "rtdetr" });
  }
  return out;
}

/** Decode RT-DETR output (300 queries, sigmoid class logits, cx/cy/w/h boxes in 0..1). */
export function decodePersons(logits: Float32Array, boxes: Float32Array, minScore = RTDETR_PERSON_MIN_SCORE): Detection[] {
  const out: Detection[] = [];
  const queries = boxes.length / 4;
  for (let q = 0; q < queries; q++) {
    const score = 1 / (1 + Math.exp(-logits[q * NUM_CLASSES + PERSON]));
    if (score < minScore) continue;
    const [cx, cy, w, h] = [boxes[q * 4], boxes[q * 4 + 1], boxes[q * 4 + 2], boxes[q * 4 + 3]];
    const x = Math.max(0, cx - w / 2);
    const y = Math.max(0, cy - h / 2);
    out.push({
      label: "person",
      score,
      x,
      y,
      w: Math.min(1, cx + w / 2) - x,
      h: Math.min(1, cy + h / 2) - y,
      source: "rtdetr",
    });
  }
  return out;
}

export class PersonDetector {
  private canvas = document.createElement("canvas");

  constructor(private model: OnnxWorker) {
    this.canvas.width = this.canvas.height = SIZE;
  }

  get busy() {
    return this.model.busy;
  }

  /** People in the whole frame. The frame is read immediately (it may be redrawn while the worker runs). */
  async detect(frame: HTMLCanvasElement | HTMLVideoElement): Promise<Detection[]> {
    const out = await this.run(frame);
    return decodePersons(out.logits, out.pred_boxes);
  }

  /** People, tables, chairs, utensils and food in one pass (same cost as detect()). */
  async detectAll(frame: HTMLCanvasElement | HTMLVideoElement): Promise<Detection[]> {
    const out = await this.run(frame);
    return decodeObjects(out.logits, out.pred_boxes);
  }

  private async run(frame: HTMLCanvasElement | HTMLVideoElement): Promise<Record<string, Float32Array>> {
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // RT-DETR's own preprocessing: stretch to 640x640, RGB in 0..1, channels first.
    ctx.drawImage(frame, 0, 0, SIZE, SIZE);
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const plane = SIZE * SIZE;
    const input = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      input[i] = px[i * 4] / 255;
      input[plane + i] = px[i * 4 + 1] / 255;
      input[2 * plane + i] = px[i * 4 + 2] / 255;
    }
    return this.model.run(input, [1, 3, SIZE, SIZE], ["logits", "pred_boxes"]);
  }
}

let loading: Promise<PersonDetector> | null = null;

export function loadPersonDetector(): Promise<PersonDetector> {
  if (!loading) {
    loading = OnnxWorker.load(PERSON_MODEL_URL).then((w) => new PersonDetector(w));
    loading.catch(() => {
      loading = null; // allow retry
    });
  }
  return loading;
}
