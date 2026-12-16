// Pure, framework-free table state machine. Every input mode (demo CCTV,
// webcam, floor simulator) feeds observations through here, so
// the four states and their timers mean the same thing everywhere.
//
//   AVAILABLE --(person dwell >= 1.5s, no tableware)--> WAITING
//   WAITING   --(wait > SLA)---------------------------> URGENT
//   WAITING/URGENT --(tableware/plate appears)---------> DINING   (logs SLA)
//   WAITING/URGENT --(guests gone > grace)-------------> AVAILABLE (walk-away)
//   DINING    --(guests gone > grace, tableware left)--> DIRTY
//   DINING    --(guests gone > grace, table clear)-----> AVAILABLE
//   DIRTY     --(no tableware for the hold window)-------> AVAILABLE
//   AVAILABLE --(tableware sits >= 2s, nobody seated)--> DIRTY

import type {
  FloorEventKind,
  ManualEvent,
  ROI,
  TableObservation,
  TableState,
  TableStatus,
  Zone,
} from "./types";

export interface SMConfig {
  slaMs: number;
  dwellMs: number;
  graceMs: number;
  /** Keep tableware "seen" this long after the last positive frame (round-robin zoom is sparse). */
  tablewareHoldMs: number;
  /** A person gap shorter than this does not break the dwell window (detector flicker). */
  flickerMs: number;
  /** Tableware must persist this long on an empty AVAILABLE table before it counts as DIRTY. */
  strayTablewareMs: number;
  /**
   * A party seen for less than this before vanishing was a passer-by, not a
   * walk-away: the table resets silently instead of booking lost revenue.
   */
  minWalkawayMs: number;
}

export interface SMEvent {
  kind: FloorEventKind;
  waitMs?: number;
  dirtyMs?: number;
  slaMet?: boolean;
  guests?: number;
}

export function defaultConfig(slaSeconds: number, dwellSeconds = 1.5, graceSeconds = 5): SMConfig {
  return {
    slaMs: slaSeconds * 1000,
    dwellMs: dwellSeconds * 1000,
    graceMs: graceSeconds * 1000,
    tablewareHoldMs: 2500,
    flickerMs: 700,
    strayTablewareMs: 2000,
    minWalkawayMs: 0,
  };
}

/**
 * Timings for the 2D simulator. Its observations are exact (no detector
 * flicker, no guest hidden behind a waiter), so nothing needs smoothing. The
 * smoothing windows would even hide real changes: a table cleared and
 * re-seated within the 5 s grace looked like the same party still eating,
 * so the new party's wait (and its red SLA timer) never showed.
 */
export function simConfig(base: SMConfig): SMConfig {
  return { ...base, dwellMs: 0, graceMs: 0, flickerMs: 0, tablewareHoldMs: 0, strayTablewareMs: 0, minWalkawayMs: 0 };
}

/**
 * Timings for real cameras (demo clip and webcam). A seated guest is often
 * hidden for a few seconds by someone walking past, so "they left" needs a
 * longer absence; someone pausing next to a table is not a seated party; a
 * small glass is missed now and then, so leftover tableware must persist,
 * and be gone, for longer.
 */
export function cameraConfig(base: SMConfig): SMConfig {
  return {
    ...base,
    graceMs: Math.max(base.graceMs, 10_000),
    strayTablewareMs: Math.max(base.strayTablewareMs, 4_000),
    dwellMs: Math.max(base.dwellMs, 3_000),
    minWalkawayMs: 8_000,
    tablewareHoldMs: Math.max(base.tablewareHoldMs, 4_000),
  };
}

/** Intersection over union of two zones. */
function zoneOverlap(a: ROI, b: ROI): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const u = a.w * a.h + b.w * b.h - w * h;
  return u > 0 ? (w * h) / u : 0;
}

/**
 * New zones for the floor. A new zone keeps the state of the old zone it
 * mostly covers (overlap above 0.3: a re-scan that finds the same table a
 * few pixels off keeps its guests and timers); any other zone starts empty.
 * Zones are renumbered Meja 1..n in the given order. Matching by list
 * position gave a new zone the guests and timers of whichever table used to
 * be first, e.g. the whole-frame Instant zone inherited Meja 1's diners.
 */
/**
 * Zone A / Zone B for camera tables: the left half of the picture is A, the
 * right half B. A camera that sees tables on one side only is one zone, A
 * (the first table found or drawn is always in Zone A, which the copilot's
 * prompts talk about).
 */
export function cameraZones<T extends { roi: ROI; zone: Zone }>(tables: T[]): T[] {
  const side = tables.map((t): Zone => (t.roi.x + t.roi.w / 2 < 0.5 ? "A" : "B"));
  const anyA = side.includes("A");
  return tables.map((t, i) => {
    const zone: Zone = anyA ? side[i] : "A";
    return t.zone === zone ? t : { ...t, zone };
  });
}

