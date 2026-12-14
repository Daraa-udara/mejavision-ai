// When a seated party with no dish detected gets an AI Dish Verify check.
// Pure (no browser), so it is unit-tested on its own.
//
// Three triggers, decided by geometry and by when the party was first seen,
// never by which table it is:
//   - "lowres":  the table top is narrower than COCO's small-object bound
//                (32 px) in the camera's own pixels, so any dish on it is far
//                below what a COCO-trained detector finds reliably, zoomed or
//                not (zooming adds no detail). Asked as soon as the party is
//                confirmed.
//   - "boot":    the party was already seated when the camera started (it
//                joined mid-service), so it may well have been served
//                before we could see it. Asked as soon as it is confirmed.
//   - "waiting": a party that walked in while we watched, on a table we can
//                see well, waiting WAIT_VERIFY_MS with nothing detected.
// One follow-up ("retry") after RETRY_AFTER_MS when the answer settled
// nothing (unclear, empty, unsure or failed), at most MAX_WAIT_CHECKS per
// seating, and never two in flight for one table.
//
// How much one "food or drinks" answer counts (aiFoodCounts): on a far table
// the detector is blind, so one sure answer is the evidence. On a table it
// sees well and finds nothing, the AI contradicts a working detector, so a
// second sure answer from a later frame must agree (a fast model can mistake
// papers or a menu for plates).

/** COCO's "small object" bound (objects under 32×32 px): a table top narrower than this hides its dishes from the detector. */
export const LOW_RES_TABLE_PX = 32;
/** A newly arrived party on a well-seen table waits this long with no dish before the AI is asked. */
export const WAIT_VERIFY_MS = 10_000;
/** A follow-up check, when the first settled nothing, comes this long after it. */
export const RETRY_AFTER_MS = 9_000;
/** Checks per seating for a party with no dish (first + follow-up). */
export const MAX_WAIT_CHECKS = 2;

export type WaitReason = "lowres" | "blind" | "boot" | "waiting" | "retry";

export interface WaitChecks {
  /** Checks asked this seating. */
  count: number;
  /** When the last one was asked. */
  lastAt: number | null;
  /** The last answer settled it (food or drinks seen surely, or personal items only). */
  settled: boolean;
  inFlight: boolean;
  /** Sure "food or drinks" answers so far this seating. */
  foodVotes: number;
  /** Checks that got no answer at all (every model busy, or offline): they do not use up MAX_WAIT_CHECKS. */
  failures: number;
  /** The last check got no answer: it is asked again sooner (FAILED_RETRY_MS). */
  lastFailed: boolean;
}

export const freshChecks = (): WaitChecks => ({ count: 0, lastAt: null, settled: false, inFlight: false, foodVotes: 0, failures: 0, lastFailed: false });

/** A check that got no answer (not an "unclear" one) is asked again this soon... */
export const FAILED_RETRY_MS = 3_000;
/** ...at most this many times a seating (the AI is down: the camera carries on alone). */
export const MAX_FAILED_CHECKS = 3;

/**
 * A blind camera (the fallback detector with no working table check: it cannot
 * see a dish on any table) keeps asking this often once the quick retries or
 * the 2 checks are spent: the AI is its only food signal, giving up would
 * leave a served party waiting for good.
 */
export const BLIND_RETRY_MS = 30_000;

/** A "food or drinks" answer counts only this sure. */
export const AI_DISH_CONFIDENCE = 0.65;

/** Sure food answers needed before the AI alone makes it a served table. */
export const foodVotesNeeded = (far: boolean) => (far ? 1 : 2);

/**
 * Whether this answer (with the sure food answers before it this seating)
 * makes the table a served one.
 */
export function aiFoodCounts(o: { verdict: string; confidence: number; far: boolean; blind?: boolean; priorVotes: number }): boolean {
  if (o.verdict !== "food_or_drinks" || o.confidence < AI_DISH_CONFIDENCE) return false;
  // A blind camera has no detector for the AI to contradict: one sure answer, as on a far table.
  return o.priorVotes + 1 >= foodVotesNeeded(o.far || !!o.blind);
}

/** The table top's shorter side, in the camera's own pixels, is under the detector's floor. */
export function isLowResTable(bounds: { w: number; h: number }, videoW: number, videoH: number): boolean {
  if (!videoW || !videoH) return false;
  return Math.min(bounds.w * videoW, bounds.h * videoH) < LOW_RES_TABLE_PX;
}

