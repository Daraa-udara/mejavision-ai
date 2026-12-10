// Ground-truth restaurant world used by the 2D floor plan (Mode C) and by the
// guest queue behind demo CCTV mode. Two worlds built from the same seed see the
// exact same guest arrivals, so "With MejaVision AI" vs "Manual" differ only
// in how fast staff notice and react.

import type { ManualEvent, ROI, SimStats, TableObservation, Zone, KitchenPriority } from "./types";

export type SimPhase = "empty" | "seated" | "eating" | "dirty";

export interface SimTable {
  id: string;
  name: string;
  zone: Zone;
  seats: number;
  roi: ROI;
  phase: SimPhase;
  guests: number;
  seatedAt: number;
  serveAt: number;
  leaveAt: number;
  dirtyAt: number;
  cleanAt: number;
  priority: KitchenPriority;
  voucher: boolean;
}

export interface SimConfig {
  tableCount: number;
  slaMs: number;
  avgCheckIdr: number;
  aiAssisted: boolean;
  seed: number;
  rush: boolean;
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

export class SimWorld {
  t = 0;
  cfg: SimConfig;
  tables: SimTable[];
  queue: QueuedParty[] = [];
  stats: SimStats = emptyStats();
  running = false;
  extraRunners: Record<Zone, number> = { A: 0, B: 0 };
  private arrivals: () => number;
  private service: () => number;
  private nextArrivalAt: number;