export function rezone(old: TableState[], rois: ROI[], now: number): TableState[] {
  const taken = new Set<string>();
  return rois.map((roi, i) => {
    const zone: Zone = roi.x + roi.w / 2 < 0.5 ? "A" : "B";
    let best: TableState | null = null;
    let bestOverlap = 0.3;
    for (const t of old) {
      if (taken.has(t.id)) continue;
      const o = zoneOverlap(t.roi, roi);
      if (o > bestOverlap) {
        best = t;
        bestOverlap = o;
      }
    }
    if (best) {
      taken.add(best.id);
      return { ...best, roi, zone, name: `Meja ${i + 1}`, id: `T${i + 1}` };
    }
    return createTable(`T${i + 1}`, `Meja ${i + 1}`, zone, roi, now);
  });
}

/**
 * Timings for the live camera. A webcam watches one or two tables up close,
 * with far fewer people walking through than the café CCTV clip: seating
 * is confirmed after 2.5 s, and a guest out of view for 8 s has left. (Demo
 * CCTV keeps cameraConfig, tuned on its clip.)
 */
export function liveCameraConfig(base: SMConfig): SMConfig {
  const cam = cameraConfig(base);
  return { ...cam, dwellMs: Math.max(base.dwellMs, 2_500), graceMs: Math.max(base.graceMs, 8_000) };
}

/**
 * A table's phase as the live camera explains it:
 * EMPTY → SEATING_PENDING (someone sat down, not yet 2.5 s) → WAITING (no
 * food or drink yet) → DINING → VACATING_GRACE (out of view, timer keeps
 * running, up to the grace period) → NEEDS_CLEANING (left, things on the
 * table, timer frozen) or EMPTY.
 */
export type VisionPhase = "EMPTY" | "SEATING_PENDING" | "WAITING" | "DINING" | "VACATING_GRACE" | "NEEDS_CLEANING";

export function visionPhase(t: TableState, now: number, cfg: SMConfig): VisionPhase {
  const seenNow = t.personLastSeen !== null && now - t.personLastSeen <= cfg.flickerMs;
  switch (t.status) {
    case "DIRTY":
      return "NEEDS_CLEANING";
    case "WAITING":
    case "URGENT":
    case "DINING":
      if (!seenNow) return "VACATING_GRACE";
      return t.status === "DINING" ? "DINING" : "WAITING";
    default:
      return seenNow && t.personSince !== null ? "SEATING_PENDING" : "EMPTY";
  }
}

/** How long the party has been seated; frozen at departure while the table waits to be cleaned. */
export function dwellMs(t: TableState, now: number): number {
  if (t.status === "DIRTY") return t.lastDwellMs ?? 0;
  if ((t.status === "WAITING" || t.status === "URGENT" || t.status === "DINING") && t.seatedAt != null) return Math.max(0, now - t.seatedAt);
  return 0;
}

export type Severity = "ok" | "warn" | "alert";

/**
 * Colour of a table's timer: waiting against the service SLA, dining
 * against the maximum stay, a dirty table against the reset target.
 * Amber from 75% of the limit, red past it.
 */
export function timerSeverity(t: TableState, now: number, limits: { slaMs: number; maxDwellMs: number; resetMs: number }): Severity {
  const grade = (ms: number, limit: number): Severity => (ms >= limit ? "alert" : ms >= limit * 0.75 ? "warn" : "ok");
  switch (t.status) {
    case "URGENT":
      return "alert";
    case "WAITING":
      return grade(t.waitStart !== null ? now - t.waitStart : 0, limits.slaMs);
    case "DINING":
      return grade(dwellMs(t, now), limits.maxDwellMs);
    case "DIRTY":
      return grade(t.dirtySince !== null ? now - t.dirtySince : 0, limits.resetMs);
    default:
      return "ok";
  }
}

export function createTable(
  id: string,
  name: string,
  zone: Zone,
  roi: ROI,
  now: number,
  seats = 4,
): TableState {
  return {
    id,
    name,
    zone,
    roi,
    seats,
    status: "AVAILABLE",
    statusSince: now,
    personSince: null,
    personLastSeen: null,
    tablewareSince: null,
    tablewareLastSeen: null,
    waitStart: null,
    diningStart: null,
    dirtySince: null,
    guests: 0,
    kitchenPriority: "normal",
    voucher: null,
    overrideUntil: null,
    lastObs: null,
    posItems: [],
    posEstimated: false,
    posBillIdr: 0,
    baseDwellMins: 0,
    vipExempt: false,
    softUpsell: null,
    courtesyReminderSent: false,
    seatedAt: null,
    lastDwellMs: null,
  };
}

