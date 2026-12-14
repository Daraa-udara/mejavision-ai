import { test } from "node:test";
import assert from "node:assert/strict";
import { LOW_RES_TABLE_PX, MAX_WAIT_CHECKS, RETRY_AFTER_MS, WAIT_VERIFY_MS, freshChecks, isLowResTable, waitingTrigger } from "../cv/verifyPolicy";

test("low-resolution table: shorter side under 32 camera pixels", () => {
  assert.equal(LOW_RES_TABLE_PX, 32);
  // 50 × 28 px on an 848 × 480 picture: too small for its dishes to be found.
  assert.equal(isLowResTable({ w: 50 / 848, h: 28 / 480 }, 848, 480), true);
  // 55 × 40 px: fine.
  assert.equal(isLowResTable({ w: 55 / 848, h: 40 / 480 }, 848, 480), false);
  // The same 50 × 28 share of a 1080p camera is 113 × 63 px: fine.
  assert.equal(isLowResTable({ w: 50 / 848, h: 28 / 480 }, 1920, 1080), false);
  // No video size yet: never.
  assert.equal(isLowResTable({ w: 0.01, h: 0.01 }, 0, 0), false);
});

const base = { waiting: true, dish: false, waitingMs: 0, lowRes: false, boot: false, checks: freshChecks(), now: 0 };

test("trigger: low-res and mid-service parties at once; a walk-in after 10 s", () => {
  assert.equal(waitingTrigger({ ...base, lowRes: true }), "lowres");
  assert.equal(waitingTrigger({ ...base, boot: true }), "boot");
  assert.equal(waitingTrigger({ ...base, waitingMs: WAIT_VERIFY_MS - 1 }), null);
  assert.equal(waitingTrigger({ ...base, waitingMs: WAIT_VERIFY_MS }), "waiting");
  // Not while a dish is seen, not when not waiting.
  assert.equal(waitingTrigger({ ...base, lowRes: true, dish: true }), null);
  assert.equal(waitingTrigger({ ...base, lowRes: true, waiting: false }), null);
});

test("trigger: one follow-up after 9 s when unsettled, none in flight, at most 2 per seating", () => {
  const asked = { count: 1, lastAt: 1000, settled: false, inFlight: false, foodVotes: 0, failures: 0, lastFailed: false };
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: { ...asked, inFlight: true }, now: 20_000 }), null, "in flight");
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: asked, now: 1000 + RETRY_AFTER_MS - 1 }), null, "cooldown");
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: asked, now: 1000 + RETRY_AFTER_MS }), "retry");
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: { ...asked, settled: true }, now: 60_000 }), null, "settled");
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: { ...asked, count: MAX_WAIT_CHECKS }, now: 60_000 }), null, "spent");
});

test("AI food alone: one sure answer on a far table, two agreeing ones on a well-seen table", async () => {
  const { aiFoodCounts, AI_DISH_CONFIDENCE } = await import("../cv/verifyPolicy");
  assert.equal(AI_DISH_CONFIDENCE, 0.65);
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.85, far: true, priorVotes: 0 }), true);
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.85, far: false, priorVotes: 0 }), false, "contradicts a working detector: wait for a second");
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.85, far: false, priorVotes: 1 }), true);
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.6, far: true, priorVotes: 0 }), false, "unsure");
  assert.equal(aiFoodCounts({ verdict: "unclear", confidence: 0.99, far: true, priorVotes: 3 }), false);
});

test("needs-cleaning AI check only on weak local evidence", async () => {
  const { cleaningCheckNeeded } = await import("../cv/verifyPolicy");
  assert.equal(cleaningCheckNeeded({ far: false, directLeftovers: true }), false, "cups the detector names: no call");
  assert.equal(cleaningCheckNeeded({ far: false, directLeftovers: false }), true, "only the table-top change: ask");
  assert.equal(cleaningCheckNeeded({ far: true, directLeftovers: true }), true, "far table: the detector is unreliable there");
});

test("startup scan: every table looked at 4 times in 2 s, spread over the frames (2 crops a frame live at 10 fps)", async () => {
  const { startupCropsPerFrame, STARTUP_LOOKS, STARTUP_SCAN_MS } = await import("../cv/verifyPolicy");
  for (const [fps, perFrame] of [
    [4, 5],
    [8, 3],
    [10, 2],
  ] as const) {
    const n = startupCropsPerFrame({ tables: 10, frameMs: 1000 / fps, usual: 1 });
    assert.equal(n, perFrame, `${fps} fps`);
    assert.ok(n * Math.floor(STARTUP_SCAN_MS / (1000 / fps)) >= STARTUP_LOOKS * 10, `${fps} fps covers every table`);
  }
  assert.equal(startupCropsPerFrame({ tables: 2, frameMs: 250, usual: 1 }), 1, "few tables: the usual rotation is enough");
  assert.equal(startupCropsPerFrame({ tables: 10, frameMs: 2000, usual: 1 }), 10, "never more than every table");
});

