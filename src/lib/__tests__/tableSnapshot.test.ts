import { test } from "node:test";
import assert from "node:assert/strict";
import { clampGuests, guestsNow } from "../tableSnapshot";
import type { LiveTableInfo } from "../types";

test("guests are held to 0..seats", () => {
  assert.equal(clampGuests(5, 4), 4);
  assert.equal(clampGuests(-1, 4), 0);
  assert.equal(clampGuests(NaN, 4), 0);
  assert.equal(clampGuests(2, 0), 2); // no seat count: only the lower bound
});

test("a camera table's guests are its live count, not the most seen this visit", () => {
  const live = { occupantCount: 1 } as LiveTableInfo;
  assert.equal(guestsNow({ guests: 5, seats: 4, live }), 1);
  assert.equal(guestsNow({ guests: 5, seats: 4, live: undefined }), 4); // simulator table, held to its seats
});
