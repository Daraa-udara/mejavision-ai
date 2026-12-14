import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_AUTO_CLUTTER, PATCH, SurfaceMonitor, compareSurface, patchClutter, surfaceMask } from "../cv/surfaceDiff";
import { isValidQuad, mapPoint, nms, quadGrid, squareCrop, squareToQuad, type Quad } from "../cv/geometry";

/** A wood-grain table top: stripes plus fine noise (deterministic). */
function table(brightness = 1): Float32Array {
  const p = new Float32Array(PATCH * PATCH);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < PATCH; y++)
    for (let x = 0; x < PATCH; x++) p[y * PATCH + x] = brightness * (110 + 25 * Math.sin(x * 0.9 + y * 0.15) + 6 * rnd());
  return p;
}
const all = () => new Uint8Array(PATCH * PATCH).fill(1);

/** A white plate with a dark rim at (cx, cy), radius r (pixels). */
function withPlate(base: Float32Array, cx: number, cy: number, r: number): Float32Array {
  const p = Float32Array.from(base);
  for (let y = 0; y < PATCH; y++)
    for (let x = 0; x < PATCH; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < r - 1.5) p[y * PATCH + x] = 225 + ((x * 7 + y * 3) % 5);
      else if (d < r) p[y * PATCH + x] = 60;
    }
  return p;
}

test("an empty table compared with itself: nothing", () => {
  const r = compareSurface(table(), table(), all());
  assert.equal(r.blob, null);
  assert.ok(r.score < 0.05);
});

test("a plate on the table is a dish-like blob", () => {
  const r = compareSurface(table(), withPlate(table(), 30, 30, 12), all());
  assert.ok(r.blob, "found");
  assert.ok(r.blob!.share > 0.03 && r.blob!.share < 0.55);
  assert.ok(r.blob!.u0 < 0.47 && r.blob!.u1 > 0.47, "where the plate is");
});

test("auto-exposure / a cloud (the whole table 35% brighter): ignored", () => {
  const r = compareSurface(table(), table(1.35), all());
  assert.equal(r.blob, null);
  assert.ok(r.gain > 1.25);
});

test("a soft sunbeam across part of the table (brightness only, no new edges): no dish", () => {
  const sun = table();
  for (let y = 0; y < PATCH; y++) for (let x = 20; x < 44; x++) sun[y * PATCH + x] *= 1.0 + 0.5 * Math.sin(((x - 20) / 24) * Math.PI);
  const r = compareSurface(table(), sun, all());
  assert.equal(r.blob, null);
});

test("a person's arm (masked: box dilated by 12%) and a laptop (masked) are not dishes", () => {
  const grid = quadGrid([{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }, { x: 0.6, y: 0.6 }, { x: 0.4, y: 0.6 }], PATCH);
  const cur = withPlate(table(), 16, 16, 10); // something where the laptop is
  const mask = surfaceMask(grid, [], [{ x: 0.4, y: 0.4, w: 0.09, h: 0.09 }]);
  assert.equal(compareSurface(table(), cur, mask).blob, null);
  const mask2 = surfaceMask(grid, [{ x: 0.385, y: 0.385, w: 0.1, h: 0.1 }], []);
  assert.equal(compareSurface(table(), cur, mask2).blob, null);
});

test("the dish must last 2.0 s; the reference adapts slowly while the table is empty", () => {
  // The fixture's grain is far stronger than any real table measured (clutter 12.8 vs at most 11.8);
  // this test is about persistence and adaptation, the clutter guard has its own tests below.
  const m = new SurfaceMonitor(2_000, 10_000, 0.015, Infinity);
  const ctx = { empty: true, motion: false, sensitivity: 0.5 };
  // No reference yet: captured after 10 s empty and still.
  for (let t = 0; t <= 10_000; t += 500) m.update(table(), all(), t, ctx);
  assert.ok(m.ref, "auto-captured");
  const plate = withPlate(table(), 30, 30, 12);
  const busy = { empty: false, motion: false, sensitivity: 0.5 };
  assert.equal(m.update(plate, all(), 11_000, busy).dirty, false);
  assert.equal(m.update(plate, all(), 12_000, busy).dirty, false);
  assert.equal(m.update(plate, all(), 13_000, busy).dirty, true);
  // Slow drift on an empty table is absorbed (alpha 0.015).
  const m2 = new SurfaceMonitor();
  m2.capture(table(), 0);
  let drift = 1;
  let phantom = false;
  for (let t = 0; t < 600; t++) {
    drift *= 1.0008; // +60% over the "afternoon"
    phantom ||= m2.update(table(drift), all(), t * 1000, ctx).dirty;
  }
  assert.equal(phantom, false);
});

