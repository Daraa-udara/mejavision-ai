// The live camera's table state machine. Pure and framework-free: the same
// inputs at the same times always give the same states and events, so every
// rule here is unit-tested (src/lib/__tests__/cvStateMachine.test.ts).
//
//   EMPTY ──guest seated──▶ SEATING_PENDING ──2.5 s──▶ WAITING ──dish 2.0 s──▶ DINING
//     ▲                          │ gone                  │                       │
//     │                          ▼                       └──── out of view ──────┤
//     │                        EMPTY               AWAY_GRACE (8 s, timer runs) ◀┘
//     │                                                  │ back: resume   │ 8 s over
//     │◀──────────── table clear ────────────────────────┘                ▼
//     └──── 3.0 s continuously clear ◀──── NEEDS_CLEANING (stay frozen, cleaning timer from 00:00)
//
// Rules worth knowing:
// - Seating is confirmed after 2.5 s and back-dated to when the guest sat down.
//   One or two dropped frames (< 0.8 s) do not restart it.
// - If a dish is already there when seating confirms (the camera started
//   mid-meal), the table goes straight to DINING.
// - DINING is a one-way latch for the session: an arm over the plate never
//   sends it back to WAITING.
// - NEEDS_CLEANING keeps the stay frozen ("Stay 18:40") and runs its own
//   cleaning timer against the reset SLA. It resets only after 3.0 s of a
//   continuously clear table top.

export type CvPhase = "EMPTY" | "SEATING_PENDING" | "WAITING" | "DINING" | "AWAY_GRACE" | "NEEDS_CLEANING";

export interface CvConfig {
  /** A seated guest must stay this long before the timer starts. */
  seatConfirmMs: number;
  /** Detection gaps shorter than this are bridged (a dropped frame, a waiter walking in front). */
  dropToleranceMs: number;
  /** Food, drink or an unclassed dish must be there this long to count as served. */
  diningConfirmMs: number;
  /** Gaps in dish sightings shorter than this are bridged (a hand over the plate). */
  dishGapMs: number;
  /** Guests out of view this long have left. */
  graceMs: number;
  /** ...or this long, once the last of them was seen walking away from the table. */
  leaveGraceMs: number;
  /** A table top must be clear this long, continuously, to be clean. */
  cleanClearMs: number;
  /** Things on an empty table this long make it need cleaning (no party). */
  strayItemsMs: number;
  /** Items seen within this window still count as "on the table" when guests leave. */
  leftoverWindowMs: number;
  /**
   * A party that was never served and stayed less than this was not a real
   * party (a false seat, someone who sat down for a moment): its departure is
   * neither a walk-away nor a completed turn.
   */
  minWalkawayMs: number;
}

export const CV_CONFIG: CvConfig = {
  seatConfirmMs: 3_500,
  dropToleranceMs: 800,
  diningConfirmMs: 2_000,
  dishGapMs: 1_200,
  graceMs: 8_000,
  leaveGraceMs: 2_500,
  cleanClearMs: 3_000,
  strayItemsMs: 4_000,
  leftoverWindowMs: 2_000,
  minWalkawayMs: 8_000,
};

/** What the camera saw at one table, one tick. */
export interface CvInput {
  /** Seated guests assigned to this table (standing staff and passers-by are not counted). */
  seated: number;
  /** When the earliest of them arrived at the table: seating is back-dated to it (at most 30 s). */
  arrivedAt?: number | null;
  /** Food, a drink or an unclassed dish is on the table. Personal items never count. */
  dish: boolean;
  /** Utensils that count (cups, glasses; cutlery only when enabled). */
  utensils: number;
  /** The table top differs from its empty reference (outside people and personal items). */
  surfaceDirty: boolean;
  /** A guest who sat here was seen walking away (rather than vanishing in place). */
  leaving?: boolean;
  /**
   * The seated guests were already there when the camera started (it joined
   * mid-service) and have sat still a moment: confirmed without the full
   * seatConfirmMs, which exists to tell arrivals from people passing by.
   */
  bootSettled?: boolean;
  /**
   * AI Dish Verify accepted "food or drinks" for this party (one sure answer
   * on a far table, two agreeing ones on a well-seen table). A verified
   * answer needs no diningConfirmMs: that window filters a detector flickering
   * for a frame, which an accepted AI verdict is not.
   */
  aiDish?: boolean;
}

