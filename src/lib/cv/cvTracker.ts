// People tracking for the live camera. Pure TypeScript (no browser APIs) so
// it is unit-tested (src/lib/__tests__/cvTracker.test.ts).
//
// - PersonTracker gives every person a lasting id (P1, P2…), smooths the box
//   (EMA, alpha 0.4 per 250 ms), keeps a hidden person for up to 1.0 s (coasting), and
//   measures speed (frame widths per second over the last 1.5 s) and posture
//   (box height / width on screen).
// - ChairMemory remembers chairs for 120 s, so a chair hidden behind the
//   guest sitting on it still counts.
// - associate() decides, per person, whether they are a SEATED GUEST and at
//   which ONE table (the best one), or a passer-by / member of staff.

import type { ROI } from "../types";
import { apronOf, clamp01, iou, polyBounds, quadFromRoi, type Pt, type Quad } from "./geometry";
import { PERSON_NMS_IOU, PERSON_PART_INSIDE, insideShare } from "./workerFilter";
import { ZONE_RULES, anchorsInside, freshZone, stepZone, timeInZone, type ZoneRules, type ZoneState } from "./zoneDwell";

export interface TrackBox extends ROI {
  score: number;
}

export interface Track {
  id: string;
  box: ROI;
  score: number;
  /** Running average of the detector's confidence (one sure frame on a coat or chair is not a guest). */
  conf: number;
  firstSeen: number;
  lastSeen: number;
  hits: number;
  /** Not seen this frame; the box is held where it was last seen. */
  coasting: boolean;
  /** Frame widths per second over the last 1.5 s; NaN until 0.4 s of history. */
  speed: number;
  /** On-screen height / width of the box (standing people are tall, seated ones squarer). */
  aspect: number;
  /** Speed has been low since (null while moving). */
  stillSince: number | null;
  /** Seated at a table on the previous frame (hysteresis). */
  seated: boolean;
  /** Seated without a break since (null while not seated). */
  seatedSince: number | null;
  /** Box aspect when they sat down (a guest who stands up grows taller). */
  seatAspect: number | null;
  /** The table this person last sat at, and when they were last seated there. */
  satAt: string | null;
  satUntil: number | null;
  /** Where their box was when last seated there. */
  satBox: ROI | null;
  /** The table whose seating apron the person is in, and since when (their arrival there). */
  apronTable: string | null;
  apronSince: number | null;
  /** Not walking since (null while walking): standing people must stay put a while to count. */
  quietSince: number | null;
  hist: { t: number; cx: number; cy: number }[];
  /** The last raw detection centre (before smoothing), to spot a box that hops onto someone else. */
  lastRaw: { t: number; cx: number; cy: number } | null;
  /** When the raw box last hopped faster than anyone walks (another person taking over the track). */
  jumpAt: number | null;
  /** Away from the seat they last sat in, without a break, since (see leavingTables). */
  offSeatSince: number | null;
  /** Which table's seating zone their hip or feet are confirmed in, debounced (see zoneDwell). */
  zone: ZoneState;
}

export interface TrackerConfig {
  alpha: number;
  coastMs: number;
  matchIou: number;
  historyMs: number;
  /** Below this speed (frame widths per second) a person counts as still. */
  stillSpeed: number;
  /**
   * Two-stage association (ByteTrack): detections at least this sure are
   * matched to every track first...
   */
  highScore: number;
  /**
   * ...then the less sure ones, down to this, only to seated guests left
   * unmatched (a guest leaning over their plate, half hidden, scores low for
   * a few frames). They never start a track.
   */
  lowScore: number;
  /** Overlap a low-score detection needs with the seated guest it keeps alive (IoU only, 0.5 as in ByteTrack). */
  lowMatchIou: number;
}

export const TRACKER_CONFIG: TrackerConfig = {
  alpha: 0.4,
  coastMs: 1_000,
  matchIou: 0.2,
  historyMs: 1_500,
  stillSpeed: 0.04,
  highScore: 0.45,
  lowScore: 0.15,
  lowMatchIou: 0.5,
};

/**
 * Two tracks seen on the same body this frame are one person (a duplicate
 * box that got its own id): the seated one, else the older one, keeps its id
 * and the other is dropped, never shown as a "Passerby / Staff" beside them.
 * Coasting tracks (not seen this frame) are left alone.
 */
