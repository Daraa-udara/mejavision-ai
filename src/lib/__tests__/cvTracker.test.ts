import { test } from "node:test";
import assert from "node:assert/strict";
import { ChairMemory, PersonTracker, associate, leavingTables, type SeatTable } from "../cv/cvTracker";
import { apronOf, quadFromRoi } from "../cv/geometry";

// A 16:9 picture. Table tops as boxes (normalised).
const table = (id: string, x: number, y: number, w: number, h: number): SeatTable => {
  const quad = quadFromRoi({ x, y, w, h });
  return { id, quad, apron: apronOf(quad) };
};
const box = (x: number, y: number, w: number, h: number, score = 0.9) => ({ x, y, w, h, score });

test("tracker: lasting ids, EMA-smoothed boxes, 1.0 s coasting", () => {
  const tr = new PersonTracker(16 / 9);
  tr.update([box(0.1, 0.2, 0.05, 0.2), box(0.6, 0.2, 0.05, 0.2)], 0);
  const ids = tr.tracks.map((t) => t.id);
  assert.deepEqual(ids, ["P1", "P2"]);
  tr.update([box(0.6, 0.2, 0.05, 0.2), box(0.11, 0.2, 0.05, 0.2)], 100);
  assert.deepEqual(tr.tracks.map((t) => t.id), ["P1", "P2"], "same people, same ids, whatever the order");
  // Alpha 0.4 per 250 ms: after 100 ms the blend is 1 - 0.6^0.4.
  const a = 1 - Math.pow(0.6, 100 / 250);
  assert.ok(Math.abs(tr.tracks[0].box.x - (a * 0.11 + (1 - a) * 0.1)) < 1e-9, "EMA by time");
  // P1 hidden for 0.9 s: kept (coasting); after 1.0 s: dropped.
  tr.update([box(0.6, 0.2, 0.05, 0.2)], 1000);
  assert.equal(tr.tracks.length, 2);
  assert.ok(tr.tracks.find((t) => t.id === "P1")!.coasting);
  tr.update([box(0.6, 0.2, 0.05, 0.2)], 1200);
  assert.deepEqual(tr.tracks.map((t) => t.id), ["P2"]);
});

test("3. a standing waiter walking past, or pausing 3 s, never counts as a seated guest", () => {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  const tr = new PersonTracker(16 / 9);
  let seatedEver = false;
  // Walks across the table's apron (tall box: standing), 1.5 s.
  for (let ms = 0; ms <= 1500; ms += 100) {
    tr.update([box(0.25 + ms * 0.0003, 0.2, 0.045, 0.45)], ms);
    seatedEver ||= associate(tr.tracks, tables, chairs.boxes(), ms).some((a) => a.seated);
  }
  // Stops beside the table for 3 s (standing, still).
  for (let ms = 1600; ms <= 4600; ms += 100) {
    tr.update([box(0.7, 0.2, 0.045, 0.45)], ms);
    seatedEver ||= associate(tr.tracks, tables, chairs.boxes(), ms).some((a) => a.seated);
  }
  assert.equal(seatedEver, false);
});

test("a guest sitting at the table (squarer box, on a chair, still) is seated", () => {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update([{ x: 0.36, y: 0.48, w: 0.06, h: 0.14 }], 0);
  const tr = new PersonTracker(16 / 9);
  let last: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 1500; ms += 100) {
    tr.update([box(0.35, 0.38, 0.07, 0.2)], ms);
    last = associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  assert.equal(last[0].seated, true);
  assert.equal(last[0].tableId, "T1");
  // The chair is now hidden behind them, but remembered for 120 s.
  chairs.update([], 60_000);
  assert.equal(chairs.boxes().length, 1);
  chairs.update([], 121_000);
  assert.equal(chairs.boxes().length, 0);
});