export interface CvTableState {
  phase: CvPhase;
  phaseSince: number;
  /** First sighting of a party not yet confirmed. */
  pendingSince: number | null;
  /** Last tick a seated guest was seen. */
  lastSeenAt: number | null;
  /** The party sat down (back-dated to the first sighting). */
  seatedAt: number | null;
  /** First dish confirmed (start of DINING). */
  diningAt: number | null;
  /** Start of the current run of dish sightings, and the last one. */
  dishSince: number | null;
  dishLastSeen: number | null;
  /** How long the current dish run was actually seen (ms). */
  dishOnMs?: number;
  /** Nobody seated, and a guest of this party was seen walking away. */
  walkedOff?: boolean;
  /** Last tick anything that needs clearing was on the table. */
  itemsLastSeen: number | null;
  /** Items on an empty table since (stray items). */
  itemsSince: number | null;
  /** The phase AWAY_GRACE returns to. */
  awayFrom: "WAITING" | "DINING" | null;
  /** The party was last seen (departure). */
  leftAt: number | null;
  /** How long the party stayed, frozen at departure. */
  finalStayMs: number | null;
  /** NEEDS_CLEANING began. */
  cleaningSince: number | null;
  /** The table top has been clear since. */
  clearSince: number | null;
  /** Guests now, and the most seen during the session. */
  guests: number;
  peakGuests: number;
}

export interface TurnSummary {
  seatedAt: number;
  waitMs: number;
  diningMs: number;
  cleaningMs: number;
  peakGuests: number;
  served: boolean;
}

export type CvEvent =
  | { kind: "SEATED"; guests: number; seatedAt: number }
  /** `boot`: the dish was already there when the camera confirmed the party (no real wait measured). */
  | { kind: "SERVED"; waitMs: number; boot: boolean }
  | { kind: "AWAY" }
  | { kind: "RETURNED" }
  | { kind: "LEFT"; stayMs: number; guests: number; leftovers: boolean; walkaway: boolean; brief?: boolean }
  | { kind: "STRAY_ITEMS" }
  | { kind: "CLEANED"; cleaningMs: number }
  | { kind: "TURN"; turn: TurnSummary };

export function createCvState(now: number): CvTableState {
  return {
    phase: "EMPTY",
    phaseSince: now,
    pendingSince: null,
    lastSeenAt: null,
    seatedAt: null,
    diningAt: null,
    dishSince: null,
    dishLastSeen: null,
    itemsLastSeen: null,
    itemsSince: null,
    awayFrom: null,
    leftAt: null,
    finalStayMs: null,
    cleaningSince: null,
    clearSince: null,
    guests: 0,
    peakGuests: 0,
  };
}

const go = (s: CvTableState, phase: CvPhase, now: number): CvTableState => (s.phase === phase ? s : { ...s, phase, phaseSince: now });

/** Session fields cleared: the table starts over (dish and item sightings are kept, they describe the table top). */
function endSession(s: CvTableState, now: number): CvTableState {
  return {
    ...go(s, "EMPTY", now),
    pendingSince: null,
    seatedAt: null,
    diningAt: null,
    awayFrom: null,
    leftAt: null,
    finalStayMs: null,
    cleaningSince: null,
    clearSince: null,
    itemsSince: null,
    guests: 0,
    peakGuests: 0,
  };
}

/** The completed turn, or null when there was none (nobody seated, or an unserved stay under `minStayMs`). */
function turnOf(s: CvTableState, cleaningMs: number, minStayMs: number): TurnSummary | null {
  if (s.seatedAt === null) return null;
  const left = s.leftAt ?? s.lastSeenAt ?? s.seatedAt;
  const served = s.diningAt !== null;
  if (!served && left - s.seatedAt < minStayMs) return null;
  return {
    seatedAt: s.seatedAt,
    waitMs: Math.max(0, (served ? s.diningAt! : left) - s.seatedAt),
    diningMs: served ? Math.max(0, left - s.diningAt!) : 0,
    cleaningMs: Math.max(0, cleaningMs),
    peakGuests: s.peakGuests,
    served,
  };
}