export function oneTrackPerPerson<T extends { box: ROI; seated: boolean; firstSeen: number; coasting: boolean }>(tracks: T[]): T[] {
  const order = [...tracks].sort((a, b) => Number(b.seated) - Number(a.seated) || a.firstSeen - b.firstSeen);
  const drop = new Set<T>();
  const kept: T[] = [];
  for (const t of order) {
    if (t.coasting) continue;
    const same = kept.some((k) => iou(k.box, t.box) >= PERSON_NMS_IOU || insideShare(t.box, k.box) >= PERSON_PART_INSIDE || insideShare(k.box, t.box) >= PERSON_PART_INSIDE);
    if (same) drop.add(t);
    else kept.push(t);
  }
  return drop.size ? tracks.filter((t) => !drop.has(t)) : tracks;
}

/** Faster than this (own box sizes per second, raw) a box has jumped to another person: people walk at about 3, standing up moves it about 1. */
const JUMP_BOXES_PER_S = 4.5;
/** Walking off is believed only once someone has been away from their seat this long without a break. */
export const LEAVE_SUSTAIN_MS = 500;
/** Someone still at the table, seated or standing still there this long: the party has not left. */
export const LINGER_MS = 500;

/** A lost seated guest can be found again this long after their box was last seen. */
const REVIVE_MS = 20_000;
/** Seated at least this long, then vanished in place: the seat is held (see heldSeats). */
const HOLD_AFTER_MS = 4_000;

export class PersonTracker {
  tracks: Track[] = [];
  /** Seated guests whose box was lost lately (occluded, or missed for a few frames). */
  private lost: Track[] = [];
  lostTracks(): readonly Track[] {
    return this.lost;
  }
  private next = 1;

  /** `frameAspect`: video width / height (speed and posture are measured on screen). */
  constructor(
    public frameAspect = 16 / 9,
    private cfg: TrackerConfig = TRACKER_CONFIG,
  ) {}

  clear() {
    this.tracks = [];
    this.lost = [];
    this.next = 1;
  }

  /**
   * Guests who had been sitting a while and vanished where they sat, without
   * walking off: a waiter in front of them, or the detector missing someone
   * seen from behind. Their seat stays taken until they are found again
   * (or REVIVE_MS passes). Someone who stands up and walks away is a walker
   * before their box is lost, and is not held.
   */
  heldSeats(now: number): { trackId: string; tableId: string; arrivedAt: number | null }[] {
    return this.lost
      .filter((t) => now - t.lastSeen <= REVIVE_MS && t.apronTable && t.seatedSince !== null && t.lastSeen - t.seatedSince >= HOLD_AFTER_MS)
      .map((t) => ({ trackId: t.id, tableId: t.apronTable!, arrivedAt: t.apronSince }));
  }