test("a check that got no answer is asked again after 3 s, without using up the two checks, at most 3 times", async () => {
  const { FAILED_RETRY_MS, MAX_FAILED_CHECKS, freshChecks } = await import("../cv/verifyPolicy");
  const failed = { ...freshChecks(), count: 0, lastAt: 1000, failures: 1, lastFailed: true };
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: failed, now: 1000 + FAILED_RETRY_MS - 1 }), null);
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: failed, now: 1000 + FAILED_RETRY_MS }), "retry", "sooner than the 9 s after an unclear answer");
  assert.equal(waitingTrigger({ ...base, lowRes: true, checks: { ...failed, failures: MAX_FAILED_CHECKS }, now: 60_000 }), null, "the AI is down: stop asking");
});

test("live startup: as many zoomed crops as fit in the 55 ms budget", async () => {
  const { liveStartupCrops } = await import("../cv/verifyPolicy");
  assert.equal(liveStartupCrops({ tables: 10, budgetMs: 55, perCropMs: 17.5, usual: 2 }), 3);
  assert.equal(liveStartupCrops({ tables: 10, budgetMs: 55, perCropMs: 9, usual: 2 }), 6, "fast GPU: more per frame");
  assert.equal(liveStartupCrops({ tables: 10, budgetMs: 55, perCropMs: 80, usual: 1 }), 1, "slow machine: never fewer than usual");
  assert.equal(liveStartupCrops({ tables: 3, budgetMs: 55, perCropMs: 5, usual: 1 }), 3, "never more than every table");
});

test("startup zoom order: free tables still owed looks first; a confirmed party needs only two", async () => {
  const { startupOrder, STARTUP_LOOKS } = await import("../cv/verifyPolicy");
  const order = (ts: { id: string; phase: string; looks: number }[]) => startupOrder(ts).map((t) => t.id);
  // Everyone new: free tables before a party not yet confirmed, at equal looks.
  assert.deepEqual(order([{ id: "busy", phase: "SEATING_PENDING", looks: 0 }, { id: "free", phase: "EMPTY", looks: 0 }]), ["free", "busy"]);
  // Fewest looks first.
  assert.deepEqual(order([{ id: "a", phase: "EMPTY", looks: 2 }, { id: "b", phase: "EMPTY", looks: 1 }]), ["b", "a"]);
  // A confirmed waiting or dining party with two looks steps aside for a free table still owed some.
  assert.deepEqual(
    order([{ id: "waiting", phase: "WAITING", looks: 2 }, { id: "dining", phase: "DINING", looks: 2 }, { id: "free", phase: "EMPTY", looks: 3 }]),
    ["free", "waiting", "dining"],
  );
  assert.ok(STARTUP_LOOKS > 2, "free tables are owed more looks than confirmed ones");
});

// Blind: the fallback detector with no working table check (it cannot see a
// dish on any table; measured on the demo clip, bowls score under 0.12 on the
// busy tables), so the AI is the only food signal there is.
test("blind camera: the AI is asked at once, and keeps being asked every 30 s once the quick retries are spent", async () => {
  const { BLIND_RETRY_MS, FAILED_RETRY_MS, MAX_FAILED_CHECKS } = await import("../cv/verifyPolicy");
  assert.equal(waitingTrigger({ ...base, blind: true }), "blind", "no 10 s wait");
  assert.equal(waitingTrigger({ ...base }), null, "a seeing camera still waits");
  // Gemini busy (503 / 429): quick retries first...
  const failed = { count: 0, lastAt: 1000, settled: false, inFlight: false, foodVotes: 0, failures: 1, lastFailed: true };
  assert.equal(waitingTrigger({ ...base, blind: true, checks: failed, now: 1000 + FAILED_RETRY_MS }), "retry");
  // ...then a seeing camera gives up (it carries on alone), a blind one keeps asking, slowly.
  const spent = { ...failed, failures: MAX_FAILED_CHECKS };
  assert.equal(waitingTrigger({ ...base, checks: spent, now: 1000 + 10 * BLIND_RETRY_MS }), null);
  assert.equal(waitingTrigger({ ...base, blind: true, checks: spent, now: 1000 + BLIND_RETRY_MS - 1 }), null);
  assert.equal(waitingTrigger({ ...base, blind: true, checks: spent, now: 1000 + BLIND_RETRY_MS }), "retry");
  // Unsettled answers ("unclear"): the same slow follow-ups instead of stopping at 2.
  const unclear = { count: MAX_WAIT_CHECKS, lastAt: 1000, settled: false, inFlight: false, foodVotes: 0, failures: 0, lastFailed: false };
  assert.equal(waitingTrigger({ ...base, checks: unclear, now: 1000 + BLIND_RETRY_MS }), null);
  assert.equal(waitingTrigger({ ...base, blind: true, checks: unclear, now: 1000 + BLIND_RETRY_MS }), "retry");
  // Never two at once, never once a dish is known.
  assert.equal(waitingTrigger({ ...base, blind: true, checks: { ...spent, inFlight: true }, now: 1e9 }), null);
  assert.equal(waitingTrigger({ ...base, blind: true, dish: true }), null);
});

test("blind camera: one sure 'food' answer serves the table (nothing local contradicts it)", async () => {
  const { aiFoodCounts } = await import("../cv/verifyPolicy");
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.99, far: false, blind: true, priorVotes: 0 }), true);
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.99, far: false, priorVotes: 0 }), false);
  assert.equal(aiFoodCounts({ verdict: "food_or_drinks", confidence: 0.5, far: false, blind: true, priorVotes: 0 }), false, "still has to be sure");
});