function enter(t: TableState, status: TableStatus, now: number): TableState {
  return { ...t, status, statusSince: now };
}

/** Advance one table by one observation. Pure: returns a new table + emitted events. */
export function stepTable(
  prev: TableState,
  obs: TableObservation | null,
  now: number,
  cfg: SMConfig,
): { table: TableState; events: SMEvent[] } {
  const events: SMEvent[] = [];
  let t: TableState = { ...prev, lastObs: obs ?? prev.lastObs };

  // ---- 1. Evidence tracking -------------------------------------------------
  if (obs) {
    if (obs.personPresent) {
      if (t.personSince === null) t.personSince = now;
      t.personLastSeen = now;
      if (obs.personCount > 0) t.guests = Math.max(t.guests, Math.min(obs.personCount, 12));
    } else if (t.personLastSeen === null || now - t.personLastSeen > cfg.flickerMs) {
      t.personSince = null;
    }
    if (obs.tablewarePresent) {
      if (t.tablewareSince === null) t.tablewareSince = now;
      t.tablewareLastSeen = now;
    } else if (t.tablewareLastSeen === null || now - t.tablewareLastSeen > cfg.tablewareHoldMs) {
      t.tablewareSince = null;
    }
  }

  const overridden = t.overrideUntil !== null && now < t.overrideUntil;
  const tablewareOn = t.tablewareLastSeen !== null && now - t.tablewareLastSeen <= cfg.tablewareHoldMs;
  const personNow = t.personLastSeen !== null && now - t.personLastSeen <= cfg.flickerMs;
  // Dwell = span of continuous evidence, and the person must still be here now.
  const dwellOk =
    personNow && t.personSince !== null && t.personLastSeen !== null && t.personLastSeen - t.personSince >= cfg.dwellMs;
  const personGone = t.personLastSeen === null || now - t.personLastSeen > cfg.graceMs;
  // Like dwell: a continuous span of evidence. Measuring from the first sighting
  // to "now" let one false detection, kept alive by the hold window, turn an
  // empty table DIRTY.
  const strayTableware =
    tablewareOn &&
    t.tablewareSince !== null &&
    t.tablewareLastSeen !== null &&
    t.tablewareLastSeen - t.tablewareSince >= cfg.strayTablewareMs;

  // ---- 2. Time-based escalation (runs even under override) -----------------
  if (t.status === "WAITING" && t.waitStart !== null && now - t.waitStart > cfg.slaMs) {
    t = enter(t, "URGENT", now);
    events.push({ kind: "SLA_ESCALATED", waitMs: now - t.waitStart! });
  }

  if (overridden) return { table: t, events };

  // ---- 3. Observation-driven transitions ----------------------------------
  switch (t.status) {
    case "AVAILABLE": {
      if (dwellOk) {
        const guests = Math.max(1, t.guests || obs?.personCount || 1);
        if (tablewareOn) {
          // Already eating when first observed (e.g. zones locked mid-service).
          // The wait was never seen, so it is not credited to SLA compliance.
          t = { ...enter(t, "DINING", now), waitStart: null, diningStart: now, guests, seatedAt: t.personSince ?? now, lastDwellMs: null };
          events.push({ kind: "SEATED", guests });
        } else {
          // Seated since the guest first sat down, not since the 2.5 s check passed.
          t = { ...enter(t, "WAITING", now), waitStart: now, diningStart: null, guests, seatedAt: t.personSince ?? now, lastDwellMs: null };
          events.push({ kind: "SEATED", guests });
        }
      } else if (!personNow && strayTableware) {
        t = { ...enter(t, "DIRTY", now), dirtySince: now };
      }
      break;
    }
    case "WAITING":
    case "URGENT": {
      if (tablewareOn) {
        const waitMs = now - (t.waitStart ?? now);
        t = { ...enter(t, "DINING", now), diningStart: now };
        events.push({ kind: "SERVED", waitMs, slaMet: waitMs <= cfg.slaMs });
      } else if (personGone) {
        const waitMs = now - (t.waitStart ?? now);
        const seenMs = (t.personLastSeen ?? now) - (t.waitStart ?? now);
        if (seenMs >= cfg.minWalkawayMs) events.push({ kind: "WALKAWAY", waitMs, guests: t.guests });
        t = resetToAvailable(t, now);
      }
      break;
    }
    case "DINING": {
      if (personGone) {
        events.push({ kind: "LEFT", guests: t.guests });
        // Leftovers: tableware seen now, or seen at any point after the guests
        // were last seen. Checking only "now" turned a table AVAILABLE whenever
        // the detector happened to miss the glass at the moment of the check.
        const leftovers =
          tablewareOn || (t.tablewareLastSeen !== null && t.tablewareLastSeen >= (t.personLastSeen ?? 0));
        if (leftovers) {
          // The stay ended when the guests were last seen (the grace period is not part of it).
          const lastDwellMs = t.seatedAt != null ? Math.max(0, (t.personLastSeen ?? now) - t.seatedAt) : null;
          t = { ...enter(t, "DIRTY", now), dirtySince: now, personSince: null, lastDwellMs };
        } else {
          // The table was cleared while the guests were still here. It was
          // never dirty, so no CLEANED event: a 0-second "clean" would pull
          // the average dirty-idle KPI down.
          t = resetToAvailable(t, now);
        }
      }
      break;
    }
    case "DIRTY": {
      // Tableware cleared = table reset, even if the next party is already sitting
      // down; the dwell filter then decides whether they start a WAITING timer.
      // A dirty table stays dirty for at least the hold window, so it cannot
      // be "cleaned" by the very dropout it was entered on.
      if (!tablewareOn && now - (t.dirtySince ?? now) >= cfg.tablewareHoldMs) {
        events.push({ kind: "CLEANED", dirtyMs: now - (t.dirtySince ?? now) });
        t = resetToAvailable(t, now);
      }
      break;
    }
  }

  return { table: t, events };
}