export function stepCv(prev: CvTableState, input: CvInput, now: number, cfg: CvConfig = CV_CONFIG): { state: CvTableState; events: CvEvent[] } {
  const events: CvEvent[] = [];
  let s: CvTableState = { ...prev };
  const seen = input.seated > 0;
  if (seen) s.lastSeenAt = now;
  // Seen walking off with nobody left seated: they are leaving, not hidden.
  if (seen) s.walkedOff = false;
  else if (input.leaving) s.walkedOff = true;
  const goneFor = s.lastSeenAt === null ? Infinity : now - s.lastSeenAt;

  // Dish runs: a gap shorter than dishGapMs (a hand over the plate) continues the run.
  // A run also needs the dish actually seen most of the time (each sighting
  // counts for at most 300 ms): a few scattered false sightings a second
  // apart do not add up to a served meal.
  if (input.dish) {
    if (s.dishLastSeen === null || now - s.dishLastSeen > cfg.dishGapMs) {
      s.dishSince = now;
      s.dishOnMs = 0;
    } else s.dishOnMs = (s.dishOnMs ?? 0) + Math.min(now - s.dishLastSeen, 300);
    s.dishLastSeen = now;
  }
  const dishOn = s.dishLastSeen !== null && now - s.dishLastSeen <= cfg.dishGapMs;
  const dishRun = dishOn && s.dishSince !== null ? now - s.dishSince : 0;
  const dishFor = dishRun > 0 && (s.dishOnMs ?? 0) >= dishRun * 0.6 ? dishRun : 0;

  const itemsTick = input.dish || input.utensils > 0 || input.surfaceDirty;
  if (itemsTick) s.itemsLastSeen = now;
  const itemsOn = s.itemsLastSeen !== null && now - s.itemsLastSeen <= cfg.leftoverWindowMs;

  const confirmParty = (st: CvTableState, viaDish: boolean): CvTableState => {
    const seatedAt = st.pendingSince ?? now;
    let next: CvTableState = { ...st, seatedAt, pendingSince: null, peakGuests: Math.max(st.peakGuests, st.guests), awayFrom: null, leftAt: null, finalStayMs: null };
    events.push({ kind: "SEATED", guests: next.guests, seatedAt });
    // Mid-session boot: the dish has been there the confirm time (no wait measured).
    if (viaDish && (dishFor >= cfg.diningConfirmMs || input.aiDish)) {
      next = { ...go(next, "DINING", now), diningAt: now };
      events.push({ kind: "SERVED", waitMs: now - seatedAt, boot: true });
    } else next = go(next, "WAITING", now);
    return next;
  };

  const depart = (st: CvTableState): CvTableState => {
    const leftAt = st.lastSeenAt ?? now;
    const stayMs = st.seatedAt !== null ? Math.max(0, leftAt - st.seatedAt) : 0;
    // Never served and gone within seconds: a flicker, not a party that gave up waiting.
    const brief = st.diningAt === null && stayMs < cfg.minWalkawayMs;
    const walkaway = st.awayFrom === "WAITING" && st.diningAt === null && !brief;
    events.push({ kind: "LEFT", stayMs, guests: st.peakGuests, leftovers: itemsOn, walkaway, ...(brief ? { brief } : {}) });
    const left: CvTableState = { ...st, leftAt, finalStayMs: stayMs, guests: 0, awayFrom: null };
    if (itemsOn) return { ...go(left, "NEEDS_CLEANING", now), cleaningSince: now, clearSince: null };
    const turn = turnOf(left, 0, cfg.minWalkawayMs);
    if (turn) events.push({ kind: "TURN", turn });
    return endSession(left, now);
  };

  switch (s.phase) {
    case "EMPTY": {
      if (seen) {
        const arrived = input.arrivedAt != null ? Math.min(now, Math.max(now - 30_000, input.arrivedAt)) : now;
        s = { ...go(s, "SEATING_PENDING", now), pendingSince: arrived, guests: input.seated, itemsSince: null };
      } else if (itemsTick) {
        s.itemsSince ??= now;
        if (now - s.itemsSince >= cfg.strayItemsMs) {
          s = { ...go(s, "NEEDS_CLEANING", now), cleaningSince: now, clearSince: null, itemsSince: null };
          events.push({ kind: "STRAY_ITEMS" });
        }
      } else s.itemsSince = null;
      break;
    }
    case "SEATING_PENDING": {
      if (goneFor > cfg.dropToleranceMs) {
        s = { ...go(s, "EMPTY", now), pendingSince: null, guests: 0 };
        break;
      }
      if (seen) s.guests = Math.max(s.guests, input.seated);
      // Seen seated for the confirm time (the timer itself is back-dated to their arrival).
      if (now - s.phaseSince >= cfg.seatConfirmMs || (seen && input.bootSettled)) s = confirmParty(s, true);
      break;
    }
    case "WAITING": {
      if (seen) {
        s.guests = input.seated;
        s.peakGuests = Math.max(s.peakGuests, input.seated);
      }
      if (dishFor >= cfg.diningConfirmMs || input.aiDish) {
        s = { ...go(s, "DINING", now), diningAt: now };
        events.push({ kind: "SERVED", waitMs: now - (s.seatedAt ?? now), boot: false });
      } else if (goneFor > cfg.dropToleranceMs) {
        s = { ...go(s, "AWAY_GRACE", now), awayFrom: "WAITING" };
        events.push({ kind: "AWAY" });
      }
      break;
    }
    case "DINING": {
      // One-way latch: nothing here can return the session to WAITING.
      if (seen) {
        s.guests = input.seated;
        s.peakGuests = Math.max(s.peakGuests, input.seated);
      }
      if (goneFor > cfg.dropToleranceMs) {
        s = { ...go(s, "AWAY_GRACE", now), awayFrom: "DINING" };
        events.push({ kind: "AWAY" });
      }
      break;
    }
    case "AWAY_GRACE": {
      if (seen) {
        s = { ...go(s, s.awayFrom ?? "WAITING", now), guests: input.seated, peakGuests: Math.max(s.peakGuests, input.seated) };
        events.push({ kind: "RETURNED" });
        break;
      }
      // Food served while the guests were at the counter or the washroom.
      if (s.awayFrom === "WAITING" && dishFor >= cfg.diningConfirmMs) {
        s = { ...s, awayFrom: "DINING", diningAt: now };
        events.push({ kind: "SERVED", waitMs: now - (s.seatedAt ?? now), boot: false });
      }
      if (goneFor >= (s.walkedOff ? cfg.leaveGraceMs : cfg.graceMs)) s = depart(s);
      break;
    }
    case "NEEDS_CLEANING": {
      const clear = !input.dish && input.utensils === 0 && !input.surfaceDirty;
      if (clear) {
        s.clearSince ??= now;
        if (now - s.clearSince >= cfg.cleanClearMs) {
          const cleaningMs = now - (s.cleaningSince ?? now);
          events.push({ kind: "CLEANED", cleaningMs });
          const turn = turnOf(s, cleaningMs, cfg.minWalkawayMs);
          if (turn) events.push({ kind: "TURN", turn });
          s = endSession(s, now);
          break;
        }
      } else s.clearSince = null;
      // New guests sit down at the uncleaned table: that turn ends here, a new one starts.
      if (seen) {
        s.pendingSince ??= now;
        s.guests = Math.max(s.guests, input.seated);
        if (now - s.pendingSince >= cfg.seatConfirmMs) {
          const cleaningMs = now - (s.cleaningSince ?? now);
          const turn = turnOf(s, cleaningMs, cfg.minWalkawayMs);
          if (turn) events.push({ kind: "TURN", turn });
          const pendingSince = s.pendingSince;
          const guests = s.guests;
          // Leftovers are not this party's meal: dish evidence starts over.
          s = { ...endSession(s, now), pendingSince, guests, dishSince: input.dish ? now : null, dishLastSeen: input.dish ? now : null, dishOnMs: 0 };
          s = confirmParty(s, false);
        }
      } else if (goneFor > cfg.dropToleranceMs) {
        s.pendingSince = null;
        s.guests = 0;
      }
      break;
    }
  }
  return { state: s, events };
}