  /**
   * One frame of person detections. `minNew`: least score that may start a
   * track or match like any other detection (the person-confidence setting).
   * Stage 1 matches the sure detections (>= highScore) to every track; stage 2
   * the rest of the usable ones (>= minNew) to the tracks left; stage 3 offers
   * the unsure ones (lowScore..minNew) only to seated guests still unmatched,
   * so a guest half hidden for a moment keeps their track without lowering the
   * bar for new people. Usable detections go first: a weak fragment where a
   * guest sat must not take their track from the detection of them standing
   * up. Tracks start from the usable detections left over.
   */
  update(dets: TrackBox[], now: number, minNew = 0, minStart = minNew): Track[] {
    const { alpha, coastMs, highScore, lowScore, lowMatchIou } = this.cfg;
    const used = new Set<number>();
    const matched = new Set<Track>();
    // A box much bigger or smaller than the track is someone else (a waiter
    // walking past a seated guest merges with them for a frame).
    const sameSize = (t: Track, d: ROI) => {
      const r = (d.w * d.h) / Math.max(1e-9, t.box.w * t.box.h);
      return r <= 2.5 && r >= 0.4;
    };
    const idx = (ok: (d: TrackBox) => boolean) => dets.map((d, i) => (ok(d) ? i : -1)).filter((i) => i >= 0);
    // Stage 1: sure detections, every track.
    this.matchGreedy(idx((d) => d.score >= highScore), this.tracks, dets, now, sameSize, matched, used);
    // Stage 2: the rest of the usable detections, the remaining tracks.
    this.matchGreedy(idx((d) => d.score >= minNew), this.tracks.filter((t) => !matched.has(t)), dets, now, sameSize, matched, used);
    // Stage 3: unsure detections keep unmatched seated guests alive (overlap only, no new tracks).
    const low = idx((d) => d.score >= lowScore && d.score < Math.min(highScore, minNew)).filter((i) => !used.has(i));
    const seatedLeft = this.tracks.filter((t) => !matched.has(t) && t.seated);
    const pairs: { t: Track; d: number; v: number }[] = [];
    for (const t of seatedLeft)
      for (const i of low) {
        const v = iou(t.box, dets[i]);
        if (v >= lowMatchIou && sameSize(t, dets[i])) pairs.push({ t, d: i, v });
      }
    pairs.sort((a, b) => b.v - a.v);
    for (const p of pairs)
      if (!matched.has(p.t) && !used.has(p.d)) this.apply(p.t, dets[p.d], now, alpha, matched, used, p.d, true);
    // 3. Unmatched tracks coast, then drop; unmatched detections start tracks.
    this.lost = this.lost.filter((t) => now - t.lastSeen <= REVIVE_MS && t.lastSeen <= now);
    this.tracks = this.tracks.filter((t) => {
      if (matched.has(t)) return true;
      t.coasting = true;
      const keep = now - t.lastSeen <= coastMs;
      if (!keep && t.seated) this.lost.push(t);
      return keep;
    });
    dets.forEach((d, i) => {
      if (used.has(i) || d.score < minNew) return;
      // Not sure enough to be a new person (a guest found again where they sat is still revived below).
      const fresh = d.score >= minStart;
      // A seated guest found again where they were lost keeps their id,
      // seat and arrival time (no new "guest" flickers in at the table).
      const back = this.lost.find((l) => iou(l.box, d) >= 0.3 && sameSize(l, d));
      if (back) {
        this.lost = this.lost.filter((l) => l !== back);
        back.hist = back.hist.filter((h) => now - h.t <= this.cfg.historyMs);
        this.apply(back, d, now, alpha, matched, used, i);
        this.tracks.push(back);
        return;
      }
      if (!fresh) return;
      const c = this.center(d);
      this.tracks.push({
        id: `P${this.next++}`,
        box: { x: d.x, y: d.y, w: d.w, h: d.h },
        score: d.score,
        conf: d.score,
        firstSeen: now,
        lastSeen: now,
        hits: 1,
        coasting: false,
        speed: NaN,
        aspect: this.aspectOf(d),
        stillSince: null,
        seated: false,
        seatedSince: null,
        seatAspect: null,
        satAt: null,
        satUntil: null,
        satBox: null,
        apronTable: null,
        apronSince: null,
        quietSince: null,
        hist: [{ t: now, cx: c.x, cy: c.y }],
        lastRaw: { t: now, cx: c.x, cy: c.y },
        jumpAt: null,
        offSeatSince: null,
        zone: freshZone(),
      });
    });
    this.tracks = oneTrackPerPerson(this.tracks);
    return this.tracks;
  }

  /** Greedy matching of the given detections to the given tracks: overlap first, then centroid distance. */
  private matchGreedy(
    pool: number[],
    tracks: Track[],
    dets: TrackBox[],
    now: number,
    sameSize: (t: Track, d: ROI) => boolean,
    matched: Set<Track>,
    used: Set<number>,
  ) {
    const { alpha, matchIou } = this.cfg;
    // 1. Overlap: greedy by IoU.
    const pairs: { t: Track; d: number; v: number }[] = [];
    for (const t of tracks)
      for (const i of pool) {
        const v = iou(t.box, dets[i]);
        if (v >= matchIou && sameSize(t, dets[i])) pairs.push({ t, d: i, v });
      }
    pairs.sort((a, b) => b.v - a.v);
    for (const p of pairs) if (!matched.has(p.t) && !used.has(p.d)) this.apply(p.t, dets[p.d], now, alpha, matched, used, p.d);
    // 2. Centroid distance, for fast movers or boxes that changed shape.
    const near: { t: Track; d: number; v: number }[] = [];
    for (const t of tracks) {
      if (matched.has(t)) continue;
      const tc = this.center(t.box);
      // A seated guest does not jump: only a walker may be found far off.
      const reach = Math.max(0.05, (t.seated ? 0.25 : 0.6) * Math.hypot(t.box.w * this.frameAspect, t.box.h));
      for (const i of pool) {
        if (used.has(i) || !sameSize(t, dets[i])) continue;
        const dc = this.center(dets[i]);
        const dist = Math.hypot((dc.x - tc.x) * this.frameAspect, dc.y - tc.y);
        if (dist <= reach) near.push({ t, d: i, v: dist });
      }
    }
    near.sort((a, b) => a.v - b.v);
    for (const p of near) if (!matched.has(p.t) && !used.has(p.d)) this.apply(p.t, dets[p.d], now, alpha, matched, used, p.d);
  }