test("geometry: homography corners, valid quads, square crops, class-aware NMS", () => {
  const q: Quad = [{ x: 0.3, y: 0.4 }, { x: 0.7, y: 0.38 }, { x: 0.8, y: 0.7 }, { x: 0.2, y: 0.72 }];
  const H = squareToQuad(q);
  for (const [u, v, i] of [[0, 0, 0], [1, 0, 1], [1, 1, 2], [0, 1, 3]] as const) {
    const p = mapPoint(H, u, v);
    assert.ok(Math.abs(p.x - q[i].x) < 1e-9 && Math.abs(p.y - q[i].y) < 1e-9);
  }
  assert.equal(isValidQuad(q), true);
  assert.equal(isValidQuad([q[0], q[2], q[1], q[3]]), false, "folded over");
  const c = squareCrop({ x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, 0.15, 16 / 9);
  assert.ok(Math.abs(c.w * (16 / 9) - c.h) < 1e-9, "square on screen");
  const kept = nms([
    { label: "cup", score: 0.9, x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
    { label: "cup", score: 0.5, x: 0.11, y: 0.1, w: 0.1, h: 0.1 },
    { label: "bowl", score: 0.6, x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
  ]);
  assert.deepEqual(kept.map((k) => `${k.label}${k.score}`), ["cup0.9", "bowl0.6"]);
});

/** A plain wooden top (grain as weak as the demo clip's empty tables measure). */
const plainTable = () => {
  const p = new Float32Array(PATCH * PATCH);
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < PATCH; y++) for (let x = 0; x < PATCH; x++) p[y * PATCH + x] = 110 + 8 * Math.sin(x * 0.9 + y * 0.15) + 6 * rnd();
  return p;
};

test("auto-reference: a plain empty table is captured after 10 s, a table covered in plates never is", () => {
  const ctx = { empty: true, motion: false, sensitivity: 0.5 };
  const plain = new SurfaceMonitor();
  for (let t = 0; t <= 10_000; t += 500) plain.update(plainTable(), all(), t, ctx);
  assert.ok(plain.ref, "plain table captured");

  // Mid-service: diners the detector misses, their plates on the table, "empty" for a minute.
  const plated = withPlate(withPlate(withPlate(plainTable(), 16, 18, 11), 44, 20, 10), 30, 46, 13);
  assert.ok(patchClutter(plated, all()) > MAX_AUTO_CLUTTER, "three plates read as cluttered");
  const m = new SurfaceMonitor();
  let v;
  for (let t = 0; t <= 60_000; t += 500) v = m.update(plated, all(), t, ctx);
  assert.equal(m.ref, null, "the plated top never became the empty reference");
  assert.equal(v!.cluttered, true);
  // The manual "Calibrate empty table" is never refused.
  m.capture(plated, 61_000);
  assert.ok(m.ref);
});

test("clutter is measured only where the table top is visible; too little visible is not plain", () => {
  const plated = withPlate(withPlate(withPlate(plainTable(), 16, 18, 11), 44, 20, 10), 30, 46, 13);
  const none = new Uint8Array(PATCH * PATCH);
  assert.equal(patchClutter(plated, none), Infinity);
  assert.ok(patchClutter(plainTable(), all()) < MAX_AUTO_CLUTTER);
});
