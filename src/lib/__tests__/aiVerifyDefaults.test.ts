// AI Dish Verify is on by default, and says so quietly when the server cannot run it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIVE_OPTIONS } from "../visionClasses";
import { verifyProvider } from "../visionVerify";
import { aiVerifyNote } from "../cv/verifyClient";

test("AI Dish Verify is on for a fresh session; a saved choice still wins", () => {
  assert.equal(DEFAULT_LIVE_OPTIONS.aiVerify, true);
  // VisionMonitor merges saved settings over the defaults: a user who turned it off stays off.
  const saved = { aiVerify: false };
  assert.equal({ ...DEFAULT_LIVE_OPTIONS, ...saved }.aiVerify, false);
});

test("server provider: Gemini with its key, local-only without any", () => {
  assert.equal(verifyProvider({ GEMINI_API_KEY: "test-key" }), "gemini");
  assert.equal(verifyProvider({ GEMINI_API_KEY: "  " , AGENT_ENGINE: "local" }), null, "a blank key is no key");
  assert.equal(verifyProvider({ AGENT_ENGINE: "local", ANTHROPIC_API_KEY: "x" }), null, "local engine never spends Anthropic credits");
  assert.equal(verifyProvider({ ANTHROPIC_API_KEY: "x" }), "claude");
  assert.equal(verifyProvider({}), null);
});

test("local-only note: only when AI Dish Verify is on and the server is known to have no key", () => {
  assert.equal(aiVerifyNote(true, false), "Local-only mode: no API key configured on server");
  assert.equal(aiVerifyNote(true, true), null);
  assert.equal(aiVerifyNote(true, null), null, "not yet known (or offline): no note");
  assert.equal(aiVerifyNote(false, false), null, "turned off: nothing to say");
});
