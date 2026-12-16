import { test } from "node:test";
import assert from "node:assert/strict";
import { CLEAN_HEX, cleanLabel, isCleanGuest, placeLabel } from "../../components/vision/cleanView";
import type { OverlayDet } from "../cv/cvEngine";
import type { LiveTableInfo } from "../types";

const live = (p: Partial<LiveTableInfo>) => ({ phase: "DINING", occupantCount: 0, dwellSeconds: 0, cleaningSeconds: 0, hasFood: false, ...p }) as LiveTableInfo;

test("clean label: one line, no counts of utensils or personal items, no scores", () => {
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 1", status: "DINING", live: live({ occupantCount: 3, dwellSeconds: 40, utensilCount: 24, personalCount: 1 }) }), "Meja 1 · Dining · 3 Guests · 00:40");
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 2", status: "WAITING", live: live({ phase: "WAITING", occupantCount: 1, dwellSeconds: 75 }) }), "Meja 2 · Waiting · 1 Guest · 01:15");
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 3", status: "AVAILABLE", live: live({ phase: "EMPTY" }) }), "Meja 3 · Available");
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 3", status: "AVAILABLE", live: undefined }), "Meja 3 · Available");
  // Needs cleaning: the cleaning timer, no guest count.
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 4", status: "DIRTY", live: live({ phase: "NEEDS_CLEANING", occupantCount: 2, cleaningSeconds: 9 }) }), "Meja 4 · Dirty · 00:09");
  // Never more guests than seats (a stale or duplicated count is held to the table).
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 1", status: "DINING", live: live({ occupantCount: 5, dwellSeconds: 40 }) }), "Meja 1 · Dining · 4 Guests · 00:40");
  // A phone drops the guest count.
  assert.equal(cleanLabel({ guests: 0, seats: 4, name: "Meja 1", status: "DINING", live: live({ occupantCount: 3, dwellSeconds: 40 }) }, true), "Meja 1 · Dining · 00:40");
});

test("clean view draws only seated guests at a table", () => {
  const d = (p: Partial<OverlayDet>) => ({ label: "person", score: 0.9, x: 0, y: 0, w: 0.1, h: 0.1, group: "person", stage: 1, ...p }) as OverlayDet;
  assert.equal(isCleanGuest(d({ seated: true, tableId: "t1" })), true);
  assert.equal(isCleanGuest(d({ seated: false })), false); // passer-by / staff
  for (const [label, group] of [["chair", "chair"], ["handbag", "personal"], ["cell phone", "personal"], ["book", "personal"], ["banana", "food"], ["bottle", "utensil"]] as const)
    assert.equal(isCleanGuest(d({ label, group, tableId: "t1" })), false, label);
});

test("dirty and urgent zones are red, never the waiting amber", () => {
  assert.notEqual(CLEAN_HEX.DIRTY, CLEAN_HEX.WAITING);
  assert.match(CLEAN_HEX.DIRTY, /^#(EF4444|DC2626)$/i);
  assert.match(CLEAN_HEX.URGENT, /^#(EF4444|DC2626)$/i);
});

test("labels sit above a zone's top-left corner, stay inside the picture and never overlap", () => {
  const bounds = { x: 0, y: 0, w: 800, h: 450 };
  const a = placeLabel({ x: 100, y: 200, w: 120, h: 60 }, 150, 18, bounds, []);
  assert.deepEqual(a, { x: 100, y: 179, w: 150, h: 18 });
  // A neighbour whose corner is close by moves to a free row.
  const b = placeLabel({ x: 160, y: 205, w: 120, h: 60 }, 150, 18, bounds, [a]);
  const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.equal(overlap, false);
  // A zone at the very top: the label goes inside it instead of off the picture.
  const c = placeLabel({ x: 10, y: 5, w: 100, h: 50 }, 150, 18, bounds, []);
  assert.ok(c.y >= 2);
  // A zone at the right edge: the label is pulled back in.
  const r = placeLabel({ x: 760, y: 200, w: 30, h: 30 }, 150, 18, bounds, []);
  assert.ok(r.x + r.w <= 798);
});