  /** `keepConf`: a low-score detection that only keeps a seated guest's track alive leaves their confidence as it was. */
  private apply(t: Track, d: TrackBox, now: number, alpha: number, matched: Set<Track>, used: Set<number>, i: number, keepConf = false) {
    matched.add(t);
    used.add(i);
    // Smoothing by time, not by frame: alpha is the blend per REF_FRAME_MS,
    // so 4, 8 and 10 fps follow a person equally fast (a noisy box at 8 fps
    // no longer moves the track twice as quickly in real time).
    const gap = Math.min(1000, now - t.lastSeen);
    const k = gap > 0 ? gap / REF_FRAME_MS : 1;
    const a = 1 - Math.pow(1 - alpha, k);
    t.box = {
      x: a * d.x + (1 - a) * t.box.x,
      y: a * d.y + (1 - a) * t.box.y,
      w: a * d.w + (1 - a) * t.box.w,
      h: a * d.h + (1 - a) * t.box.h,
    };
    // A raw box that hops faster than anyone walks (in its own box sizes per
    // second) is another person taking the track over, not this one moving.
    const rc = this.center(d);
    if (t.lastRaw && gap > 0 && gap <= 400) {
      const hop = Math.hypot((rc.x - t.lastRaw.cx) / Math.max(1e-6, t.box.w), (rc.y - t.lastRaw.cy) / Math.max(1e-6, t.box.h));
      if ((hop * 1000) / gap > JUMP_BOXES_PER_S) t.jumpAt = now;
    }
    t.lastRaw = { t: now, cx: rc.x, cy: rc.y };
    if (!keepConf) {
      t.score = d.score;
      const b = 1 - Math.pow(0.75, k);
      t.conf = (1 - b) * t.conf + b * d.score;
    }
    t.lastSeen = now;
    t.hits++;
    t.coasting = false;
    t.aspect = this.aspectOf(t.box);
    const c = this.center(t.box);
    t.hist.push({ t: now, cx: c.x, cy: c.y });
    t.hist = t.hist.filter((h) => now - h.t <= this.cfg.historyMs);
    const first = t.hist[0];
    const dt = (now - first.t) / 1000;
    if (dt >= 0.4) {
      // y is in frame heights: divide by the aspect to measure in frame widths.
      t.speed = Math.hypot(c.x - first.cx, (c.y - first.cy) / this.frameAspect) / dt;
      if (t.speed < this.cfg.stillSpeed) t.stillSince ??= now;
      else t.stillSince = null;
    }
  }

  private center(r: ROI): Pt {
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }

  private aspectOf(r: ROI): number {
    return r.h / Math.max(1e-6, r.w * this.frameAspect);
  }
}

// ---------------------------------------------------------------------------
// Chair memory
// ---------------------------------------------------------------------------

export class ChairMemory {
  chairs: { box: ROI; lastSeen: number }[] = [];
  constructor(private ttlMs = 120_000) {}

  update(seen: ROI[], now: number) {
    for (const b of seen) {
      const m = this.chairs.find((c) => iou(c.box, b) > 0.3);
      if (m) {
        m.box = { x: 0.5 * b.x + 0.5 * m.box.x, y: 0.5 * b.y + 0.5 * m.box.y, w: 0.5 * b.w + 0.5 * m.box.w, h: 0.5 * b.h + 0.5 * m.box.h };
        m.lastSeen = now;
      } else this.chairs.push({ box: { ...b }, lastSeen: now });
    }
    this.chairs = this.chairs.filter((c) => now - c.lastSeen <= this.ttlMs);
  }

  clear() {
    this.chairs = [];
  }

  boxes(): ROI[] {
    return this.chairs.map((c) => c.box);
  }
}

// ---------------------------------------------------------------------------
// Seated guest vs passer-by / staff, and one table per guest
// ---------------------------------------------------------------------------

export interface SeatTable {
  id: string;
  quad: Quad;
  apron: Pt[];
  /** The table top is under 32 px in the camera's pixels (isLowResTable). */
  far?: boolean;
}

