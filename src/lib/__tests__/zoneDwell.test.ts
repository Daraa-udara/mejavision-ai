// Anchor-zone triggering, entry/exit debounce, absence buffering and dwell
// (ported from supervision's PolygonZone; see src/lib/cv/zoneDwell.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { apronOf, quadFromRoi } from "../cv/geometry";
import { ZONE_RULES, anchorPoint, anchorsInside, freshZone, stepZone, timeInZone } from "../cv/zoneDwell";

// A table top at (0.4..0.6, 0.45..0.6) and its seating zone.
const zone = apronOf(quadFromRoi({ x: 0.4, y: 0.45, w: 0.2, h: 0.15 }));

test("anchors: hip or feet in the seating zone count; an upper body over the table edge does not", () => {
  // Seated at the far side: the table hides the legs, so the box ends on the table (feet anchor inside).
  const behind = { x: 0.47, y: 0.33, w: 0.06, h: 0.2 };
  assert.equal(anchorsInside(behind, zone), true);
  // Seated at the near side: hip at the table's near edge.
  const front = { x: 0.47, y: 0.5, w: 0.08, h: 0.22 };
  assert.equal(anchorsInside(front, zone), true);
  // Walking in the aisle in front of the table: the upper body overlaps the
  // table top on screen, but hip and feet are on the floor in front of it.
  const walker = { x: 0.45, y: 0.43, w: 0.12, h: 0.4 };
  assert.ok(anchorPoint(walker, "CENTER").y < 0.664, "its box centre is inside the zone...");
  assert.equal(anchorsInside(walker, zone), false, "...but hip and feet are not");
  assert.equal(anchorsInside(walker, zone, { anchors: ["CENTER"], requireAll: true }), true, "a centre anchor would let it in");
  // require_all: every anchor must be inside.
  assert.equal(anchorsInside(behind, zone, { anchors: ["SEAT", "BOTTOM_CENTER"], requireAll: true }), true);
  assert.equal(anchorsInside(front, zone, { anchors: ["SEAT", "BOTTOM_CENTER"], requireAll: true }), false, "the near guest's feet are below the zone");
});

test("minimum crossing: entry is confirmed on the 3rd frame running, dated from the 1st", () => {
  const s = freshZone();
  assert.equal(stepZone(s, "T1", 0), null);
  assert.equal(stepZone(s, "T1", 100), null);
  assert.equal(stepZone(s, "T1", 200), "T1");
  assert.equal(s.enteredAt, 0, "the stay began when the run began");
  assert.equal(timeInZone(s, 1_000), 1_000);
  // A run broken before 3 frames starts over.
  const t = freshZone();
  stepZone(t, "T1", 0);
  stepZone(t, "T1", 100);
  stepZone(t, null, 200);
  stepZone(t, "T1", 300);
  assert.equal(stepZone(t, "T1", 400), null, "only 2 frames running since the break");
  assert.equal(stepZone(t, "T1", 500), "T1");
});

test("a 1-2 frame flicker outside never exits; 3 frames outside does", () => {
  const s = freshZone();
  for (const ms of [0, 100, 200]) stepZone(s, "T1", ms);
  stepZone(s, null, 300);
  stepZone(s, null, 400);
  assert.equal(stepZone(s, "T1", 500), "T1", "back before the 3rd frame: still inside");
  assert.equal(s.enteredAt, 0, "and the dwell kept running");
  stepZone(s, null, 600);
  stepZone(s, null, 700);
  assert.equal(stepZone(s, null, 800), null);
  assert.equal(timeInZone(s, 900), 0);
});

test("max absent frames: a detector dropout keeps the zone and dwell; a long absence drops them", () => {
  const s = freshZone();
  for (const ms of [0, 100, 200]) stepZone(s, "T1", ms);
  for (let i = 1; i < ZONE_RULES.maxAbsentFrames; i++) assert.equal(stepZone(s, undefined, 200 + i * 100), "T1");
  assert.equal(s.enteredAt, 0);
  assert.equal(stepZone(s, "T1", 5_000), "T1", "seen again: same stay, no new entry");
  assert.equal(timeInZone(s, 5_000), 5_000);
  for (let i = 1; i <= ZONE_RULES.maxAbsentFrames; i++) stepZone(s, undefined, 5_000 + i * 100);
  assert.equal(s.zone, null, "gone too long: state dropped");
  assert.equal(stepZone(s, "T1", 9_000), null, "and a new entry needs 3 frames again");
});

test("switching tables is debounced like an exit (one frame at the neighbour changes nothing)", () => {
  const s = freshZone();
  for (const ms of [0, 100, 200]) stepZone(s, "T1", ms);
  stepZone(s, "T2", 300);
  assert.equal(stepZone(s, "T1", 400), "T1");
  for (const ms of [500, 600]) stepZone(s, "T2", ms);
  assert.equal(stepZone(s, "T2", 700), "T2");
  assert.equal(s.enteredAt, 500);
});

test("minimum crossing in time as well as frames: at 4 fps two frames 0.25 s apart confirm, at 10 fps it takes three", () => {
  const slow = freshZone();
  assert.equal(stepZone(slow, "T1", 0), null);
  assert.equal(stepZone(slow, "T1", 250), "T1", "4 fps: second frame, 0.25 s in");
  assert.equal(timeInZone(slow, 250), 250, "dated from the first frame of the run");
  const fast = freshZone();
  assert.equal(stepZone(fast, "T1", 0), null);
  assert.equal(stepZone(fast, "T1", 100), null, "10 fps: two frames are only 0.1 s");
  assert.equal(stepZone(fast, "T1", 200), "T1");
  const once = freshZone();
  assert.equal(stepZone(once, "T1", 0), null);
  assert.equal(stepZone(once, null, 250), null, "one stray frame is never confirmed, however long the gap");
});
