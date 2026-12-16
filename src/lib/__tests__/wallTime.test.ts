import { test } from "node:test";
import assert from "node:assert/strict";
import { formatWallTime } from "../wallTime";

test("one HH:mm:ss format (colons, 24-hour, zero-padded) for every log", () => {
  const t = new Date(2026, 11, 16, 9, 5, 7).getTime();
  assert.equal(formatWallTime(t), "09:05:07");
  assert.equal(formatWallTime(new Date(2026, 11, 16, 21, 0, 0).getTime()), "21:00:00");
  assert.equal(formatWallTime(NaN), "--:--:--");
});