test("7. strict 1-to-1: a guest between Meja 1 and Meja 2 is counted at one table only", () => {
  const tables = [table("T1", 0.3, 0.45, 0.15, 0.12), table("T2", 0.47, 0.45, 0.15, 0.12)];
  const tr = new PersonTracker(16 / 9);
  // Sitting in the gap, a little more over Meja 2.
  let assoc: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 2000; ms += 100) {
    tr.update([box(0.445, 0.38, 0.06, 0.18)], ms);
    assoc = associate(tr.tracks, tables, [], ms);
  }
  const seatedAt = assoc.filter((a) => a.seated).map((a) => a.tableId);
  assert.deepEqual(seatedAt, ["T2"]);
});

test("a guest at a table that has no zone is not counted at the zone next to it", () => {
  const zone = table("T9", 0.01, 0.7, 0.09, 0.16);
  const unzoned = { x: 0.0, y: 0.5, w: 0.11, h: 0.12 };
  const tr = new PersonTracker(16 / 9);
  let assoc: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 2000; ms += 100) {
    // Upper body over the unzoned table, box ending in the zone's far half.
    tr.update([box(0.012, 0.52, 0.1, 0.22)], ms);
    assoc = associate(tr.tracks, [zone], [], ms, undefined, { others: [unzoned] });
  }
  assert.equal(assoc[0].tableId, null);
  assoc = associate(tr.tracks, [zone], [], 2100);
  assert.equal(assoc[0].tableId, "T9", "without the other table it would have been counted");
});

test("a seated guest missed for a few seconds comes back as the same, still seated, track", () => {
  const T1 = table("T1", 0.4, 0.4, 0.2, 0.15);
  const tr = new PersonTracker(16 / 9);
  const guest = box(0.45, 0.3, 0.08, 0.22);
  let assoc: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 3000; ms += 250) {
    tr.update([guest], ms);
    assoc = associate(tr.tracks, [T1], [], ms);
  }
  const id = assoc[0].trackId;
  const arrived = assoc[0].arrivedAt;
  assert.equal(assoc[0].seated, true);
  for (let ms = 3250; ms <= 6000; ms += 250) tr.update([], ms); // occluded by a waiter
  assert.equal(tr.tracks.length, 0);
  tr.update([box(0.452, 0.3, 0.08, 0.22)], 6250);
  assoc = associate(tr.tracks, [T1], [], 6250);
  assert.equal(assoc[0].trackId, id);
  assert.equal(assoc[0].seated, true);
  assert.equal(assoc[0].arrivedAt, arrived);
});

test("a seated guest who gets up and walks off marks their table as being left; one shifting in the seat does not", () => {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update([{ x: 0.36, y: 0.48, w: 0.06, h: 0.14 }], 0);
  const tr = new PersonTracker(16 / 9);
  let assoc: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 1500; ms += 100) {
    tr.update([box(0.35, 0.38, 0.07, 0.2)], ms);
    assoc = associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  assert.equal(assoc[0].seated, true);
  // Shifts a little in the seat: still their table.
  tr.update([box(0.36, 0.38, 0.07, 0.2)], 1600);
  assoc = associate(tr.tracks, tables, chairs.boxes(), 1600);
  assert.equal(leavingTables(tr.tracks, assoc, 1600).size, 0);
  // Stands up over half a second (the box grows taller), then walks away to the left, off the table.
  let left = new Set<string>();
  for (let ms = 1700; ms <= 4000; ms += 100) {
    const up = Math.min(1, (ms - 1600) / 500);
    const walk = Math.max(0, ms - 2100) * 0.00015;
    tr.update([box(0.35 - walk, 0.38 - 0.13 * up, 0.07 - 0.02 * up, 0.2 + 0.2 * up)], ms);
    assoc = associate(tr.tracks, tables, chairs.boxes(), ms);
    left = leavingTables(tr.tracks, assoc, ms);
  }
  assert.deepEqual([...left], ["T1"]);
});

test("smoothing is by time: 4 and 8 fps follow a moved person equally fast", () => {
  const follow = (stepMs: number) => {
    const tr = new PersonTracker(16 / 9);
    for (let ms = 0; ms <= 1000; ms += stepMs) tr.update([box(0.3, 0.3, 0.06, 0.2)], ms);
    for (let ms = 1000 + stepMs; ms <= 1500; ms += stepMs) tr.update([box(0.32, 0.3, 0.06, 0.2)], ms);
    return tr.tracks[0].box.x;
  };
  assert.ok(Math.abs(follow(250) - follow(125)) < 1e-9, `${follow(250)} vs ${follow(125)}`);
});

