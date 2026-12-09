// Demo CCTV source: a real 35-second café CCTV clip (848x480, H.264, audio
// removed) played in a loop by the same <video> element the webcam uses.
// Every detection on it comes from COCO-SSD running on the real pixels:
// there are no ground-truth or simulated boxes.

import type { ROI } from "./types";

export const DEMO_SRC = "/demo/cafe-interior-cctv.mp4";
export const DEMO_W = 848;
export const DEMO_H = 480;

// Table outlines for this fixed camera, drawn once by hand (pixels of the
// 848x480 video), the way a café calibrates a mounted CCTV camera. They only
// say WHERE the tables are; whether a table is free, waiting, dining or dirty
// still comes from live detection. COCO-SSD rarely recognises the tables
// themselves from this steep fisheye angle, so auto-scan alone finds few.
const CALIBRATED: { key: string; px: [number, number, number, number] }[] = [
  { key: "window", px: [160, 76, 210, 104] }, // window table behind the card terminal
  { key: "back", px: [215, 110, 280, 165] }, // back table
  { key: "wall", px: [25, 160, 80, 200] }, // left wall table
  { key: "bench-left", px: [235, 165, 335, 215] }, // bench table, left half
  { key: "bar-two-top", px: [605, 178, 685, 226] }, // two-top by the bar
  { key: "bench-right", px: [335, 190, 440, 252] }, // bench table, right half
  { key: "centre", px: [535, 200, 628, 252] }, // centre table
  { key: "lamp", px: [440, 228, 500, 268] }, // small table under the lamp
  { key: "front-left", px: [10, 340, 85, 415] }, // front-left round table
  { key: "front-right", px: [688, 400, 776, 480] }, // front-right round table
];
const CALIBRATED_PX = CALIBRATED.map((c) => c.px);

/** Stable name of each calibrated zone (the accuracy scorecard's answer key uses these). */
export const DEMO_ZONE_KEYS: string[] = CALIBRATED.map((c) => c.key);

export const DEMO_ZONES: ROI[] = CALIBRATED_PX.map(([x1, y1, x2, y2]) => ({
  x: x1 / DEMO_W,
  y: y1 / DEMO_H,
  w: (x2 - x1) / DEMO_W,
  h: (y2 - y1) / DEMO_H,
}));
