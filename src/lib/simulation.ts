// Ground-truth restaurant world behind the 2D rush simulator (and the guest
// queue of the 3D tour). Two worlds built from the same seed get exactly the
// same guests at the same moments, the same staff and the same kitchen. They
// differ in two things only, both visible in the assumptions panel:
//   - how staff find out about work: an AI alert after `aiNoticeSeconds`, or
//     noticing it themselves after about `manualNoticeSeconds`;
//   - which job they do first: the most urgent one (AI) or whatever they
//     noticed first (manual).
// Everything else (waiters busy on other tables, orders queuing for a cook,
// parties giving up at the door) follows from that, so the A/B result is an
// outcome of the model, not a number written into it.
//
// All times are restaurant time (see lib/timing.ts): a first item within the
// 12-minute SLA, meals of 30-55 minutes, a two-hour rush. The dashboard runs
// this clock 30-120x faster than real time.

import type {
  KitchenPriority,
  ManualEvent,
  ROI,
  RushAssumptions,
  RushPreset,
  SimStage,
  SimScene,
  SimStats,
  TableObservation,
  Zone,
} from "./types";
import { MEAL_MINUTES, MINUTE, tableWalkawayMs } from "./timing";

export type SimPhase = "empty" | "seated" | "eating" | "dirty";

export type SimWorldEvent =
  | { kind: "SEATED"; t: number; tableId: string; guests: number }
  | { kind: "SERVED"; t: number; tableId: string; guests: number; waitMs: number; slaMet: boolean }
  | { kind: "LEFT"; t: number; tableId: string; guests: number; revenueIdr: number; wasLongStay: boolean }
  | { kind: "CLEANED"; t: number; tableId: string; dirtyMs: number }
  | { kind: "TABLE_WALKAWAY"; t: number; tableId: string; guests: number; lostIdr: number }
  | { kind: "QUEUE_WALKAWAY"; t: number; guests: number; lostIdr: number };

export interface SimTable {
  id: string;
  name: string;
  zone: Zone;
  seats: number;
  roi: ROI;
  phase: SimPhase;
  guests: number;
  seatedAt: number;
  leaveAt: number;
  dirtyAt: number;
  priority: KitchenPriority;
  voucher: boolean;
  /** Optional opt-in override check (IDR) charged once upon departure, then cleared. */
  checkOverrideIdr?: number;
  /** True while this seating represents an opt-in long-stay override party. */
  longStayOverride?: boolean;
  /** Guards against compounding kitchen priority speed-ups on the same order. */
  priorityAppliedToOrder?: boolean;
}

export interface SimConfig {
  tableCount: number;
  slaMs: number;
  avgCheckIdr: number;
  aiAssisted: boolean;
  seed: number;
  rush: boolean;
  assumptions?: RushAssumptions;
  /** Optional typed event hook (unused by default so zero overhead for existing callers). */
  onEvent?: (ev: SimWorldEvent) => void;
}

/** Scenario presets. The preset also picks the arrival curve. */
export const RUSH_PRESETS: Record<RushPreset, RushAssumptions> = {
  lunch: { preset: "lunch", waiters: 3, cooks: 2, cookMinutes: 5, manualNoticeMinutes: 2.5, aiNoticeSeconds: 30, doorPatienceMinutes: 15 },
  dinner: { preset: "dinner", waiters: 3, cooks: 2, cookMinutes: 5.5, manualNoticeMinutes: 2.5, aiNoticeSeconds: 30, doorPatienceMinutes: 20 },
  short: { preset: "short", waiters: 2, cooks: 1, cookMinutes: 5, manualNoticeMinutes: 2.5, aiNoticeSeconds: 30, doorPatienceMinutes: 15 },
};

export const RUSH_PRESET_LABEL: Record<RushPreset, string> = {
  lunch: "Lunch rush",
  dinner: "Friday dinner",
  short: "Short-staffed",
};

/** Clock time the rush starts at, minutes after midnight (lunch 11:30, dinner 18:30). */
export const RUSH_START_MINUTES: Record<RushPreset, number> = { lunch: 11 * 60 + 30, dinner: 18 * 60 + 30, short: 11 * 60 + 30 };

