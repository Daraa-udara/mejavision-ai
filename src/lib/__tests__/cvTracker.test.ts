import { test } from "node:test";
import assert from "node:assert/strict";
import { ChairMemory, FALLBACK_SCORE_SCALE, FALLBACK_SEAT_RULES, PersonTracker, SEAT_RULES, associate, leavingTables, seatZone, type SeatTable } from "../cv/cvTracker";
import { apronOf, canonicalQuad, quadFromRoi, type Pt, type Quad } from "../cv/geometry";
import type { ROI } from "../types";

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

// ---- ByteTrack two-stage association and anchor-zone seating ------------------

/** A guest seated at T1 for 2 s at full confidence; returns the tracker and tables. */
function seatedGuest() {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update([{ x: 0.36, y: 0.48, w: 0.06, h: 0.14 }], 0);
  const tr = new PersonTracker(16 / 9);
  for (let ms = 0; ms <= 2000; ms += 100) {
    tr.update([box(0.35, 0.38, 0.07, 0.2)], ms, 0.35);
    associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  return { tr, tables, chairs };
}

test("two-stage: unsure detections (0.15-0.45) keep a seated guest's track, id and confidence through 2 s of low scores", () => {
  const { tr, tables, chairs } = seatedGuest();
  const id = tr.tracks[0].id;
  const conf = tr.tracks[0].conf;
  let a: ReturnType<typeof associate> = [];
  // Leaning over the plate, half hidden: the detector is unsure for 2 s (longer than the 1 s coast).
  for (let ms = 2100; ms <= 4100; ms += 100) {
    tr.update([box(0.351, 0.385, 0.07, 0.19, 0.25)], ms, 0.35);
    a = associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  assert.equal(tr.tracks.length, 1);
  assert.equal(tr.tracks[0].id, id, "same guest");
  assert.equal(tr.tracks[0].coasting, false);
  assert.equal(tr.tracks[0].conf, conf, "low scores do not drag the confidence down");
  assert.equal(a[0].seated, true);
  assert.ok(a[0].dwellMs >= 3_500, "dwell kept running");
});

test("two-stage control: below the low score the same guest coasts and is lost after 1 s", () => {
  const { tr } = seatedGuest();
  for (let ms = 2100; ms <= 4100; ms += 100) tr.update([box(0.351, 0.385, 0.07, 0.19, 0.1)], ms, 0.35);
  assert.equal(tr.tracks.length, 0);
});

test("two-stage: an unsure detection never starts a person (the bar for new people stays at the setting)", () => {
  const tr = new PersonTracker(16 / 9);
  for (let ms = 0; ms <= 1000; ms += 100) tr.update([box(0.2, 0.3, 0.06, 0.2, 0.3)], ms, 0.35);
  assert.equal(tr.tracks.length, 0, "a coat on a chair at 0.30 for a second is not a guest");
  // Nor does it keep a STANDING (unseated) person alive.
  tr.update([box(0.7, 0.2, 0.045, 0.45, 0.9)], 1100, 0.35);
  for (let ms = 1200; ms <= 2600; ms += 100) tr.update([box(0.7, 0.2, 0.045, 0.45, 0.3)], ms, 0.35);
  assert.equal(tr.tracks.length, 0);
});

test("passer-by at camera start: walking slowly past in front of a table, over a chair, is never seated", () => {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update([{ x: 0.45, y: 0.65, w: 0.08, h: 0.15 }], 0);
  const tr = new PersonTracker(16 / 9);
  let seatedEver = false,
    atTable = 0,
    dwell = 0;
  // In view from the first frame (no sit-down wait for people already there),
  // upper body over the table top on screen, lower body over a chair, walking.
  for (let ms = 0; ms <= 1500; ms += 100) {
    tr.update([box(0.38 + ms * 0.00012, 0.43, 0.12, 0.4)], ms, 0.35); // a slow walk (one body width a second)
    const [a] = associate(tr.tracks, tables, chairs.boxes(), ms);
    seatedEver ||= a.seated;
    if (a.tableId === "T1") atTable++;
    dwell = Math.max(dwell, a.dwellMs);
  }
  assert.ok(atTable > 10, "matched to the table by its upper body...");
  // On screen this is where a guest on the near side sits (hip just below the
  // table edge), so the seating zone takes them in: only walking keeps them out.
  assert.ok(dwell > 0, "...and inside its seating zone");
  assert.equal(seatedEver, false, "...but never seated: they keep walking");
});

test("anchors pick the table: a guest whose head is nearer the table behind them sits at the one their body is at", () => {
  // Two tables stacked on screen (the far one higher up), a guest seated at
  // the near one with their head close to the far one's front edge.
  const tables = [table("FAR", 0.4, 0.2, 0.2, 0.08), table("NEAR", 0.4, 0.42, 0.25, 0.15)];
  const chairs = new ChairMemory();
  const tr = new PersonTracker(16 / 9);
  let a: ReturnType<typeof associate> = [];
  for (let ms = 0; ms <= 2000; ms += 100) {
    tr.update([box(0.4, 0.27, 0.08, 0.28)], ms, 0.35);
    a = associate(tr.tracks, tables, chairs.boxes(), ms);
  }
  assert.equal(a[0].tableId, "NEAR");
  assert.equal(a[0].seated, true);
});

// Hidden legs: a box that ends where a table cuts it off. Geometry from the
// two clips: a man at the shelves behind the far back table (640x360), and a
// guest on the far side of the left wall table, facing the camera (848x480).
const hiddenLegs = (far: boolean, tableRoi: ROI, person: ROI, aspect: number) => {
  const quad = quadFromRoi(tableRoi);
  const tables: SeatTable[] = [{ id: "T", quad, apron: apronOf(quad), far }];
  const chairs = new ChairMemory();
  const tr = new PersonTracker(aspect);
  let atTable = 0;
  let firstSeated: number | null = null;
  for (let ms = 0; ms <= 5000; ms += 250) {
    tr.update([{ ...person, score: 0.9 }], ms, 0.35);
    const [a] = associate(tr.tracks, tables, chairs.boxes(), ms, undefined, { aspect });
    if (a.tableId) atTable++;
    if (a.seated) firstSeated ??= ms;
  }
  return { atTable, firstSeated };
};
const SHELVES = { t: { x: 260 / 640, y: 41 / 360, w: 77 / 640, h: 13 / 360 }, p: { x: 271 / 640, y: 1 / 360, w: 24 / 640, h: 44 / 360 }, aspect: 16 / 9 };
const FAR_SIDE = { t: { x: 25 / 848, y: 160 / 480, w: 55 / 848, h: 40 / 480 }, p: { x: 35 / 848, y: 68 / 480, w: 67 / 848, h: 102 / 480 }, aspect: 848 / 480 };

test("legs hidden by a far table (under 32 px): standing still at the shelves behind it 5 s is not seated", () => {
  const r = hiddenLegs(true, SHELVES.t, SHELVES.p, SHELVES.aspect);
  assert.ok(r.atTable > 15, "matched to the table");
  assert.equal(r.firstSeated, null);
});

test("legs hidden by a well-seen table: a guest on its far side, facing the camera, is seated at once (the far-table rule stays out)", () => {
  const r = hiddenLegs(false, FAR_SIDE.t, FAR_SIDE.p, FAR_SIDE.aspect);
  assert.ok(r.atTable > 15);
  assert.equal(r.firstSeated, 500);
});

test("anchors pick the table: a guest on the far side of one table, hip just below the table behind them on screen, sits at their own", () => {
  // Restaurant clip (640x360): a diner behind the mid-right table, facing the
  // camera; their box ends at its back edge, below the upper-mid table.
  const W = 640, H = 360;
  const zone = (id: string, q: [number, number][]): SeatTable => {
    const quad = q.map(([x, y]) => ({ x: x / W, y: y / H })) as unknown as SeatTable["quad"];
    return { id, quad, apron: apronOf(quad) };
  };
  const tables = [
    zone("T2", [[354, 154], [421, 140], [518, 166], [400, 195]]),
    zone("T3", [[277, 91], [367, 84], [395, 98], [288, 116]]),
  ];
  const chairs = new ChairMemory();
  const tr = new PersonTracker(W / H);
  const seenAt = new Set<string | null>();
  let seated: string | null = null;
  for (let ms = 0; ms <= 3000; ms += 250) {
    tr.update([{ x: 358 / W, y: 95 / H, w: 63 / W, h: 58 / H, score: 0.9 }], ms, 0.35);
    const [a] = associate(tr.tracks, tables, chairs.boxes(), ms, undefined, { aspect: W / H });
    seenAt.add(a.tableId);
    if (a.seated) seated = a.tableId;
  }
  assert.deepEqual([...seenAt], ["T2"]);
  assert.equal(seated, "T2");
});

test("a guest already seated when the camera starts is seated within 0.5 s (3-frame entry, no sit-down wait)", () => {
  const tables = [table("T1", 0.4, 0.45, 0.2, 0.15)];
  const chairs = new ChairMemory();
  chairs.update([{ x: 0.36, y: 0.48, w: 0.06, h: 0.14 }], 0);
  const tr = new PersonTracker(16 / 9);
  let firstSeated: number | null = null;
  for (let ms = 0; ms <= 1000; ms += 100) {
    tr.update([box(0.35, 0.38, 0.07, 0.2)], ms, 0.35);
    if (associate(tr.tracks, tables, chairs.boxes(), ms)[0].seated) firstSeated ??= ms;
  }
  assert.equal(firstSeated, 500);
});

test("fallback detector: a seated diner cut off by the right and bottom edge at ~0.45 confidence still seats", () => {
  // Foreground table at the bottom right; the diner's box runs off the picture's right and bottom edges.
  const tables = [table("T1", 0.7, 0.55, 0.2, 0.2)];
  const seatsWith = (rules: typeof SEAT_RULES, minNew: number) => {
    const tr = new PersonTracker(16 / 9);
    let last: ReturnType<typeof associate> = [];
    for (let ms = 0; ms <= 2500; ms += 100) {
      tr.update([box(0.88, 0.6, 0.12, 0.4, 0.45)], ms, minNew);
      last = associate(tr.tracks, tables, [], ms, rules);
    }
    return last[0];
  };
  const fb = seatsWith(FALLBACK_SEAT_RULES, 0.35 * FALLBACK_SCORE_SCALE);
  assert.equal(fb.tableId, "T1");
  assert.equal(fb.seated, true, "fallback bar at the edge: 0.36 + 0.04 = 0.40");
  // The same guest under D-FINE's bars (0.42 + 0.1 at the edge = 0.52) is not: D-FINE scores such a guest far higher.
  assert.equal(seatsWith(SEAT_RULES, 0.35).seated, false);
});

/** Every order the 4 corners can be clicked in. */
function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

test("seat zone: the same whatever order the table's corners were clicked in (0, 1 far edge; 2, 3 near edge)", () => {
  // A table top seen at an angle (trapezoid), like the demo's foreground table.
  const q: Quad = [{ x: 0.745, y: 0.597 }, { x: 0.905, y: 0.706 }, { x: 0.844, y: 0.906 }, { x: 0.598, y: 0.711 }];
  const want = seatZone(apronOf(canonicalQuad(q)), 0.3);
  const near = (a: Pt[], b: Pt[]) => a.every((p, i) => Math.abs(p.x - b[i].x) < 1e-9 && Math.abs(p.y - b[i].y) < 1e-9);
  const orders = permutations(q);
  assert.equal(orders.length, 24);
  for (const o of orders) {
    const c = canonicalQuad(o);
    assert.ok(c[0].y + c[1].y <= Math.min(c[1].y + c[2].y, c[2].y + c[3].y, c[3].y + c[0].y), "corners 0, 1 are the far (top) edge");
    assert.ok(near(seatZone(apronOf(o as Quad), 0.3), want), `click order ${JSON.stringify(o)}`);
  }
  // The near edge is the one pushed down by 40% of the person's height.
  const z = seatZone(apronOf(q), 0.3);
  const a = apronOf(q);
  assert.ok(Math.abs(z[2].y - a[2].y - 0.12) < 1e-9 && z[0].y === a[0].y);
});
