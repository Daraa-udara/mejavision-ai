import { test } from "node:test";
import assert from "node:assert/strict";
import { RateLimiter } from "../rateLimit";

test("rate limiter allows up to the limit, then says how long to wait", () => {
  const rl = new RateLimiter([{ ms: 60_000, max: 3 }]);
  assert.equal(rl.take("a", 0), 0);
  assert.equal(rl.take("a", 1_000), 0);
  assert.equal(rl.take("a", 2_000), 0);
  assert.equal(rl.take("a", 3_000), 57); // the first run leaves the window at 60 s
  assert.equal(rl.take("b", 3_000), 0, "users are counted separately");
  assert.equal(rl.take("a", 60_001), 0, "the window slides");
});

test("the longer window still applies when the short one has room", () => {
  const rl = new RateLimiter([{ ms: 1_000, max: 5 }, { ms: 10_000, max: 3 }]);
  for (const t of [0, 2_000, 4_000]) assert.equal(rl.take("a", t), 0);
  assert.equal(rl.take("a", 6_000), 4);
});