export function waitingTrigger(o: {
  waiting: boolean;
  /** The detector (or an earlier AI answer) already has a dish here. */
  dish: boolean;
  /** How long the party has been waiting (since confirmation). */
  waitingMs: number;
  lowRes: boolean;
  /** The camera cannot see dishes on any table (BLIND_RETRY_MS). */
  blind?: boolean;
  /** The party was seated when the camera started. */
  boot: boolean;
  checks: WaitChecks;
  now: number;
}): WaitReason | null {
  const c = o.checks;
  if (!o.waiting || o.dish || c.inFlight || c.settled) return null;
  // The last check got no answer at all: the same question again, sooner.
  const since = c.lastAt === null ? Infinity : o.now - c.lastAt;
  const slowRetry = o.blind && since >= BLIND_RETRY_MS ? "retry" : null;
  if (c.lastFailed) return c.failures < MAX_FAILED_CHECKS ? (since >= FAILED_RETRY_MS ? "retry" : null) : slowRetry;
  if (c.count === 0) {
    if (o.lowRes) return "lowres";
    if (o.blind) return "blind";
    if (o.boot) return "boot";
    return o.waitingMs >= WAIT_VERIFY_MS ? "waiting" : null;
  }
  if (c.count < MAX_WAIT_CHECKS && c.lastAt !== null && o.now - c.lastAt >= RETRY_AFTER_MS) return "retry";
  return slowRetry;
}

/**
 * A table that just turned "needs cleaning" is asked about only when the local
 * evidence is weak: a far table (the detector is blind there), or one where
 * the detector itself names nothing (only the table-top change check, or
 * nothing at all). Cups, plates or bowls the detector names on a well-seen
 * table already say "leftovers"; asking again only spends quota.
 */
export function cleaningCheckNeeded(o: { far: boolean; directLeftovers: boolean }): boolean {
  return o.far || !o.directLeftovers;
}

/** Startup scan: every table is zoomed at least this many times... */
export const STARTUP_LOOKS = 4;
/** ...within the first this many ms after the camera starts. */
export const STARTUP_SCAN_MS = 2_000;

/**
 * Zoomed table crops per frame during the startup scan: just enough, at the
 * frame rate actually running, for every table to be looked at STARTUP_LOOKS
 * times in STARTUP_SCAN_MS (spread over the frames instead of all at once, so
 * the live picture never stalls), and never fewer than the usual rotation.
 * 10 tables: 5 per frame at 4 fps, 3 at 8 fps, 2 at 10 fps.
 */
export function startupCropsPerFrame(o: { tables: number; frameMs: number; usual: number }): number {
  const frames = Math.max(1, Math.floor(STARTUP_SCAN_MS / Math.max(1, o.frameMs)));
  return Math.min(o.tables, Math.max(o.usual, Math.ceil((STARTUP_LOOKS * o.tables) / frames)));
}

/** Live startup: as many zoomed crops a frame as fit in the zoom budget at the measured cost of one (never fewer than usual, never more than every table). */
export function liveStartupCrops(o: { tables: number; budgetMs: number; perCropMs: number; usual: number }): number {
  return Math.min(o.tables, Math.max(o.usual, Math.floor(o.budgetMs / Math.max(1, o.perCropMs))));
}

/**
 * Startup zoom order. Tables still owed close looks come first, fewest looks
 * first, and at equal looks the free tables (leftovers to find) before the
 * occupied ones. A table whose party is already confirmed (waiting, with its
 * dish the AI's to check, or dining) needs only two looks; the rest of its
 * share goes to the tables that could still be hiding leftovers.
 */
export function startupOrder<T extends { phase: string; looks: number }>(tables: T[]): T[] {
  const confirmed = (t: T) => t.phase === "WAITING" || t.phase === "DINING";
  const owed = (t: T) => t.looks < (confirmed(t) ? 2 : STARTUP_LOOKS);
  const busy = (t: T) => t.phase !== "EMPTY" && t.phase !== "NEEDS_CLEANING";
  return [...tables].sort((a, b) => Number(owed(b)) - Number(owed(a)) || a.looks - b.looks || Number(busy(a)) - Number(busy(b)));
}