/** Length of one rush in restaurant time (the curve then settles to a trickle). */
export const RUSH_MS = 120 * MINUTE;


/**
 * Arrival rate over the rush, as a multiple of the base rate, by fraction of
 * the rush done. Lunch: a short sharp peak. Dinner: a longer, steadier one.
 */
const CURVES: Record<RushPreset, [number, number][]> = {
  // Lunch: doors open busy at 11:30, peak 12:00-12:30, office crowd gone by 13:00.
  lunch: [[0, 0.85], [0.18, 1.45], [0.45, 1.45], [0.8, 0.5], [1, 0.3]],
  // Dinner: a slower start, a longer plateau from ~19:00 to ~20:00.
  dinner: [[0, 0.7], [0.25, 1.25], [0.7, 1.25], [0.9, 0.5], [1, 0.3]],
  short: [[0, 0.7], [0.25, 1.25], [0.7, 1.25], [0.9, 0.5], [1, 0.3]],
};

export function rushCurve(preset: RushPreset, progress: number): number {
  const pts = CURVES[preset];
  if (progress >= 1) return pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x0, y0] = pts[i - 1];
    if (progress <= x1) return y0 + ((y1 - y0) * (progress - x0)) / (x1 - x0);
  }
  return pts[pts.length - 1][1];
}

export function rushPhaseLabel(preset: RushPreset, progress: number): string {
  if (progress >= 1) return "After the rush";
  const pts = CURVES[preset];
  if (progress < pts[1][0]) return "Building up";
  if (progress < pts[2][0]) return "Peak";
  return "Easing off";
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const uni = (r: () => number, lo: number, hi: number) => lo + (hi - lo) * r();

export function emptyStats(): SimStats {
  return {
    served: 0,
    walkaways: 0,
    queueWalkaways: 0,
    queueLostIdr: 0,
    revenueIdr: 0,
    lostRevenueIdr: 0,
    slaMet: 0,
    slaTotal: 0,
    dirtyIdleMs: 0,
    dirtyCount: 0,
    turns: 0,
    queueDepth: 0,
    simMs: 0,
    kitchenOrders: 0,
    staffBusy: 0,
    staffTotal: 0,
    rushProgress: 0,
  };
}

/** Grid layout of n tables on a normalised floor (also used as default CCTV ROIs). */
export function floorLayout(n: number): { roi: ROI; zone: Zone; seats: number }[] {
  const rows = n <= 4 ? 1 : n <= 8 ? 2 : 3;
  const cols = Math.ceil(n / rows);
  const out: { roi: ROI; zone: Zone; seats: number }[] = [];
  const padX = 0.06;
  const padY = rows === 1 ? 0.3 : 0.12;
  const cellW = (1 - padX * 2) / cols;
  const cellH = (1 - padY * 2) / rows;
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const w = cellW * 0.56;
    const h = cellH * 0.5;
    out.push({
      roi: {
        x: padX + c * cellW + (cellW - w) / 2,
        y: padY + r * cellH + (cellH - h) / 2,
        w,
        h,
      },
      zone: c < cols / 2 ? "A" : "B",
      seats: (i % 3 === 2 ? 6 : i % 2 === 0 ? 4 : 2),
    });
  }
  return out;
}

interface QueuedParty {
  guests: number;
  arrivedAt: number;
}

type TaskKind = "order" | "deliver" | "clear";

/** A job for a waiter: take an order, run food from the pass, or clear a table. */
interface Task {
  kind: TaskKind;
  table: string;
  /** When staff find out about it (alert or noticing). */
  noticeAt: number;
  createdAt: number;
}

interface Ticket {
  table: string;
  queuedAt: number;
  cookMs: number;
}

interface Waiter {
  task: Task | null;
  doneAt: number;
}

interface Cook {
  ticket: Ticket | null;
  doneAt: number;
}

/** Restaurant minutes a waiter spends on each job (walking there included). */
const TASK_MINUTES: Record<TaskKind, [number, number]> = {
  order: [1.5, 2.5],
  deliver: [0.5, 1],
  clear: [1.5, 2.5],
};