  constructor(cfg: SimConfig) {
    this.cfg = cfg;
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
      serveAt: Infinity,
      leaveAt: Infinity,
      dirtyAt: 0,
      cleanAt: Infinity,
      priority: "normal",
      voucher: false,
    }));
    this.nextArrivalAt = this.drawInterarrival();
  }

  private drawInterarrival(): number {
    const base = (this.cfg.rush ? 34_000 : 70_000) / Math.max(1, this.cfg.tableCount);
    return this.t + -Math.log(1 - this.arrivals() * 0.999) * base;
  }

  private kitchenMs(tb: SimTable): number {
    const mult = tb.priority === "critical" ? 0.4 : tb.priority === "high" ? 0.6 : 1;
    // Without AI, a waiter has to notice the seated table before the order even reaches the kitchen.
    const notice = this.cfg.aiAssisted ? uni(this.service, 0.5, 2) : uni(this.service, 5, 15);
    return (uni(this.service, 6, 15) * mult + notice) * 1000;
  }

  private cleanReactionMs(tb: SimTable): number {
    const boost = Math.pow(0.6, this.extraRunners[tb.zone]);
    const react = this.cfg.aiAssisted ? uni(this.service, 2, 4) : uni(this.service, 12, 28);
    return (react * boost + 2.5) * 1000;
  }

  private walkawayMs(tb: SimTable): number {
    return this.cfg.slaMs * (tb.voucher ? 3.2 : 2) + 4000;
  }

  private seatParty(tb: SimTable, guests: number) {
    tb.phase = "seated";
    tb.guests = guests;
    tb.seatedAt = this.t;
    tb.serveAt = this.running ? this.t + this.kitchenMs(tb) : Infinity;
    tb.leaveAt = Infinity;
  }

  private serve(tb: SimTable) {
    const wait = this.t - tb.seatedAt;
    this.stats.slaTotal++;
    if (wait <= this.cfg.slaMs) this.stats.slaMet++;
    tb.phase = "eating";
    tb.serveAt = Infinity;
    tb.leaveAt = this.running ? this.t + uni(this.service, 18, 30) * 1000 : Infinity;
  }

  private leave(tb: SimTable) {
    this.stats.served++;
    this.stats.turns++;
    this.stats.revenueIdr += tb.guests * this.cfg.avgCheckIdr;
    tb.phase = "dirty";
    tb.dirtyAt = this.t;
    tb.leaveAt = Infinity;
    tb.cleanAt = this.running ? this.t + this.cleanReactionMs(tb) : Infinity;
  }

  private clean(tb: SimTable) {
    this.stats.dirtyIdleMs += this.t - tb.dirtyAt;
    this.stats.dirtyCount++;
    tb.phase = "empty";
    tb.guests = 0;
    tb.cleanAt = Infinity;
    tb.priority = "normal";
    tb.voucher = false;
  }

  private walkaway(tb: SimTable) {
    this.stats.walkaways++;
    this.stats.lostRevenueIdr += tb.guests * this.cfg.avgCheckIdr;
    tb.phase = "empty";
    tb.guests = 0;
    tb.serveAt = Infinity;
    tb.priority = "normal";
    tb.voucher = false;
  }

  /**
   * Start from a floor that is already busy (the dashboard's opening scene)
   * instead of an empty room, so the rush continues what is on screen rather
   * than wiping it. `sinceMs` is how long ago the table entered its phase.
   * Both worlds get the same start, so the A/B stays a fair comparison.
   */
  seed(floor: { id: string; phase: SimPhase; guests: number; sinceMs: number }[], queueParties: number[]) {
    for (const f of floor) {
      const tb = this.tables.find((x) => x.id === f.id);
      if (!tb) continue;
      tb.phase = f.phase;
      tb.guests = f.phase === "empty" ? 0 : Math.max(1, Math.min(f.guests, tb.seats));
      tb.seatedAt = this.t - f.sinceMs;
      tb.dirtyAt = this.t - f.sinceMs;
      tb.serveAt = tb.leaveAt = tb.cleanAt = Infinity;
      tb.priority = "normal";
      tb.voucher = false;
    }
    this.queue = queueParties.map((guests) => ({ guests, arrivedAt: this.t }));
  }

  setRunning(on: boolean) {
    if (on === this.running) return;
    this.running = on;
    if (on) {
      this.nextArrivalAt = this.drawInterarrival();
      for (const tb of this.tables) {
        if (tb.phase === "seated" && tb.serveAt === Infinity) tb.serveAt = this.t + this.kitchenMs(tb);
        if (tb.phase === "eating" && tb.leaveAt === Infinity) tb.leaveAt = this.t + uni(this.service, 18, 30) * 1000;
        if (tb.phase === "dirty" && tb.cleanAt === Infinity) tb.cleanAt = this.t + this.cleanReactionMs(tb);
      }
    }
  }

  step(dtMs: number) {
    let remaining = dtMs;
    while (remaining > 0) {
      const d = Math.min(250, remaining);
      remaining -= d;
      this.t += d;
      if (this.running) this.tick();
    }
    this.stats.queueDepth = this.queue.length;
    this.stats.simMs = this.t;
  }

  private tick() {
    // Arrivals
    while (this.t >= this.nextArrivalAt) {
      const guests = 1 + Math.floor(this.arrivals() * 5);
      this.queue.push({ guests, arrivedAt: this.nextArrivalAt });
      this.nextArrivalAt = this.drawInterarrival();
    }
    // Queue patience: parties at the door leave after 25s
    const patience = 25_000;
    const keep: QueuedParty[] = [];
    for (const p of this.queue) {
      if (this.t - p.arrivedAt > patience) {
        this.stats.queueWalkaways++;
        this.stats.walkaways++;
        this.stats.lostRevenueIdr += p.guests * this.cfg.avgCheckIdr;
        this.stats.queueLostIdr += p.guests * this.cfg.avgCheckIdr;
      } else keep.push(p);
    }
    this.queue = keep;
    // Seat from the queue (host takes ~1.5s once a table is clean)
    for (const tb of this.tables) {
      if (this.queue.length === 0) break;
      if (tb.phase !== "empty") continue;
      const idx = this.queue.findIndex((p) => p.guests <= tb.seats && this.t - p.arrivedAt >= 1500);
      if (idx >= 0) {
        const [p] = this.queue.splice(idx, 1);
        this.seatParty(tb, p.guests);
      }
    }
    // Phase progression
    for (const tb of this.tables) {
      if (tb.phase === "seated") {
        if (this.t >= tb.serveAt) this.serve(tb);
        else if (this.t - tb.seatedAt > this.walkawayMs(tb)) this.walkaway(tb);
      } else if (tb.phase === "eating" && this.t >= tb.leaveAt) this.leave(tb);
      else if (tb.phase === "dirty" && this.t >= tb.cleanAt) this.clean(tb);
    }
  }

  command(id: string, kind: ManualEvent) {
    const tb = this.tables.find((x) => x.id === id);
    if (!tb) return;
    if (kind === "seat" && tb.phase === "empty") {
      // The first party at the door that fits this table (never 3 guests at a 2-seat table).
      const idx = this.queue.findIndex((p) => p.guests <= tb.seats);
      const fromQueue = idx >= 0 ? this.queue.splice(idx, 1)[0] : undefined;
      this.seatParty(tb, fromQueue?.guests ?? Math.min(tb.seats, 2 + Math.floor(this.service() * 3)));
    } else if (kind === "serve" && tb.phase === "seated") this.serve(tb);
    else if (kind === "leave" && tb.phase === "eating") this.leave(tb);
    else if (kind === "clean" && tb.phase === "dirty") this.clean(tb);
  }

  setPriority(id: string, level: KitchenPriority) {
    const tb = this.tables.find((x) => x.id === id);
    if (!tb) return;
    tb.priority = level;
    if (tb.phase === "seated" && this.running) {
      const remaining = Math.max(0, tb.serveAt - this.t);
      const mult = level === "critical" ? 0.4 : level === "high" ? 0.6 : 1;
      tb.serveAt = this.t + remaining * mult;
    }
  }

  setVoucher(id: string) {
    const tb = this.tables.find((x) => x.id === id);
    if (tb) tb.voucher = true;
  }

  addRunner(zone: Zone) {
    this.extraRunners[zone] = Math.min(3, this.extraRunners[zone] + 1);
    for (const tb of this.tables) {
      if (tb.zone === zone && tb.phase === "dirty" && this.running) {
        tb.cleanAt = Math.min(tb.cleanAt, this.t + 2500);
      }
    }
  }

  observe(): Record<string, TableObservation> {
    const out: Record<string, TableObservation> = {};
    for (const tb of this.tables) {
      const person = tb.phase === "seated" || tb.phase === "eating";
      const ware = tb.phase === "eating" || tb.phase === "dirty";
      out[tb.id] = {
        personPresent: person,
        personCount: person ? tb.guests : 0,
        tablewarePresent: ware,
        tablewareLabels: ware ? (tb.phase === "eating" ? ["bowl", "cup", "plate"] : ["plate", "cup"]) : [],
        plateScore: ware ? 0.82 : 0.08,
      };
    }
    return out;
  }
}
