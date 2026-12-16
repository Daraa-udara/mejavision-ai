import { test } from "node:test";
import assert from "node:assert/strict";
import { dedupePersons } from "../cv/workerFilter";
import { PersonTracker, oneTrackPerPerson } from "../cv/cvTracker";

const P = (x: number, y: number, w: number, h: number, score: number) => ({ label: "person", x, y, w, h, score });

test("one seated guest reported three times (whole, shoulders, torso) is one person", () => {
  const whole = P(0.5, 0.3, 0.12, 0.3, 0.62);
  const shoulders = P(0.52, 0.3, 0.08, 0.1, 0.54);
  const torso = P(0.51, 0.36, 0.1, 0.16, 0.41);
  const out = dedupePersons([shoulders, whole, torso]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].x, out[0].w], [whole.x, whole.w]); // the fuller box (hips for the seat check)
  assert.equal(out[0].score, 0.62);
});

test("two guests side by side stay two", () => {
  const out = dedupePersons([P(0.4, 0.3, 0.1, 0.3, 0.8), P(0.48, 0.3, 0.1, 0.3, 0.7)]);
  assert.equal(out.length, 2);
});

test("a weak box never starts a new person, but keeps a known guest's track", () => {
  const tr = new PersonTracker(16 / 9);
  tr.update([P(0.2, 0.2, 0.1, 0.3, 0.4)], 0, 0.35, 0.55);
  assert.equal(tr.tracks.length, 0, "0.40 is below the new-person bar");
  tr.update([P(0.2, 0.2, 0.1, 0.3, 0.9)], 100, 0.35, 0.55);
  assert.equal(tr.tracks.length, 1);
  tr.update([P(0.205, 0.2, 0.1, 0.3, 0.4)], 200, 0.35, 0.55);
  assert.equal(tr.tracks.length, 1);
  assert.equal(tr.tracks[0].coasting, false, "matched, not coasting");
});

test("two live tracks on one body become one; the seated one keeps its id", () => {
  const box = { x: 0.5, y: 0.3, w: 0.12, h: 0.3 };
  const guest = { id: "P1", box, seated: true, firstSeen: 5, coasting: false };
  const ghost = { id: "P2", box: { x: 0.51, y: 0.31, w: 0.08, h: 0.12 }, seated: false, firstSeen: 1, coasting: false };
  const walker = { id: "P3", box: { x: 0.1, y: 0.3, w: 0.1, h: 0.3 }, seated: false, firstSeen: 2, coasting: false };
  assert.deepEqual(oneTrackPerPerson([ghost, guest, walker]).map((t) => t.id), ["P1", "P3"]);
});