/** A party at the door has to be here this long before the host seats it. */
const HOST_MS = 1 * MINUTE;

/** Simulation step: one restaurant second. */
const STEP_MS = 1000;

export class SimWorld {
  t = 0;
  cfg: SimConfig;
  a: RushAssumptions;
  tables: SimTable[];
  queue: QueuedParty[] = [];
  stats: SimStats = emptyStats();
  running = false;
  private tasks: Task[] = [];
  private kitchen: Ticket[] = [];
  private waiters: Waiter[] = [];
  private cooks: Cook[] = [];
  /** Extra staff sent by the copilot (on top of the scenario's waiters). */
  private extraWaiters = 0;
  /** Opt-in timed base-staff unavailability (e.g. staff shortage incident). */
  private baseWaiterReduction = 0;
  /** Opt-in temporary relief runners tracked separately from base roster. */
  private tempReliefWaiters = 0;
  /** Opt-in kitchen hold: waiters keep taking orders & queuing tickets, cooks pause starting new ones. */
  private kitchenHeld = false;
  /** Exact first-service delivery accumulator (independent of departure-based stats.served). */
  private firstServiceCount = 0;
  private firstServiceWaitTotalMs = 0;
  private arrivals: () => number;
  private service: () => number;
  private nextArrivalAt: number;

  constructor(cfg: SimConfig) {
    this.cfg = cfg;
    this.a = { ...(cfg.assumptions ?? RUSH_PRESETS.lunch) };
    this.arrivals = mulberry32(cfg.seed);
    this.service = mulberry32(cfg.seed ^ 0x9e3779b9);
    this.tables = floorLayout(cfg.tableCount).map((l, i) => ({
      id: `T${i + 1}`,
      name: `Meja ${i + 1}`,
      zone: l.zone,
      seats: l.seats,
      roi: l.roi,
      phase: "empty",
      guests: 0,
      seatedAt: 0,
      leaveAt: Infinity,
      dirtyAt: 0,
      priority: "normal",
      voucher: false,
    }));
    this.resizeStaff();
    this.nextArrivalAt = this.drawInterarrival();
    this.updateStats();
  }

  // -------------------------------------------------------------------------
  // Scenario
  // -------------------------------------------------------------------------

  /** Change the scenario live. Both worlds must get the same call. */
  setAssumptions(a: RushAssumptions) {
    const curveChanged = a.preset !== this.a.preset;
    this.a = { ...a };
    this.resizeStaff();
    if (curveChanged) this.nextArrivalAt = this.drawInterarrival();
    this.updateStats();
  }

  private resizeStaff() {
    const nW = Math.max(
      1,
      Math.round(this.a.waiters) - this.baseWaiterReduction + this.extraWaiters + this.tempReliefWaiters,
    );
    const nC = Math.max(1, Math.round(this.a.cooks));
    // Adding staff: they start free. Removing: idle ones go first; a busy one
    // hands its job back to the list.
    while (this.waiters.length < nW) this.waiters.push({ task: null, doneAt: 0 });
    this.waiters.sort((x, y) => Number(!!x.task) - Number(!!y.task));
    while (this.waiters.length > nW) {
      const w = this.waiters.shift()!;
      if (w.task) this.tasks.push({ ...w.task, noticeAt: this.t });
    }
    while (this.cooks.length < nC) this.cooks.push({ ticket: null, doneAt: 0 });
    this.cooks.sort((x, y) => Number(!!x.ticket) - Number(!!y.ticket));
    while (this.cooks.length > nC) {
      const c = this.cooks.shift()!;
      if (c.ticket) this.kitchen.unshift(c.ticket);
    }
  }

  get rushProgress() {
    return Math.min(1, this.t / RUSH_MS);
  }

  private drawInterarrival(): number {
    // Mean gap at a rate multiple of 1: one party per table every ~58 minutes,
    // about what 8 tables can turn (service + meal + reset); the peak goes above it.
    const base = ((this.cfg.rush ? 58 : 90) * MINUTE) / Math.max(1, this.cfg.tableCount);
    const rate = this.cfg.rush ? rushCurve(this.a.preset, this.rushProgress) : 1;
    return this.t + (-Math.log(1 - this.arrivals() * 0.999) * base) / Math.max(0.05, rate);
  }

