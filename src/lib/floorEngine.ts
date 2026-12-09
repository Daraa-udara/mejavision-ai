// Client-side orchestrator. Owns the clock, the simulated worlds, the latest
// vision observations, and runs every table through the state machine at
// 10 Hz. React only *reads* the store, so rendering is decoupled from both
// this tick and the (slower) CV inference loop.

import { SimWorld, floorLayout } from "./simulation";
import { applyManualEvent, createTable, defaultConfig, stepTable, type SMEvent } from "./stateMachine";
import {
  addLedger,
  audit,
  claimEngine,
  emptyKpis,
  getState,
  layoutTables,
  registerEngine,
  setState,
  startSync,
  type SyncCommand,
} from "./store";
import type { AgentAction, FloorSnapshot } from "./agent/protocol";
import type { FloorEvent, ManualEvent, ROI, SourceMode, TableObservation, TableState, Zone } from "./types";
import { formatIdr } from "./economics";

const TICK_MS = 100;

class FloorEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastReal = 0;
  private epoch = 0;
  simAI: SimWorld | null = null;
  simManual: SimWorld | null = null;
  demoWorld: SimWorld | null = null;
  private visionObs: Record<string, TableObservation> = {};
  private lastQueueLost = 0;
  private lastQueueCount = 0;
  /** Demo CCTV runs on sim time so dwell/grace windows scale with demo speed. */
  private demoClock = 0;
  private seed = 20261208;
  private eventSeq = 0;

  get active() {
    return this.timer !== null;
  }

  /** Start ticking in this tab (the dashboard). Idempotent. */
  start() {
    startSync();
    registerEngine(
      (cmd) => this.handleCommand(cmd),
      () => this.active,
      () => this.stop(),
    );
    if (this.timer) return;
    claimEngine();
    this.epoch = performance.now();
    this.lastReal = performance.now();
    const s = getState();
    // Re-create worlds for the persisted mode so a reload continues cleanly.
    this.setSource(s.source, true);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    setState({ engineTab: "self" });
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Register as a passive mirror (no tick) so commands from this tab still route correctly. */
  attachPassive() {
    startSync();
    registerEngine(
      (cmd) => this.handleCommand(cmd),
      () => this.active,
      () => this.stop(),
    );
  }

  private realClock() {
    return performance.now() - this.epoch;
  }

  private cfg() {
    const s = getState().settings;
    return defaultConfig(s.slaSeconds, s.dwellSeconds, s.graceSeconds);
  }

  private newWorld(aiAssisted: boolean, rush = true) {
    const s = getState().settings;
    return new SimWorld({
      tableCount: s.tableCount,
      slaMs: s.slaSeconds * 1000,
      avgCheckIdr: s.avgCheckIdr,
      aiAssisted,
      seed: this.seed,
      rush,
    });
  }

  // -------------------------------------------------------------------------
  // Mode / zone management
  // -------------------------------------------------------------------------
  setSource(mode: SourceMode, keepKpis = false) {
    const s = getState();
    this.visionObs = {};
    this.lastQueueLost = 0;
    this.lastQueueCount = 0;
    this.simAI = this.simManual = this.demoWorld = null;
    let tables: TableState[] = [];
    let clock = this.realClock();
    if (mode === "sim") {
      this.simAI = this.newWorld(true);
      this.simManual = this.newWorld(false);
      clock = 0;
      tables = layoutTables(s.settings.tableCount, 0);
    } else if (mode === "demo") {
      this.demoClock = keepKpis && s.source === "demo" ? s.clock : 0;
      clock = this.demoClock;
      this.demoWorld = new SimWorld({
        tableCount: 8,
        slaMs: s.settings.slaSeconds * 1000,
        avgCheckIdr: s.settings.avgCheckIdr,
        // The footage shows a floor *before* intervention (manual staff timings),
        // so DIRTY and URGENT tables actually occur for the cameras to catch.
        // Approved agent actions (runners, kitchen priority) speed this world up.
        aiAssisted: false,
        seed: this.seed + 1,
        rush: true,
      });
      this.demoWorld.setRunning(true);
      // Tables appear once Auto-Scan locks them.
      tables = keepKpis && s.source === "demo" ? s.tables : [];
    } else {
      tables = keepKpis && s.source === mode ? s.tables : [];
    }
    setState({
      source: mode,
      clock,
      tables: tables.map((t) => (keepKpis ? t : { ...t, statusSince: clock })),
      events: keepKpis ? s.events : [],
      kpis: keepKpis ? s.kpis : emptyKpis(),
      sim: { ...s.sim, running: false },
    });
    if (!keepKpis) audit("system", "input_mode", `Switched input mode to ${mode.toUpperCase()}`);
  }

  /** Replace zones after auto-scan or ROI edits (CV modes). Keeps state of tables that persist. */
  setZones(rois: ROI[], reason: string) {
    const s = getState();
    const clock = s.clock;
    const tables = rois.map((roi, i) => {
      const existing = s.tables[i];
      const zone: Zone = roi.x + roi.w / 2 < 0.5 ? "A" : "B";
      if (existing) return { ...existing, roi, zone, name: `Meja ${i + 1}`, id: `T${i + 1}` };
      return createTable(`T${i + 1}`, `Meja ${i + 1}`, zone, roi, clock);
    });
    setState({ tables });
    audit("system", "zones_locked", `${tables.length} table zone(s) locked · ${reason}`);
  }

  updateZone(id: string, roi: ROI) {
    setState((s) => ({
      tables: s.tables.map((t) => (t.id === id ? { ...t, roi, zone: roi.x + roi.w / 2 < 0.5 ? "A" : "B" } : t)),
    }));
  }

  addZone(roi: ROI) {
    const s = getState();
    const n = s.tables.reduce((m, t) => Math.max(m, Number(t.id.slice(1)) || 0), 0) + 1;
    const t = createTable(`T${n}`, `Meja ${n}`, roi.x + roi.w / 2 < 0.5 ? "A" : "B", roi, s.clock);
    setState({ tables: [...s.tables, t] });
    audit("manager", "zone_added", `${t.name} drawn manually`);
  }

  removeZone(id: string) {
    setState((s) => ({ tables: s.tables.filter((t) => t.id !== id) }));
  }

  setVisionObservations(obs: Record<string, TableObservation>) {
    this.visionObs = obs;
  }

  // -------------------------------------------------------------------------
  // Simulation controls
  // -------------------------------------------------------------------------
  setSimRunning(on: boolean) {
    this.simAI?.setRunning(on);
    this.simManual?.setRunning(on);
    setState((s) => ({ sim: { ...s.sim, running: on } }));
    audit("manager", on ? "rush_sim_start" : "rush_sim_pause", `Rush-hour simulation ${on ? "started" : "paused"}`);
  }

  setSimAiMode(ai: boolean) {
    setState((s) => ({ sim: { ...s.sim, aiMode: ai } }));
  }

  resetSim() {
    this.seed++;
    this.setSource("sim");
  }

  /** Rebuild after settings that change the floor (table count, SLA). */
  applySettingsChange() {
    const s = getState();
    if (s.source === "sim") this.setSource("sim");
    else if (this.demoWorld) this.demoWorld.cfg.slaMs = s.settings.slaSeconds * 1000;
  }

  private displayedWorld(): SimWorld | null {
    const s = getState();
    if (s.source !== "sim") return null;
    return s.sim.aiMode ? this.simAI : this.simManual;
  }

  // -------------------------------------------------------------------------
  // Tick
  // -------------------------------------------------------------------------
  private tick() {
    const nowReal = performance.now();
    const dtReal = Math.min(500, nowReal - this.lastReal);
    this.lastReal = nowReal;
    const s = getState();
    const speed = s.settings.demoSpeed;
    let clock: number;
    let obs: Record<string, TableObservation>;

    if (s.source === "sim" && this.simAI && this.simManual) {
      this.simAI.step(dtReal * speed);
      this.simManual.step(dtReal * speed);
      const world = (s.sim.aiMode ? this.simAI : this.simManual)!;
      clock = world.t;
      obs = world.observe();
    } else if (s.source === "demo" && this.demoWorld) {
      this.demoWorld.step(dtReal * speed);
      this.demoClock += dtReal * speed;
      clock = this.demoClock;
      obs = this.visionObs;
    } else {
      clock = this.realClock();
      obs = this.visionObs;
    }

    const cfg = this.cfg();
    const kpis = { ...s.kpis };
    const newEvents: FloorEvent[] = [];
    const tables = s.tables.map((t) => {
      const r = stepTable(t, obs[t.id] ?? null, clock, cfg);
      this.recordEvents(r.table, r.events, clock, kpis, newEvents);
      return r.table;
    });

    // Queue walk-aways are invisible to table cameras; take them from the world.
    const world = s.source === "sim" ? this.displayedWorld() : null;
    if (world) {
      const delta = world.stats.queueLostIdr - this.lastQueueLost;
      if (delta > 0) {
        kpis.lostRevenueIdr += delta;
        kpis.walkaways += world.stats.queueWalkaways - this.lastQueueCount;
      }
      this.lastQueueLost = world.stats.queueLostIdr;
      this.lastQueueCount = world.stats.queueWalkaways;
    }

    const backlog = tables.filter((t) => t.status === "WAITING" || t.status === "URGENT").length;
    setState({
      clock,
      tables,
      kpis,
      kitchenBacklog: backlog,
      events: newEvents.length ? [...newEvents.reverse(), ...s.events].slice(0, 120) : s.events,
      sim:
        s.source === "sim" && this.simAI && this.simManual
          ? {
              ...s.sim,
              ai: { ...this.simAI.stats },
              manual: { ...this.simManual.stats },
              queueDepth: (s.sim.aiMode ? this.simAI : this.simManual).queue.length,
            }
          : s.sim,
    });
  }

  private recordEvents(t: TableState, evs: SMEvent[], clock: number, kpis: ReturnType<typeof emptyKpis>, out: FloorEvent[]) {
    const avg = getState().settings.avgCheckIdr;
    for (const e of evs) {
      const ev: FloorEvent = {
        id: `E${++this.eventSeq}`,
        t: clock,
        wall: Date.now(),
        tableId: t.id,
        tableName: t.name,
        kind: e.kind,
        waitMs: e.waitMs,
        dirtyMs: e.dirtyMs,
        slaMet: e.slaMet,
      };
      if (e.kind === "SERVED") {
        kpis.slaTotal++;
        if (e.slaMet) kpis.slaMet++;
        kpis.waitMsTotal += e.waitMs ?? 0;
      } else if (e.kind === "LEFT") {
        ev.revenueIdr = (e.guests || 1) * avg;
        kpis.revenueIdr += ev.revenueIdr;
        kpis.turns++;
      } else if (e.kind === "CLEANED") {
        kpis.dirtyIdleMsTotal += e.dirtyMs ?? 0;
        kpis.dirtyCleanCount++;
      } else if (e.kind === "WALKAWAY") {
        ev.revenueIdr = (e.guests || 1) * avg;
        kpis.walkaways++;
        kpis.lostRevenueIdr += ev.revenueIdr;
      }
      out.push(ev);
    }
  }

  // -------------------------------------------------------------------------
  // Commands (floor plan clicks, staff app, cross-tab)
  // -------------------------------------------------------------------------
  handleCommand(cmd: SyncCommand) {
    if (cmd.kind === "settings") {
      setState((s) => ({ settings: { ...s.settings, ...cmd.patch } }));
      return;
    }
    this.tableEvent(cmd.tableId, cmd.event, cmd.actor);
  }

  tableEvent(tableId: string, event: ManualEvent, actor: "staff" | "manager") {
    const s = getState();
    const world = s.source === "sim" ? this.displayedWorld() : s.source === "demo" ? this.demoWorld : null;
    world?.command(tableId, event);
    // Keep the shadow world in lock-step for manual clicks so the comparison stays fair.
    if (s.source === "sim") {
      const shadow = s.sim.aiMode ? this.simManual : this.simAI;
      shadow?.command(tableId, event);
    }
    const cfg = this.cfg();
    const kpis = { ...s.kpis };
    const newEvents: FloorEvent[] = [];
    let name = tableId;
    const tables = s.tables.map((t) => {
      if (t.id !== tableId) return t;
      name = t.name;
      const r = applyManualEvent(t, event, s.clock, cfg);
      this.recordEvents(r.table, r.events, s.clock, kpis, newEvents);
      return r.table;
    });
    setState({ tables, kpis, events: [...newEvents.reverse(), ...s.events].slice(0, 120) });
    const verbs: Record<ManualEvent, string> = { seat: "Seated guests", serve: "Served food", leave: "Guests left", clean: "Cleaned table" };
    audit(actor, `table_${event}`, `${verbs[event]} · ${name}`);
  }

  // -------------------------------------------------------------------------
  // Agent actions (after HITL approval, or autonomous low-stakes ones)
  // -------------------------------------------------------------------------
  applyAgentAction(action: AgentAction, meta: { approvedBy: "manager" | "agent"; costIdr: number; protectedIdr: number; title: string }) {
    const s = getState();
    if (action.tool === "trigger_kitchen_prep_priority") {
      const { table_id, priority_level } = action.input;
      setState({ tables: s.tables.map((t) => (t.id === table_id ? { ...t, kitchenPriority: priority_level } : t)) });
      this.simAI?.setPriority(table_id, priority_level);
      this.simManual?.setPriority(table_id, priority_level);
      this.demoWorld?.setPriority(table_id, priority_level);
      addLedger({ kind: "kitchen_priority", label: meta.title, costIdr: 0, protectedIdr: meta.protectedIdr });
    } else if (action.tool === "draft_recovery_voucher") {
      const { table_id, discount_pct, max_value_idr } = action.input;
      setState({
        tables: s.tables.map((t) => (t.id === table_id ? { ...t, voucher: { pct: discount_pct, maxIdr: max_value_idr } } : t)),
      });
      this.displayedWorld()?.setVoucher(table_id);
      this.demoWorld?.setVoucher(table_id);
      addLedger({ kind: "voucher", label: meta.title, costIdr: meta.costIdr, protectedIdr: meta.protectedIdr });
    } else if (action.tool === "draft_staff_reassignment") {
      const { staff_id, target_zone, shift_extension_mins } = action.input;
      setState({
        staff: s.staff.map((m) =>
          m.id === staff_id
            ? {
                ...m,
                zone: target_zone,
                onShift: true,
                shiftEndsInMins: m.shiftEndsInMins + shift_extension_mins,
                extensionMins: m.extensionMins + shift_extension_mins,
              }
            : m,
        ),
      });
      this.displayedWorld()?.addRunner(target_zone);
      this.demoWorld?.addRunner(target_zone);
      addLedger({ kind: "reassignment", label: meta.title, costIdr: meta.costIdr, protectedIdr: meta.protectedIdr });
    } else if (action.tool === "propose_floor_policy") {
      if (action.input.policy !== "pause_walkins") {
        const zones: Zone[] = action.input.scope === "ALL" ? ["A", "B"] : [action.input.scope];
        zones.forEach((z) => this.displayedWorld()?.addRunner(z));
      }
      addLedger({ kind: "floor_policy", label: meta.title, costIdr: meta.costIdr, protectedIdr: meta.protectedIdr });
    }
    audit(
      meta.approvedBy,
      meta.approvedBy === "manager" ? "hitl_approved_executed" : "agent_autonomous_action",
      `${meta.title} · cost ${formatIdr(meta.costIdr)} · protects ${formatIdr(meta.protectedIdr)}`,
    );
  }

  snapshot(): FloorSnapshot {
    const s = getState();
    const now = s.clock;
    const sec = (v: number | null) => (v === null ? 0 : Math.max(0, Math.round((now - v) / 1000)));
    return {
      capturedAt: new Date().toISOString(),
      source: s.source,
      settings: { slaSeconds: s.settings.slaSeconds, avgCheckIdr: s.settings.avgCheckIdr, tableCount: s.tables.length },
      tables: s.tables.map((t) => ({
        id: t.id,
        name: t.name,
        zone: t.zone,
        status: t.status,
        seats: t.seats,
        guests: t.guests,
        waitSec: t.status === "WAITING" || t.status === "URGENT" ? sec(t.waitStart) : 0,
        diningSec: t.status === "DINING" ? sec(t.diningStart) : 0,
        dirtySec: t.status === "DIRTY" ? sec(t.dirtySince) : 0,
        kitchenPriority: t.kitchenPriority,
        hasVoucher: t.voucher !== null,
      })),
      queueDepth: s.source === "sim" ? s.sim.queueDepth : this.demoWorld?.queue.length ?? 0,
      kitchenBacklog: s.kitchenBacklog,
      staff: s.staff,
      kpis: s.kpis,
      committedPayrollIdr: s.ledger.filter((l) => l.kind === "reassignment").reduce((a, l) => a + l.costIdr, 0),
    };
  }
}

export const floorEngine = new FloorEngine();

/** For layout previews (floor plan in landing etc.). */
export { floorLayout };