export interface SeatScore {
  /** 0..1 summary of the parts below (diagnostics). */
  score: number;
  /** Upper body over the table's seating perimeter (where a seated guest meets the table). */
  apron: number;
  /** 1: has not walked in the last 1.2 s (moved under half a body width). */
  still: number;
  /** 1: lower body on a chair (live or remembered). */
  chair: number;
  /** Seated framing: squarer box. */
  framing: number;
}

/** The smoothing rates (box alpha 0.4, confidence 0.25) are per this much time: one frame at 4 fps. */
const REF_FRAME_MS = 250;
/** A track this young (and seen fewer than 2 times) is not seated yet: one frame's box is not a person. */
const MIN_TRACK_AGE_MS = 500;
/** Still this long at a table before counting as seated there (people already there when the camera starts are exempt). */
const SIT_DOWN_MS = 1_000;
/** Above this on-screen height / width a person stands. */
export const STANDING_ASPECT = 2.2;
/** Walking: the box centre moved more than this share of its width within STILL_WINDOW_MS. */
const MOTION_FRAC = 0.45;
const STILL_WINDOW_MS = 1_200;
/** A track must be followed this long before it can count as still. */
const MIN_FOLLOW_MS = 400;

const interArea = (a: ROI, b: ROI) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** The box grown by `f` of its size on every side. */
const grow = (r: ROI, f: number): ROI => ({ x: r.x - r.w * f, y: r.y - r.h * f, w: r.w * (1 + 2 * f), h: r.h * (1 + 2 * f) });

/**
 * Moved less than half a body width over the last 1.2 s (and followed long
 * enough to tell). A track followed for less than the full window is held to
 * the same pace, not the same distance: a slow walker covers less than half a
 * body width in their first 0.4 s, but not at a sitting guest's pace.
 */
export function isStill(t: Track, now: number): boolean {
  const h = t.hist.filter((p) => now - p.t <= STILL_WINDOW_MS);
  if (!h.length || now - t.firstSeen < MIN_FOLLOW_MS) return false;
  const c = h[h.length - 1];
  const moved = Math.max(...h.map((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy)));
  const span = Math.min(1, (now - t.firstSeen) / STILL_WINDOW_MS);
  return moved <= MOTION_FRAC * Math.max(t.box.w, 0.08) * Math.max(span, 1 / 3);
}

/** The lower body is on a chair. */
export function onChair(t: Track, chairs: ROI[]): boolean {
  const lower: ROI = { x: t.box.x, y: t.box.y + t.box.h * 0.4, w: t.box.w, h: t.box.h * 0.6 };
  return chairs.some((c) => interArea(lower, c) / Math.max(1e-9, c.w * c.h) >= 0.3);
}

/**
 * How well a person fits one table. The upper body (top half of the box)
 * against the table's seating perimeter (its outline grown by 35% each
 * side): a guest on the far side shows their upper body above the table, a
 * guest on the near side leans over its edge; legs and chairs are below
 * either way. (Ported from the pipeline tuned on the café camera.)
 */
export function seatScore(t: Track, table: SeatTable, chairs: ROI[], now = t.lastSeen): SeatScore {
  const roi = polyBounds(table.quad);
  const upper: ROI = { x: t.box.x, y: t.box.y, w: t.box.w, h: t.box.h * 0.5 };
  const apron = clamp01(interArea(upper, grow(roi, 0.35)) / Math.max(1e-9, upper.w * upper.h));
  const still = isStill(t, now) ? 1 : 0;
  const chair = onChair(t, chairs) ? 1 : 0;
  const framing = clamp01((2.6 - t.aspect) / 1.0);
  return { score: 0.4 * apron + 0.25 * still + 0.2 * chair + 0.15 * framing, apron, still, chair, framing };
}

export interface Association {
  trackId: string;
  tableId: string | null;
  seated: boolean;
  /** Seat score at the best table (for the overlay and diagnostics). */
  seat: SeatScore | null;
  /** When the person arrived at that table (entered its apron). */
  arrivedAt: number | null;
  /** Time their hip or feet have been confirmed inside that table's seating zone (ms; 0 when not). */
  dwellMs: number;
}

export interface SeatRules {
  /** Least share of the upper body over the seating perimeter. */
  minApron: number;
  /**
   * Least average detector confidence to count as a guest: a coat on a
   * chair or a cluster of chairs is "a person" now and then, at low
   * confidence, for many seconds.
   */
  minConf: number;
  /** A standing person must be still this long, beside a table, before counting. */
  standingHoldMs: number;
  /** ...and, without a chair under them, this long. */
  standingNoChairMs: number;
  /** Added to minConf for a box cut off by the picture's edge (default 0.1). */
  edgeConfBoost?: number;
}

