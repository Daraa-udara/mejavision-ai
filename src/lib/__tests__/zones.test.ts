import { test } from "node:test";
import assert from "node:assert/strict";
import { quadsFromTables, tablesSeen } from "../cv/zones";
import { inPoly, polyBounds } from "../cv/geometry";

// Table boxes D-FINE reports on the demo café clip (640×360 px), each in nearly
// every frame: for three tables both the table top and a taller box that adds
// its legs and the floor under it. Auto-scan made 7 zones of these for 4 tables.
const px = (x: number, y: number, w: number, h: number) => ({ x: x / 640, y: y / 360, w: w / 640, h: h / 360 });
const SEEN = [
  { box: px(471, 211, 168, 135), score: 0.8 }, // front-right table
  { box: px(275, 81, 125, 36), score: 0.67 }, // upper-mid table top
  { box: px(275, 81, 124, 95), score: 0.51 }, // ...with its legs and floor
  { box: px(262, 41, 75, 13), score: 0.52 }, // far-back table top
  { box: px(262, 41, 74, 46), score: 0.38 }, // ...with the floor below it
  { box: px(352, 135, 166, 62), score: 0.59 }, // mid-right table top
  { box: px(351, 135, 166, 126), score: 0.76 }, // ...with the chairs and floor below
];

const tops = (qs: ReturnType<typeof quadsFromTables>) =>
  qs.map((q) => {
    const b = polyBounds(q);
    return [Math.round(b.x * 640), Math.round(b.y * 360), Math.round(b.w * 640), Math.round(b.h * 360)];
  });

test("auto-scan: one zone per table, on its top (not a second, taller one with the legs)", () => {
  const got = tops(quadsFromTables(SEEN.map((s) => ({ ...s, share: 1 }))));
  assert.equal(got.length, 4, JSON.stringify(got));
  // Each the table's top box without its far 15% (FAR_EDGE_INSET).
  assert.deepEqual(got, [
    [262, 43, 75, 11],
    [275, 86, 125, 31],
    [352, 144, 166, 53],
    [471, 231, 168, 115],
  ]);
});

test("auto-scan: the zone leaves out the far strip of the box, where things behind the table show", () => {
  // Measured on the demo clip: a cup on the shop shelf behind the far table (centre y≈41-42 px)
  // and a bowl-shaped object behind the 4-seat table's slanted far corner (y≈85) were inside
  // the upright boxes and turned both empty tables "Dirty".
  const [far] = quadsFromTables([{ box: px(262, 41, 75, 13), score: 0.52, share: 1 }]);
  assert.ok(!inPoly(280 / 640, 41.5 / 360, far), "shelf cup behind the far table");
  assert.ok(inPoly(300 / 640, 48 / 360, far), "a cup on the table itself");
  const [mid] = quadsFromTables([{ box: px(275, 81, 125, 36), score: 0.67, share: 1 }]);
  assert.ok(!inPoly(380 / 640, 85 / 360, mid), "object behind the 4-seat table's far corner");
  assert.ok(inPoly(330 / 640, 100 / 360, mid), "a bowl on the 4-seat table");
});

test("auto-scan: two tables side by side stay two", () => {
  const got = quadsFromTables([
    { box: px(100, 200, 120, 60), score: 0.8, share: 1 },
    { box: px(240, 200, 120, 60), score: 0.7, share: 1 },
  ]);
  assert.equal(got.length, 2);
});

test("auto-scan: a box seen in under half the recent frames is not a table (a passer-by, a chair)", () => {
  // Seen in 32% of frames on the clip, at 0.22: it became a zone over the chairs left of the 4-seat table.
  const got = quadsFromTables([
    { box: px(471, 211, 168, 135), score: 0.8, share: 1 },
    { box: px(266, 98, 69, 68), score: 0.36, share: 0.32 },
  ]);
  assert.equal(got.length, 1);
});

test("tablesSeen: sightings of one table over 10 s are one table, with the share of frames it was in", () => {
  const sightings: { box: { x: number; y: number; w: number; h: number }; score: number; t: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const t = i * 1000;
    sightings.push({ box: px(471 + (i % 2), 211, 168, 135), score: 0.7 + i * 0.01, t });
    if (i % 3 === 0) sightings.push({ box: px(266, 98, 69, 68), score: 0.3, t });
  }
  const seen = tablesSeen(sightings, 9_500, 10_000);
  assert.equal(seen.length, 2);
  const big = seen.find((s) => s.box.w > 0.2)!;
  assert.equal(big.share, 1);
  assert.ok(Math.abs(big.score - 0.79) < 1e-9);
  const small = seen.find((s) => s.box.w < 0.2)!;
  assert.equal(small.share, 0.4);
  // Older than the window: forgotten.
  assert.equal(tablesSeen(sightings, 30_000, 10_000).length, 0);
});