/** The guests' stay so far (frozen once they left). */
export function stayMs(s: CvTableState, now: number): number {
  switch (s.phase) {
    case "WAITING":
    case "DINING":
    case "AWAY_GRACE":
      return s.seatedAt !== null ? Math.max(0, now - s.seatedAt) : 0;
    case "NEEDS_CLEANING":
      return s.finalStayMs ?? 0;
    default:
      return 0;
  }
}

/** Time since the table started needing cleaning (its own timer, from 00:00). */
export function cleaningMs(s: CvTableState, now: number): number {
  return s.phase === "NEEDS_CLEANING" && s.cleaningSince !== null ? Math.max(0, now - s.cleaningSince) : 0;
}

/** Seated and still waiting for the first dish. */
export function waitingMs(s: CvTableState, now: number): number {
  const waiting = s.phase === "WAITING" || (s.phase === "AWAY_GRACE" && s.awayFrom === "WAITING");
  return waiting && s.seatedAt !== null ? Math.max(0, now - s.seatedAt) : 0;
}

/** Every time stamp moved by `delta` ms (the clock it was measured on restarted). */
export function rebaseCv(s: CvTableState, delta: number): CvTableState {
  const sh = (v: number | null) => (v === null ? null : v + delta);
  return {
    ...s,
    phaseSince: s.phaseSince + delta,
    pendingSince: sh(s.pendingSince),
    lastSeenAt: sh(s.lastSeenAt),
    seatedAt: sh(s.seatedAt),
    diningAt: sh(s.diningAt),
    dishSince: sh(s.dishSince),
    dishLastSeen: sh(s.dishLastSeen),
    itemsLastSeen: sh(s.itemsLastSeen),
    itemsSince: sh(s.itemsSince),
    leftAt: sh(s.leftAt),
    cleaningSince: sh(s.cleaningSince),
    clearSince: sh(s.clearSince),
  };
}