export const SEAT_RULES: SeatRules = { minApron: 0.3, minConf: 0.42, standingHoldMs: 4_000, standingNoChairMs: 10_000, edgeConfBoost: 0.1 };

/**
 * The fallback detector (COCO-SSD, when D-FINE cannot load) scores the same
 * people lower: an unobstructed seated guest at about 0.49, a guest cut off by
 * the picture's edge around 0.45. Its bars are scaled down to match, so a
 * foreground diner at the edge is not held to a 0.52 bar it can never reach.
 */
export const FALLBACK_SCORE_SCALE = 0.85;
export const FALLBACK_SEAT_RULES: SeatRules = { ...SEAT_RULES, minConf: 0.36, edgeConfBoost: 0.04 };

/** The box is cut off by the picture's edge: its shape says nothing about posture. */
const atEdge = (r: ROI) => r.x <= 0.005 || r.x + r.w >= 0.995 || r.y + r.h >= 0.995;

export interface AssociateOptions {
  /** Video width / height: distances are measured on screen. */
  aspect?: number;
  /**
   * Tables the detector sees that have no zone. They compete for people
   * like zones do; whoever sits at one is counted at no zone.
   */
  others?: ROI[];
  /** Anchor-zone triggering and its entry/exit debounce (see zoneDwell). */
  zone?: ZoneRules;
}

/**
 * A person's seating zone at a table: the table's seating perimeter (apron,
 * upper corners first) with its lower edge pushed down by 40% of the
 * person's own box height. A guest on the near side of a table sits in front
 * of its edge, and how far below the edge their hip appears grows with how
 * big they are on screen (a steep camera close to them), not with the table.
 */
export function seatZone(apron: Pt[], personH: number): Pt[] {
  return apron.map((p, i) => (i < 2 ? p : { x: p.x, y: p.y + 0.4 * personH }));
}