// ---- The fast (2.5 s) walk-off only on unambiguous departure ----------------

/** A guest seated at T1 for 1.5 s (box at x, on a chair); returns the tracker and the last association. */
function seatedAt(xs: number[]) {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update(xs.map((x) => ({ x: x + 0.01, y: 0.48, w: 0.06, h: 0.14 })), 0);
  const tr = new PersonTracker(16 / 9);
  let assoc: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 1500; ms += 100) {
    tr.update(xs.map((x) => box(x, 0.38, 0.07, 0.2)), ms);
    assoc = associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  return { tables, chairs, tr, assoc };
}

test("walk-off: a guest who vanishes in place (occluded, missed) is never a walk-off", () => {
  const { tables, chairs, tr } = seatedAt([0.35]);
  let left = new Set<string>();
  for (let ms = 1600; ms <= 4000; ms += 100) {
    tr.update([], ms);
    left = leavingTables(tr.tracks, associate(tr.tracks, tables, chairs.boxes(), ms), ms);
    assert.equal(left.size, 0, `${ms} ms`);
  }
});

test("walk-off: a box off the seat for a single frame is not leaving (sustained exit needed)", () => {
  const { tables, chairs, tr } = seatedAt([0.35]);
  for (let ms = 1600; ms <= 2600; ms += 100) {
    const x = ms === 1800 ? 0.31 : 0.35; // one frame half a body off, then back
    tr.update([box(x, 0.38, 0.07, 0.2)], ms);
    assert.equal(leavingTables(tr.tracks, associate(tr.tracks, tables, chairs.boxes(), ms), ms).size, 0, `${ms} ms`);
  }
});

test("walk-off: one guest walks off while another is still at the table: not a walk-off", () => {
  const { tables, chairs, tr } = seatedAt([0.35, 0.6]);
  let left = new Set<string>();
  for (let ms = 1600; ms <= 4500; ms += 100) {
    const up = Math.min(1, (ms - 1500) / 500);
    const walk = Math.max(0, ms - 2100) * 0.00015;
    // The first stands and walks away to the left; the second stays put in their seat.
    tr.update([box(0.35 - walk, 0.38 - 0.13 * up, 0.07 - 0.02 * up, 0.2 + 0.2 * up), box(0.6, 0.38, 0.07, 0.2)], ms);
    left = leavingTables(tr.tracks, associate(tr.tracks, tables, chairs.boxes(), ms), ms);
    assert.equal(left.size, 0, `${ms} ms: the table still has a guest`);
  }
});

test("walk-off: a track that hops onto a passer-by and walks off with them is not a walk-off", () => {
  const { tables, chairs, tr } = seatedAt([0.35]);
  let left = new Set<string>();
  let withoutGuard = false;
  for (let ms = 1600; ms <= 4500; ms += 100) {
    // At 1.6 s the box hops half its width in one frame (another person; the track keeps it), then drifts away to the left.
    const x = 0.315 - (ms - 1600) * 0.00008;
    tr.update([box(x, 0.38, 0.07, 0.2)], ms);
    const assoc = associate(tr.tracks, tables, chairs.boxes(), ms);
    // The same situation without the hop on record would read as walking off.
    const t = tr.tracks[0];
    withoutGuard ||= leavingTables([{ ...t, hist: [...t.hist], jumpAt: null }], assoc, ms).size > 0;
    left = leavingTables(tr.tracks, assoc, ms);
    assert.equal(left.size, 0, `${ms} ms`);
  }
  assert.equal(tr.tracks[0].id, "P1", "the hop stayed on the seated guest's track");
  assert.ok(tr.tracks[0].jumpAt !== null, "the hop was noticed");
  assert.ok(withoutGuard, "without the hop guard this would have been a walk-off");
});