function resetToAvailable(t: TableState, now: number): TableState {
  return {
    ...enter(t, "AVAILABLE", now),
    waitStart: null,
    diningStart: null,
    dirtySince: null,
    guests: 0,
    voucher: null,
    kitchenPriority: "normal",
    personSince: null,
    posItems: [],
    posEstimated: false,
    posBillIdr: 0,
    baseDwellMins: 0,
    vipExempt: false,
    softUpsell: null,
    courtesyReminderSent: false,
    seatedAt: null,
    lastDwellMs: null,
  };
}

/**
 * Apply a human action (floor-plan click or staff task completion). The
 * override window stops lagging CV evidence from immediately undoing it.
 */
export function applyManualEvent(
  prev: TableState,
  kind: ManualEvent,
  now: number,
  cfg: SMConfig,
  overrideMs = 4000,
): { table: TableState; events: SMEvent[] } {
  const events: SMEvent[] = [];
  let t: TableState = { ...prev, overrideUntil: now + overrideMs };
  switch (kind) {
    case "seat": {
      if (t.status !== "AVAILABLE") break;
      const guests = Math.min(Math.max(1, t.seats), t.guests || 2 + Math.floor(Math.random() * 3));
      t = {
        ...enter(t, "WAITING", now),
        waitStart: now,
        guests,
        seatedAt: now,
        lastDwellMs: null,
        personSince: now - cfg.dwellMs,
        personLastSeen: now,
        tablewareSince: null,
        tablewareLastSeen: null,
      };
      events.push({ kind: "SEATED", guests });
      break;
    }
    case "serve": {
      if (t.status !== "WAITING" && t.status !== "URGENT") break;
      const waitMs = now - (t.waitStart ?? now);
      t = {
        ...enter(t, "DINING", now),
        diningStart: now,
        tablewareSince: now,
        tablewareLastSeen: now,
        personLastSeen: now,
      };
      events.push({ kind: "SERVED", waitMs, slaMet: waitMs <= cfg.slaMs });
      break;
    }
    case "leave": {
      if (t.status !== "DINING") break;
      events.push({ kind: "LEFT", guests: t.guests });
      t = {
        ...enter(t, "DIRTY", now),
        dirtySince: now,
        lastDwellMs: t.seatedAt != null ? now - t.seatedAt : null,
        personSince: null,
        personLastSeen: null,
        tablewareSince: now,
        tablewareLastSeen: now,
      };
      break;
    }
    case "clean": {
      if (t.status !== "DIRTY") break;
      events.push({ kind: "CLEANED", dirtyMs: now - (t.dirtySince ?? now) });
      t = {
        ...resetToAvailable(t, now),
        overrideUntil: now + overrideMs,
        tablewareSince: null,
        tablewareLastSeen: null,
        personLastSeen: null,
      };
      break;
    }
  }
  return { table: t, events };
}

/** Elapsed ms of the timer that matters for this status. */
export function activeTimerMs(t: TableState, now: number): number {
  switch (t.status) {
    case "WAITING":
    case "URGENT":
      return t.waitStart !== null ? now - t.waitStart : 0;
    case "DINING":
      return t.diningStart !== null ? now - t.diningStart : 0;
    case "DIRTY":
      return t.dirtySince !== null ? now - t.dirtySince : 0;
    default:
      // A free table has no running timer: 00:00, as on the camera overlay and
      // in "What the AI Sees" (stayMs and cleaningMs are 0 for an empty table).
      return 0;
  }
}