export type Severity = "ok" | "warn" | "alert";

export interface SeverityLimits {
  /** Service SLA: seated until the first food or drink. */
  slaMs: number;
  /** Longest expected stay. */
  maxStayMs: number;
  /** Reset SLA for a table that needs cleaning (5 min). */
  resetMs: number;
}

/** Timer colour: amber from 75% of the phase's limit, red past it. */
export function cvSeverity(s: CvTableState, now: number, l: SeverityLimits): Severity {
  const grade = (ms: number, limit: number): Severity => (ms >= limit ? "alert" : ms >= limit * 0.75 ? "warn" : "ok");
  if (s.phase === "NEEDS_CLEANING") return grade(cleaningMs(s, now), l.resetMs);
  const waiting = waitingMs(s, now);
  if (waiting > 0) return grade(waiting, l.slaMs);
  if (s.phase === "DINING" || (s.phase === "AWAY_GRACE" && s.awayFrom === "DINING")) return grade(stayMs(s, now), l.maxStayMs);
  return "ok";
}

/**
 * A person overrides the camera (staff app, "Mark cleared" on an alert).
 * seat: EMPTY → WAITING. serve: WAITING → DINING. leave: DINING → NEEDS_CLEANING.
 * clean: NEEDS_CLEANING → EMPTY (the turn completes).
 */
export function applyCvManual(prev: CvTableState, event: "seat" | "serve" | "leave" | "clean", now: number): { state: CvTableState; events: CvEvent[] } {
  const events: CvEvent[] = [];
  let s = { ...prev };
  if (event === "seat" && (s.phase === "EMPTY" || s.phase === "SEATING_PENDING")) {
    const guests = Math.max(1, s.guests);
    s = { ...go(s, "WAITING", now), seatedAt: now, pendingSince: null, lastSeenAt: now, guests, peakGuests: guests, diningAt: null };
    events.push({ kind: "SEATED", guests, seatedAt: now });
  } else if (event === "serve" && (s.phase === "WAITING" || (s.phase === "AWAY_GRACE" && s.awayFrom === "WAITING"))) {
    s = { ...go(s, "DINING", now), diningAt: now, lastSeenAt: now, awayFrom: null, dishSince: now, dishLastSeen: now, dishOnMs: 2_000 };
    events.push({ kind: "SERVED", waitMs: now - (s.seatedAt ?? now), boot: false });
  } else if (event === "leave" && (s.phase === "DINING" || s.phase === "WAITING" || s.phase === "AWAY_GRACE")) {
    const stay = s.seatedAt !== null ? now - s.seatedAt : 0;
    events.push({ kind: "LEFT", stayMs: stay, guests: s.peakGuests, leftovers: true, walkaway: s.diningAt === null });
    s = { ...go(s, "NEEDS_CLEANING", now), leftAt: now, finalStayMs: stay, cleaningSince: now, clearSince: null, guests: 0, awayFrom: null };
  } else if (event === "clean" && s.phase === "NEEDS_CLEANING") {
    const ms = now - (s.cleaningSince ?? now);
    events.push({ kind: "CLEANED", cleaningMs: ms });
    const turn = turnOf(s, ms, CV_CONFIG.minWalkawayMs);
    if (turn) events.push({ kind: "TURN", turn });
    // What was on the table was cleared by hand: sightings start over.
    s = { ...endSession(s, now), dishSince: null, dishLastSeen: null, itemsLastSeen: null };
  }
  return { state: s, events };
}
