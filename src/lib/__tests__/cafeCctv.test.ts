import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_H, DEMO_QUADS, DEMO_W, demoZones } from "../cafeCctv";
import { inPoly, type Quad } from "../cv/geometry";

const px = (q: Quad) => q.map((p) => [Math.round(p.x * DEMO_W), Math.round(p.y * DEMO_H)]);
const norm = (pts: [number, number][]): Quad => pts.map(([x, y]) => ({ x: x / DEMO_W, y: y / DEMO_H })) as Quad;

test("Meja 2 covers the whole table top, back table included", () => {
  const m2 = DEMO_QUADS[1];
  const at = (x: number, y: number) => inPoly(x / DEMO_W, y / DEMO_H, m2);
  // The back table by the wall: the cup at (468,145) and the wood under the plant (490,155).
  assert.ok(at(468, 146), "cup on the back table");
  assert.ok(at(490, 155), "wood under the plant, back table");
  // Still the front table, and nothing past the table edges.
  assert.ok(at(380, 160) && at(450, 180));
  assert.ok(!at(440, 125), "wall above the table");
  assert.ok(!at(420, 205), "floor in front of the table");
});

test("the outlines this device saved automatically are replaced by the new calibration", () => {
  const oldCalibration = [
    [[477, 254], [579, 215], [639, 256], [540, 326]],
    [[354, 154], [421, 140], [518, 166], [400, 195]],
    [[277, 91], [367, 84], [395, 98], [288, 116]],
    [[260, 46], [333, 41], [337, 51], [262, 54]],
  ].map((q) => norm(q as [number, number][]));
  // Saved rounded to 4 decimals, as saveZones stores them.
  const saved = oldCalibration.map((q) => q.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })) as Quad);
  const got = demoZones(saved);
  assert.equal(got.restored, false);
  assert.deepEqual(got.quads.map(px), DEMO_QUADS.map(px));
});

test("zones someone drew by hand are kept", () => {
  const mine = [norm([[100, 100], [200, 100], [200, 200], [100, 200]])];
  assert.deepEqual(demoZones(mine), { quads: mine, restored: true });
  assert.deepEqual(demoZones(null), { quads: DEMO_QUADS, restored: false });
});
