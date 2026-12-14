import { test } from "node:test";
import assert from "node:assert/strict";
import { dropReason, filterDetections } from "../cv/workerFilter";
import type { WorkerDet } from "../cv/cvProtocol";

// Boxes in the 640×360 demo frame, normalised (as the worker returns them).
const px = (label: string, score: number, x: number, y: number, w: number, h: number, stage: 1 | 2): WorkerDet => ({
  label,
  score,
  x: x / 640,
  y: y / 360,
  w: w / 640,
  h: h / 360,
  stage,
});

test("D-FINE: people in the table crops stay out (the full frame already finds them)", () => {
  assert.equal(dropReason(px("person", 0.9, 457, 176, 78, 161, 2), false), "stage 2 keeps small items only");
  assert.equal(dropReason(px("bowl", 0.3, 520, 264, 22, 20, 2), false), null);
});

test("COCO-SSD fallback: a diner only the zoomed Meja 1 crop sees is kept", () => {
  // Measured on the demo clip at 0:05: the full frame finds nobody at Meja 1, the crop finds this diner at 0.98.
  const diner = px("person", 0.98, 457, 176, 78, 161, 2);
  assert.equal(dropReason(diner, true), null);
  const out = filterDetections([diner, px("dining table", 0.48, 471, 213, 163, 138, 1)], true);
  assert.ok(out.some((d) => d.label === "person" && d.score === 0.98));
  // A faint crop person is still noise.
  assert.equal(dropReason(px("person", 0.2, 457, 176, 78, 161, 2), true), "below stage floor");
  // Chairs and tables from the crops stay out on the fallback too.
  assert.equal(dropReason(px("chair", 0.69, 313, 125, 45, 51, 2), true), "stage 2 keeps small items only");
});

test("COCO-SSD fallback: one diner seen by two overlapping crops is one person", () => {
  // Meja 1's diner, whole in one crop and cut off at the bottom of the next (0:05).
  const whole = px("person", 0.98, 457, 176, 78, 161, 2);
  const cut = px("person", 0.75, 461, 174, 70, 98, 2);
  const out = filterDetections([whole, cut], true).filter((d) => d.label === "person");
  assert.deepEqual(out, [whole]);
  // Meja 2's diner, two boxes from two crops (IoU under 0.5, so plain NMS keeps both).
  const a = px("person", 0.82, 347, 94, 76, 102, 2);
  const b = px("person", 0.66, 355, 95, 58, 63, 2);
  assert.deepEqual(
    filterDetections([a, b], true).filter((d) => d.label === "person"),
    [a],
  );
});

test("COCO-SSD fallback: the merged person keeps the fuller box (the seat check needs their hips)", () => {
  // A head-and-shoulders box cut off by a crop edge scores higher than the whole diner.
  const cut = px("person", 0.82, 361, 91, 55, 69, 2);
  const whole = px("person", 0.66, 353, 98, 63, 130, 1);
  const out = filterDetections([cut, whole], true).filter((d) => d.label === "person");
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].x, out[0].y, out[0].w, out[0].h], [whole.x, whole.y, whole.w, whole.h]);
  assert.equal(out[0].score, 0.82);
});

test("COCO-SSD fallback: two diners side by side stay two", () => {
  const left = px("person", 0.9, 450, 180, 70, 150, 2);
  const right = px("person", 0.8, 535, 250, 85, 105, 2);
  assert.equal(filterDetections([left, right], true).filter((d) => d.label === "person").length, 2);
});