/** On-screen distance (in picture heights) from a point to a box; 0 inside. */
function edgeDist(x: number, y: number, r: ROI, aspect: number): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w)) * aspect;
  const dy = Math.max(r.y - y, 0, y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/**
 * Each person goes to at most ONE table, zoned or not. Candidates are the
 * tables whose seating perimeter (outline grown 35% each side) covers the
 * upper body; of those, the table whose edge is nearest the upper body wins
 * (a guest sits at a table's edge; a big table's wide perimeter must not
 * pull in the guest of a small one next to it). So a guest sitting between
 * Meja 1 and Meja 2 is counted once, and a guest at an unzoned table at no
 * zone. Seated = not walking, or on a chair. Standing people (tall box)
 * pausing beside a table, staff and passers-by, only count after standing
 * still there for 4 s with a chair under them (10 s without).
 */
export function associate(
  tracks: Track[],
  tables: SeatTable[],
  chairs: ROI[],
  now: number,
  rules: SeatRules = SEAT_RULES,
  opts: AssociateOptions = {},
): Association[] {
  const aspect = opts.aspect ?? 16 / 9;
  const zr = opts.zone ?? ZONE_RULES;
  // Once per frame per track: which table's seating zone their anchors are in
  // (a held box of a person missed this frame is absent, not outside).
  const observe = (t: Track, table: SeatTable | null) =>
    stepZone(t.zone, t.coasting ? undefined : table && anchorsInside(t.box, seatZone(table.apron, t.box.h), zr) ? table.id : null, now, zr);
  type Cand = { table: SeatTable | null; roi: ROI; apron: Pt[] };
  const cands: Cand[] = [
    ...tables.map((t) => ({ table: t, roi: polyBounds(t.quad), apron: t.apron })),
    ...(opts.others ?? []).map((roi) => ({ table: null, roi, apron: apronOf(quadFromRoi(roi)) })),
  ];
  return tracks.map((t) => {
    const upper: ROI = { x: t.box.x, y: t.box.y, w: t.box.w, h: t.box.h * 0.5 };
    const ux = upper.x + upper.w / 2,
      uy = upper.y + upper.h / 2;
    let best: { c: Cand; frac: number; key: number; farSide?: boolean } | null = null;
    // Tables whose seating zone holds the person's hip or feet come first: a
    // guest whose head is nearer the next table's edge (a table behind them on
    // screen) still sits at the one their body is at. Between two calibrated
    // zones, one whose own seating perimeter holds them beats one that only
    // reaches them by the extension below its near edge (seatZone): a guest on
    // the far side of one table has their hip just below the table behind them
    // on screen. Tables the detector found by itself (no zone) are not
    // calibrated and get no such priority. Nearest edge decides among the
    // rest, or among all when no zone holds them.
    const reached = cands.filter((c) => anchorsInside(t.box, seatZone(c.apron, t.box.h), zr));
    const zoneOwn = reached.filter((c) => c.table && anchorsInside(t.box, c.apron, zr));
    const anchored = new Set(zoneOwn.length ? reached.filter((c) => !c.table || zoneOwn.includes(c)) : reached);
    for (const c of cands) {
      if (anchored.size && !anchored.has(c)) continue;
      const per = grow(c.roi, 0.35);
      const frac = clamp01(interArea(upper, per) / Math.max(1e-9, upper.w * upper.h));
      const centreIn = ux >= per.x && ux <= per.x + per.w && uy >= per.y && uy <= per.y + per.h;
      if (frac <= rules.minApron && !centreIn) continue;
      // Nearest edge first; coverage breaks ties (both 0: overlapping
      // outlines). The table the person is already at gets a margin, so a
      // guest between two tables does not flip back and forth.
      const key = edgeDist(ux, uy, c.roi, aspect) - 0.02 * frac - (c.table && c.table.id === t.apronTable ? 0.025 : 0);
      if (!best || key < best.key) best = { c, frac, key };
    }
    if (!best) {
      // Seated on the far side, facing the camera: the table hides the lower
      // body, so the box ends well inside the table's far half and sits over
      // it. (Someone standing behind the table ends at its back edge.)
      const bottom = t.box.y + t.box.h;
      let over0 = 0;
      for (const c of cands) {
        const roi = c.roi;
        if (bottom < roi.y + roi.h * 0.2 || bottom > roi.y + roi.h * 0.6) continue;
        const over = (Math.min(t.box.x + t.box.w, roi.x + roi.w) - Math.max(t.box.x, roi.x)) / Math.max(1e-9, t.box.w);
        if (over < 0.3 || over <= over0) continue;
        over0 = over;
        best = { c, frac: over, key: 0, farSide: true };
      }
    }
    const table = best?.c.table ?? null;
    if (!best || !table) {
      observe(t, null);
      t.seated = false;
      t.seatedSince = null;
      t.apronTable = t.apronSince = null;
      t.quietSince = null;
      return { trackId: t.id, tableId: null, seated: false, seat: null, arrivedAt: null, dwellMs: 0 };
    }
    const inZone = observe(t, table) === table.id;
    const seat = { ...seatScore(t, table, chairs, now), apron: best.frac };
    if (t.apronTable !== table.id) {
      t.apronTable = table.id;
      t.apronSince = now;
      t.seated = false;
      t.quietSince = null; // still at the last table is not still at this one
    }
    const still = seat.still === 1;
    t.quietSince = still ? (t.quietSince ?? now) : null;
    // Behind a table the chair is hidden: a chair box there is someone else's.
    // A box cut off by the picture's edge is a partial view: it needs to be surer.
    const minConf = rules.minConf + (atEdge(t.box) ? (rules.edgeConfBoost ?? 0.1) : 0);
    let seated = (still || (seat.chair === 1 && !best.farSide)) && t.conf >= (t.seated ? minConf - 0.05 : minConf);
    // Only someone whose hip or feet are confirmed inside the table's seating
    // zone sits there (3 frames running, also for people already in view when
    // the camera starts): an aisle walker's upper body over a table's edge
    // never seats them. Leaving takes 3 frames outside too, so one frame of a
    // flickering box does not stand a guest up.
    if (!inZone) seated = false;
    // A box held through a missed frame, or seen only once or twice, keeps
    // a guest seated but never seats anyone new.
    if (!t.seated && (t.coasting || t.hits < 2 || now - t.firstSeen < MIN_TRACK_AGE_MS)) seated = false;
    // Sitting down at a table takes a moment there: someone walking past a
    // row of tables is not seated at each one in turn.
    if (!t.seated && seated && (t.quietSince === null || now - t.quietSince < SIT_DOWN_MS) && now - t.firstSeen >= SIT_DOWN_MS) seated = false;
    // People in view from the start skip that wait, but only if they are
    // still: a chair under someone walking past at camera start is not a seat.
    if (!t.seated && seated && !still && now - t.firstSeen < SIT_DOWN_MS) seated = false;
    const standing = t.aspect > STANDING_ASPECT && !atEdge(t.box);
    // At a far table (a few pixels deep on screen) only the point where the
    // table cuts their box off is in the zone, their hip is not: the box's
    // shape says nothing about posture (someone standing at the shelves behind
    // it looks like a guest seated at it), so they need the proof a standing
    // person needs. At a well-seen table the same box is a guest on the far
    // side, facing the camera, and sits where their box ends on the table.
    const legsHidden = !standing && !!table.far && !anchorsInside(t.box, seatZone(table.apron, t.box.h), { anchors: ["SEAT"], requireAll: true });
    // Sat down, now standing up: on their way out (or to the counter).
    if (seated && t.seated && standing && t.seatAspect !== null && t.seatAspect < STANDING_ASPECT - 0.2) seated = false;
    if (seated && (standing || legsHidden) && !t.seated) {
      const quietFor = t.quietSince === null ? 0 : now - t.quietSince;
      seated = quietFor >= rules.standingHoldMs && (seat.chair === 1 || quietFor >= rules.standingNoChairMs);
    }
    if (seated && !t.seated) t.seatAspect = t.aspect;
    t.seated = seated;
    t.seatedSince = seated ? (t.seatedSince ?? now) : null;
    if (seated) {
      t.satAt = table.id;
      t.satUntil = now;
      t.satBox = { ...t.box };
    }
    return { trackId: t.id, tableId: table.id, seated, seat, arrivedAt: t.apronSince, dwellMs: inZone ? timeInZone(t.zone, now) : 0 };
  });
}

/**
 * Tables a party has visibly walked away from (the fast 2.5 s departure).
 * Only on unambiguous evidence; anything less leaves the table on the full
 * away grace (8 s):
 * - someone who sat there within the last 10 s is seen (not a held box),
 *   no longer at that table, half a body or more off their seat, for
 *   LEAVE_SUSTAIN_MS without a break, and no closer to it than when they
 *   got up (moving away, not a box flickering off the seat for a frame);
 * - their box did not hop onto someone else lately (an id switch to a
 *   passer-by walks "away" with that person);
 * - and nobody else is still at the table, seated or standing still there
 *   (a guest whose box changed shape is still a guest).
 * Called once per frame: it keeps each track's offSeatSince.
 */
export function leavingTables(tracks: Track[], assoc: Association[], now: number): Set<string> {
  const byId = new Map(assoc.map((a) => [a.trackId, a]));
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const leavers = new Map<string, Set<string>>();
  for (const t of tracks) {
    const b = t.satBox;
    const off = (cx: number, cy: number) => (b ? Math.hypot((cx - b.x - b.w / 2) / b.w, (cy - b.y - b.h / 2) / b.h) : 0);
    const here = { cx: t.box.x + t.box.w / 2, cy: t.box.y + t.box.h / 2 };
    const away =
      !!t.satAt && t.satUntil !== null && !!b && now - t.satUntil <= 10_000 && !t.coasting && byId.get(t.id)?.tableId !== t.satAt && off(here.cx, here.cy) >= 0.5;
    if (!away) {
      t.offSeatSince = null;
      continue;
    }
    t.offSeatSince ??= now;
    if (now - t.offSeatSince < LEAVE_SUSTAIN_MS) continue;
    if (t.jumpAt !== null && now - t.jumpAt <= 10_000) continue;
    // Moving away: no closer to the seat now than when they first got off it.
    const start = t.hist.find((h) => h.t >= t.offSeatSince!) ?? t.hist[0];
    if (start && off(here.cx, here.cy) + 1e-9 < off(start.cx, start.cy)) continue;
    const set = leavers.get(t.satAt!) ?? new Set<string>();
    set.add(t.id);
    leavers.set(t.satAt!, set);
  }
  const out = new Set<string>();
  for (const [tableId, ids] of leavers) {
    const someoneStays = assoc.some((a) => {
      if (a.tableId !== tableId || ids.has(a.trackId)) return false;
      const k = trackById.get(a.trackId);
      if (!k || k.coasting) return false;
      return a.seated || (k.quietSince !== null && now - k.quietSince >= LINGER_MS);
    });
    if (!someoneStays) out.add(tableId);
  }
  return out;
}
