// Demo CCTV source: a real 49-second fixed-angle restaurant CCTV clip
// (640x360, H.264, audio removed) played in a loop by the same <video>
// element the webcam uses. Every detection on it comes from the detector
// running on the real pixels: there are no ground-truth or simulated boxes.

import type { ROI } from "./types";
import { polyBounds, type Quad } from "./cv/geometry";

export const DEMO_SRC = "/demo/restaurant-cctv.mp4";
export const DEMO_W = 640;
export const DEMO_H = 360;

/**
 * The 4 wooden tables on the wood-floor dining strip, calibrated by hand once
 * (as a restaurant would for a fixed camera) on frames at 0, 10, 25 and 40 s.
 * Each is the table TOP's 4 corners in source pixels, upper corners first and
 * clockwise. The tiled mall aisle, the display chiller, the timestamp, the
 * logo and the "HDIPCAM" label are outside every zone. They only say WHERE
 * the tables are; each table's status still comes from live detection.
 */
const CALIBRATED: { key: string; px: [number, number][] }[] = [
  { key: "front-right", px: [[477, 254], [579, 215], [639, 256], [540, 326]] }, // foreground table, bottom right
  // Two tables pushed together: the light front one and the darker one by the
  // wall (its cup and bottle). The top corner is the back table's, by the plant.
  { key: "mid-right", px: [[354, 154], [465, 136], [518, 168], [400, 195]] }, // middle table against the wall
  { key: "upper-mid", px: [[277, 91], [367, 84], [395, 98], [288, 116]] }, // 4-seat table behind it
  { key: "far-back", px: [[260, 46], [333, 41], [337, 51], [262, 54]] }, // far table by the rear shop shelves
];

/** Stable name of each calibrated zone (the accuracy scorecard's answer key uses these). */
export const DEMO_ZONE_KEYS: string[] = CALIBRATED.map((c) => c.key);

/** Table tops as normalised 4-corner zones (Meja 1…4, in this order). */
export const DEMO_QUADS: Quad[] = CALIBRATED.map((c) => c.px.map(([x, y]) => ({ x: x / DEMO_W, y: y / DEMO_H })) as Quad);

/** Their bounding boxes. */
export const DEMO_ZONES: ROI[] = DEMO_QUADS.map(polyBounds);

/**
 * Earlier calibrations. A browser saves the demo's zones on every visit, so
 * one of these coming back means nobody edited them: the current calibration
 * replaces it (2026-12-15: Meja 2 only covered the front of its two tables).
 */
const PREVIOUS_CALIBRATIONS: [number, number][][][] = [
  [
    [[477, 254], [579, 215], [639, 256], [540, 326]],
    [[354, 154], [421, 140], [518, 166], [400, 195]],
    [[277, 91], [367, 84], [395, 98], [288, 116]],
    [[260, 46], [333, 41], [337, 51], [262, 54]],
  ],
];

const samePx = (a: Quad[], b: [number, number][][]) =>
  a.length === b.length && a.every((q, i) => q.every((p, j) => Math.abs(p.x * DEMO_W - b[i][j][0]) < 1 && Math.abs(p.y * DEMO_H - b[i][j][1]) < 1));

/** The demo's zones: the ones saved on this device, unless they are an old calibration nobody edited. */
export function demoZones(saved: Quad[] | null): { quads: Quad[]; restored: boolean } {
  if (!saved || PREVIOUS_CALIBRATIONS.some((c) => samePx(saved, c))) return { quads: DEMO_QUADS, restored: false };
  return { quads: saved, restored: true };
}