  // -------------------------------------------------------------------------
  // Staff: who finds out, when, and what they do first
  // -------------------------------------------------------------------------

  /** How long until staff know about a new job. */
  private noticeMs(kind: TaskKind): number {
    if (this.cfg.aiAssisted) return this.a.aiNoticeSeconds * uni(this.service, 0.6, 1.4) * 1000;
    // Food waiting at the pass gets seen sooner (it is where staff walk past).
    const mean = this.a.manualNoticeMinutes * (kind === "deliver" ? 0.5 : 1);
    return mean * uni(this.service, 0.4, 1.6) * MINUTE;
  }

  private addTask(kind: TaskKind, table: string) {
    this.tasks.push({ kind, table, createdAt: this.t, noticeAt: this.t + this.noticeMs(kind) });
  }

  /**
   * Which known job a free waiter does next. With AI: the most urgent one
   * (food at the pass, then the table that has waited longest; clearing goes
   * up front while a party waits at the door). Without AI: the first one
   * they noticed.
   */
  private pickTask(): number {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < this.tasks.length; i++) {
      const k = this.tasks[i];
      if (k.noticeAt > this.t) continue;
      let score: number;
      if (this.cfg.aiAssisted) {
        const tb = this.table(k.table);
        const waited = tb ? (this.t - tb.seatedAt) / 1000 : 0;
        if (k.kind === "deliver") score = 1000 + waited;
        else if (k.kind === "order") score = 500 + waited * 10;
        else score = (this.queue.length > 0 ? 600 : 100) + (this.t - k.createdAt) / 1000;
      } else {
        score = -k.noticeAt;
      }
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  /** Next order for a free cook: a priority order first, then (AI) the longest wait, else first in. */
  private pickTicket(): number {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < this.kitchen.length; i++) {
      const k = this.kitchen[i];
      const tb = this.table(k.table);
      const pri = tb?.priority === "critical" ? 2 : tb?.priority === "high" ? 1 : 0;
      const age = this.cfg.aiAssisted && tb ? this.t - tb.seatedAt : this.t - k.queuedAt;
      const score = pri * 1e9 + age;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  private table(id: string) {
    return this.tables.find((x) => x.id === id);
  }

  /** Forget everything pending for a table (it was served by hand, or the guests left). */
  private dropWork(id: string, kinds: TaskKind[] = ["order", "deliver", "clear"]) {
    const food = kinds.includes("order") || kinds.includes("deliver");
    this.tasks = this.tasks.filter((k) => !(k.table === id && kinds.includes(k.kind)));
    if (food) this.kitchen = this.kitchen.filter((k) => k.table !== id);
    for (const w of this.waiters) if (w.task && w.task.table === id && kinds.includes(w.task.kind)) w.task = null;
    if (food) for (const c of this.cooks) if (c.ticket?.table === id) c.ticket = null;
  }

  // -------------------------------------------------------------------------
  // Table lifecycle
  // -------------------------------------------------------------------------

  private seatParty(tb: SimTable, guests: number) {
    tb.phase = "seated";
    tb.guests = guests;
    tb.seatedAt = this.t;
    tb.leaveAt = Infinity;
    tb.priority = "normal";
    tb.priorityAppliedToOrder = false;
    tb.voucher = false;
    tb.checkOverrideIdr = undefined;
    tb.longStayOverride = false;
    this.addTask("order", tb.id);
    this.cfg.onEvent?.({ kind: "SEATED", t: this.t, tableId: tb.id, guests });
  }

  private serve(tb: SimTable) {
    const wait = this.t - tb.seatedAt;
    const slaMet = wait <= this.cfg.slaMs;
    this.stats.slaTotal++;
    if (slaMet) this.stats.slaMet++;
    this.firstServiceCount++;
    this.firstServiceWaitTotalMs += wait;
    tb.phase = "eating";
    tb.priority = "normal";
    tb.priorityAppliedToOrder = false;
    tb.leaveAt = this.t + uni(this.service, ...MEAL_MINUTES) * MINUTE;
    this.cfg.onEvent?.({ kind: "SERVED", t: this.t, tableId: tb.id, guests: tb.guests, waitMs: wait, slaMet });
  }

  private leave(tb: SimTable) {
    const guests = tb.guests;
    const wasLongStay = Boolean(tb.longStayOverride);
    const revenueIdr = tb.checkOverrideIdr !== undefined ? tb.checkOverrideIdr : guests * this.cfg.avgCheckIdr;
    this.stats.served++;
    this.stats.turns++;
    this.stats.revenueIdr += revenueIdr;
    tb.phase = "dirty";
    tb.dirtyAt = this.t;
    tb.leaveAt = Infinity;
    tb.checkOverrideIdr = undefined;
    tb.longStayOverride = false;
    tb.priority = "normal";
    tb.priorityAppliedToOrder = false;
    this.addTask("clear", tb.id);
    this.cfg.onEvent?.({ kind: "LEFT", t: this.t, tableId: tb.id, guests, revenueIdr, wasLongStay });
  }

  private clean(tb: SimTable) {
    const dirtyMs = this.t - tb.dirtyAt;
    this.stats.dirtyIdleMs += dirtyMs;
    this.stats.dirtyCount++;
    tb.phase = "empty";
    tb.guests = 0;
    tb.priority = "normal";
    tb.priorityAppliedToOrder = false;
    tb.voucher = false;
    tb.checkOverrideIdr = undefined;
    tb.longStayOverride = false;
    this.cfg.onEvent?.({ kind: "CLEANED", t: this.t, tableId: tb.id, dirtyMs });
  }

  private walkaway(tb: SimTable) {
    const guests = tb.guests;
    const lostIdr = guests * this.cfg.avgCheckIdr;
    this.dropWork(tb.id);
    this.stats.walkaways++;
    this.stats.lostRevenueIdr += lostIdr;
    tb.phase = "empty";
    tb.guests = 0;
    tb.priority = "normal";
    tb.priorityAppliedToOrder = false;
    tb.voucher = false;
    tb.checkOverrideIdr = undefined;
    tb.longStayOverride = false;
    this.cfg.onEvent?.({ kind: "TABLE_WALKAWAY", t: this.t, tableId: tb.id, guests, lostIdr });
  }

  /** Seated guests with nothing served leave after this long (about twice the SLA). */
  private walkawayMs(tb: SimTable): number {
    return tableWalkawayMs(this.cfg.slaMs, tb.voucher);
  }

  /**
   * Start from a floor that is already busy (the dashboard's opening scene)
   * instead of an empty room, so the rush continues what is on screen rather
   * than wiping it. `sinceMs` is how long ago the table entered its phase.
   * Both worlds get the same start, so the A/B stays a fair comparison.
   */
  seed(floor: { id: string; phase: SimPhase; guests: number; sinceMs: number }[], queueParties: number[]) {
    for (const f of floor) {
      const tb = this.table(f.id);
      if (!tb) continue;
      this.dropWork(tb.id);
      tb.phase = f.phase;
      tb.guests = f.phase === "empty" ? 0 : Math.max(1, Math.min(f.guests, tb.seats));
      tb.seatedAt = this.t - f.sinceMs;
      tb.dirtyAt = this.t - f.sinceMs;
      // A party already eating finishes the rest of its meal.
      tb.leaveAt = f.phase === "eating" ? this.t + Math.max(2 * MINUTE, uni(this.service, ...MEAL_MINUTES) * MINUTE - f.sinceMs) : Infinity;
      tb.priority = "normal";
      tb.priorityAppliedToOrder = false;
      tb.voucher = false;
      tb.checkOverrideIdr = undefined;
      tb.longStayOverride = false;
      if (f.phase === "seated") this.addTask("order", tb.id);
      if (f.phase === "dirty") this.addTask("clear", tb.id);
    }
    this.queue = queueParties.map((guests) => ({ guests, arrivedAt: this.t }));
    this.updateStats();
  }

  setRunning(on: boolean) {
    this.running = on;
  }

  step(dtMs: number) {
    let remaining = dtMs;
    while (remaining > 0 && this.running) {
      const d = Math.min(STEP_MS, remaining);
      remaining -= d;
      this.t += d;
      this.tick();
    }
    this.updateStats();
  }

  private updateStats() {
    this.stats.queueDepth = this.queue.length;
    this.stats.simMs = this.t;
    this.stats.kitchenOrders = this.kitchen.length + this.cooks.filter((c) => c.ticket).length;
    this.stats.staffBusy = this.waiters.filter((w) => w.task).length;
    this.stats.staffTotal = this.waiters.length;
    this.stats.rushProgress = this.rushProgress;
  }

  private tick() {
    // Arrivals, following the rush curve.
    while (this.t >= this.nextArrivalAt) {
      const guests = 1 + Math.floor(this.arrivals() * 5);
      this.queue.push({ guests, arrivedAt: this.nextArrivalAt });
      this.nextArrivalAt = this.drawInterarrival();
    }
    // Parties at the door give up.
    const patience = this.a.doorPatienceMinutes * MINUTE;
    const keep: QueuedParty[] = [];
    for (const p of this.queue) {
      if (this.t - p.arrivedAt > patience) {
        const lost = p.guests * this.cfg.avgCheckIdr;
        this.stats.queueWalkaways++;
        this.stats.walkaways++;
        this.stats.lostRevenueIdr += lost;
        this.stats.queueLostIdr += lost;
        this.cfg.onEvent?.({ kind: "QUEUE_WALKAWAY", t: this.t, guests: p.guests, lostIdr: lost });
      } else keep.push(p);
    }
    this.queue = keep;
    // The host seats the first party that fits a free table.
    for (const tb of this.tables) {
      if (this.queue.length === 0) break;
      if (tb.phase !== "empty") continue;
      const idx = this.queue.findIndex((p) => p.guests <= tb.seats && this.t - p.arrivedAt >= HOST_MS);
      if (idx >= 0) {
        const [p] = this.queue.splice(idx, 1);
        this.seatParty(tb, p.guests);
      }
    }
    // Guests: give up waiting for food, or finish eating.
    for (const tb of this.tables) {
      if (tb.phase === "seated" && this.t - tb.seatedAt > this.walkawayMs(tb)) this.walkaway(tb);
      else if (tb.phase === "eating" && this.t >= tb.leaveAt) this.leave(tb);
    }
    // Waiters finish jobs.
    for (const w of this.waiters) {
      if (!w.task || this.t < w.doneAt) continue;
      const k = w.task;
      w.task = null;
      const tb = this.table(k.table);
      if (!tb) continue;
      if (k.kind === "order" && tb.phase === "seated") {
        const pri = tb.priority === "critical" ? 0.4 : tb.priority === "high" ? 0.6 : 1;
        const sizeMult = 1 + 0.08 * (tb.guests - 1);
        const cookMs = this.a.cookMinutes * uni(this.service, 0.7, 1.3) * sizeMult * pri * MINUTE;
        this.kitchen.push({ table: tb.id, queuedAt: this.t, cookMs });
      } else if (k.kind === "deliver" && tb.phase === "seated") this.serve(tb);
      else if (k.kind === "clear" && tb.phase === "dirty") this.clean(tb);
    }
    // Cooks finish orders: the food waits at the pass for a waiter.
    for (const c of this.cooks) {
      if (!c.ticket || this.t < c.doneAt) continue;
      const tb = this.table(c.ticket.table);
      c.ticket = null;
      if (tb?.phase === "seated") this.addTask("deliver", tb.id);
    }
    // Free cooks start the next order (unless kitchen hold is active).
    if (!this.kitchenHeld) {
      for (const c of this.cooks) {
        if (c.ticket || this.kitchen.length === 0) continue;
        const i = this.pickTicket();
        if (i < 0) break;
        const [ticket] = this.kitchen.splice(i, 1);
        c.ticket = ticket;
        c.doneAt = this.t + ticket.cookMs;
      }
    }
    // Free waiters take the next job they know about.
    for (const w of this.waiters) {
      if (w.task) continue;
      const i = this.pickTask();
      if (i < 0) break;
      const [task] = this.tasks.splice(i, 1);
      const [lo, hi] = TASK_MINUTES[task.kind];
      w.task = task;
      w.doneAt = this.t + uni(this.service, lo, hi) * MINUTE;
    }
  }

  // -------------------------------------------------------------------------
  // Commands (floor-plan menu, copilot actions)
  // -------------------------------------------------------------------------

  command(id: string, kind: ManualEvent) {
    const tb = this.table(id);
    if (!tb) return;
    if (kind === "seat" && tb.phase === "empty") {
      // The first party at the door that fits this table (never 3 guests at a 2-seat table).
      const idx = this.queue.findIndex((p) => p.guests <= tb.seats);
      const fromQueue = idx >= 0 ? this.queue.splice(idx, 1)[0] : undefined;
      this.seatParty(tb, fromQueue?.guests ?? Math.min(tb.seats, 2 + Math.floor(this.service() * 3)));
    } else if (kind === "serve" && tb.phase === "seated") {
      this.dropWork(id, ["order", "deliver"]);
      this.serve(tb);
    } else if (kind === "leave" && tb.phase === "eating") this.leave(tb);
    else if (kind === "clean" && tb.phase === "dirty") {
      this.dropWork(id, ["clear"]);
      this.clean(tb);
    }
    this.updateStats();
  }

  setPriority(id: string, level: KitchenPriority) {
    const tb = this.table(id);
    if (!tb) return;
    tb.priority = level;
    const mult = level === "critical" ? 0.4 : level === "high" ? 0.6 : 1;
    for (const c of this.cooks) if (c.ticket?.table === id) c.doneAt = this.t + Math.max(0, c.doneAt - this.t) * mult;
  }

  setVoucher(id: string) {
    const tb = this.table(id);
    if (tb) tb.voucher = true;
  }

  /** One more waiter on the floor (the copilot's "send a runner"), up to 3 extra. */
  addRunner(_zone: Zone) {
    void _zone;
    this.extraWaiters = Math.min(3, this.extraWaiters + 1);
    this.resizeStaff();
    this.updateStats();
  }

  // -------------------------------------------------------------------------
  // Opt-in Timed Incident & Recovery Hooks (disabled unless explicitly called)
  // -------------------------------------------------------------------------

  /** Append additional parties to the door queue at current time without altering existing arrivals. */
  appendQueuedParties(partySizes: readonly number[]) {
    for (const raw of partySizes) {
      const guests = Math.max(1, Math.round(raw));
      this.queue.push({ guests, arrivedAt: this.t });
    }
    this.updateStats();
  }

  /** Hold or resume starting new kitchen tickets while waiters continue taking orders. */
  setKitchenHold(held: boolean) {
    this.kitchenHeld = held;
    this.updateStats();
  }

  isKitchenHeld(): boolean {
    return this.kitchenHeld;
  }

  getKitchenQueue(): readonly { table: string; queuedAt: number; cookMs: number }[] {
    return this.kitchen;
  }

  /** Temporarily mark base waiters unavailable (e.g. staff shortage incident). */
  setBaseWaiterReduction(unavailable: number) {
    const maxUnavailable = Math.max(0, Math.round(this.a.waiters) - 1);
    this.baseWaiterReduction = Math.max(0, Math.min(maxUnavailable, Math.round(unavailable)));
    this.resizeStaff();
    this.updateStats();
  }

  /** Set temporary relief runner count explicitly (so expiry cleanly removes only the relief capacity). */
  setTempReliefWaiters(relief: number) {
    this.tempReliefWaiters = Math.max(0, Math.min(3, Math.round(relief)));
    this.resizeStaff();
    this.updateStats();
  }

  getWaiterBreakdown() {
    const base = Math.max(1, Math.round(this.a.waiters));
    return {
      base,
      unavailable: this.baseWaiterReduction,
      relief: this.tempReliefWaiters,
      active: this.waiters.length,
    };
  }

  /**
   * Model an already-eating table with an explicit elapsed dwell, remaining time
   * until departure, and one-time check override. Cleared automatically on departure.
   */
  setEatingOverride(
    id: string,
    opts: { elapsedMs: number; remainingMs: number; checkIdr: number },
  ): boolean {
    const tb = this.table(id);
    if (!tb || tb.phase !== "eating") return false;
    tb.seatedAt = this.t - Math.max(0, opts.elapsedMs);
    tb.leaveAt = this.t + Math.max(STEP_MS, opts.remainingMs);
    tb.checkOverrideIdr = Math.max(0, Math.round(opts.checkIdr));
    tb.longStayOverride = true;
    this.updateStats();
    return true;
  }

  /**
   * Apply kitchen priority ONCE for a seated party's current order.
   * Repeated calls for the same seating are rejected so cooking speed never compounds
   * and priority never leaks into the next seating. Respects active kitchen holds.
   */
  applyOrderPriorityOnce(id: string, level: Exclude<KitchenPriority, "normal">): boolean {
    const tb = this.table(id);
    if (!tb || tb.phase !== "seated" || tb.priorityAppliedToOrder) return false;
    tb.priority = level;
    tb.priorityAppliedToOrder = true;
    const mult = level === "critical" ? 0.4 : 0.6;
    for (const ticket of this.kitchen) {
      if (ticket.table === id) {
        ticket.cookMs = Math.max(STEP_MS, ticket.cookMs * mult);
      }
    }
    for (const c of this.cooks) {
      if (c.ticket?.table === id) {
        c.doneAt = this.t + Math.max(0, c.doneAt - this.t) * mult;
      }
    }
    return true;
  }

  /** Exact first-service delivery count and total seating-to-delivery wait (includes pre-start elapsed wait). */
  getDeliveryMetrics(): { count: number; totalWaitMs: number } {
    return {
      count: this.firstServiceCount,
      totalWaitMs: this.firstServiceWaitTotalMs,
    };
  }

  // -------------------------------------------------------------------------
  // Read-outs
  // -------------------------------------------------------------------------

  /** Staff and door, for the floor plan. */
  scene(): SimScene {
    return {
      waiters: this.waiters.map((w) => (w.task ? { kind: w.task.kind, table: w.task.table } : null)),
      cooks: this.cooks.map((c) => (c.ticket ? c.ticket.table : null)),
      door: this.queue.map((p) => p.guests),
    };
  }

  /** Where each table is in service, for the floor plan. */
  stages(): Record<string, SimStage> {
    const out: Record<string, SimStage> = {};
    for (const tb of this.tables) {
      const busy = (kind: TaskKind) => this.waiters.some((w) => w.task?.table === tb.id && w.task.kind === kind);
      const pending = (kind: TaskKind) => this.tasks.some((k) => k.table === tb.id && k.kind === kind);
      let st: SimStage = "empty";
      if (tb.phase === "eating") st = "eating";
      else if (tb.phase === "dirty") st = busy("clear") ? "clearing" : "needs_clearing";
      else if (tb.phase === "seated") {
        if (busy("deliver")) st = "serving";
        else if (pending("deliver")) st = "food_ready";
        else if (busy("order")) st = "ordering";
        else if (pending("order")) st = "needs_waiter";
        else st = "in_kitchen";
      }
      out[tb.id] = st;
    }
    return out;
  }

  observe(): Record<string, TableObservation> {
    const out: Record<string, TableObservation> = {};
    for (const tb of this.tables) {
      const person = tb.phase === "seated" || tb.phase === "eating";
      const ware = tb.phase === "eating" || tb.phase === "dirty";
      out[tb.id] = {
        personPresent: person,
        personCount: person ? tb.guests : 0,
        tablewareLabels: ware ? (tb.phase === "eating" ? ["bowl", "cup", "plate"] : ["plate", "cup"]) : [],
        tablewarePresent: ware,
        plateScore: ware ? 0.82 : 0.08,
      };
    }
    return out;
  }
}
