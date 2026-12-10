// Client-side orchestrator. Owns the clock, the simulated worlds, the latest
// vision observations, and runs every table through the state machine at
// 10 Hz. Synced directly with the shared Zustand store (`useFloorStore`).

import { SimWorld, floorLayout, type SimPhase, type SimTable } from "./simulation";
import { applyManualEvent, createTable, defaultConfig, rezone, simConfig, stepTable, type SMEvent, cameraConfig } from "./stateMachine";
import {
  addLedger,
  audit,
  buildShowcaseTables,
  claimEngine,
  emptyKpis,
  getState,
  registerEngine,
  setState,
  startSync,
  type SyncCommand,
} from "./store";
import { useFloorStore } from "@/store/useFloorStore";
import { isTableLowYield, tableDwellMinutes, tableOpportunityCostIdr } from "./status";
import type { AgentAction, FloorSnapshot } from "./agent/protocol";
import type { FloorEvent, ManualEvent, PosItem, ROI, RushAssumptions, SimSample, SourceMode, TableObservation, TableState, Zone } from "./types";
import { formatIdr } from "./economics";

const TICK_MS = 100;
/**
 * Camera observations older than this are not evidence any more (the clip is
 * paused, the tab was hidden, the camera stalled, the model is reloading).
 * The tables are then held as they are, instead of re-reading the last frame
 * as "still here" forever or timing everybody out as "left".
 */
const VISION_STALE_MS = 3000;
// (The demo clip is a recording: while it is not playing its clock stops too.)

function synthPosCheck(guests: number, avgCheckIdr: number, idSeed: string): { items: PosItem[]; total: number } {
  const g = Math.max(1, guests);
  const mainPrice = Math.round(avgCheckIdr * 0.72);
  const drinkPrice = Math.round(avgCheckIdr * 0.28);
  const items: PosItem[] = [
    { id: `${idSeed}-m`, name: "House Main Course", qty: g, priceIdr: mainPrice * g },
    { id: `${idSeed}-d`, name: "Specialty Beverage", qty: g, priceIdr: drinkPrice * g },
  ];
  return { items, total: (mainPrice + drinkPrice) * g };
}

/** Input mode the landing-page tour switched away from, restored when the dashboard opens. */
const TOUR_RESUME_KEY = "mejavision-tour-resume-source";

class FloorEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastReal = 0;
  private lastUiCommit = 0;
  private idleClockAccum = 0;
  private epoch = 0;
  simAI: SimWorld | null = null;
  simManual: SimWorld | null = null;
  private visionObs: Record<string, TableObservation> = {};
  /** performance.now() of the last camera observations. */
  private visionObsAt = -Infinity;
  /** Engine clock when the camera observations went stale; null while they are live. */
  private visionStaleSince: number | null = null;
  private lastQueueLost = 0;
  private lastQueueCount = 0;
  private seed = 20261208;
  /**
   * Dashboard clock minus simulation time. The worlds stand still while the
   * rush is paused but the dashboard clock keeps running, so this is re-set on
   * every start: the timers carry on instead of jumping back.
   */
  private simOffset = 0;
  /** Scenario the worlds were last given (settings.rush), to apply changes live. */
  private appliedRush: RushAssumptions | null = null;
  /** Simulation time of the last chart point. */
  private lastSampleT = 0;
  /** One chart point per restaurant minute (120 points over a two-hour rush). */
  private static readonly SAMPLE_MS = 60_000;
  private eventSeq = 0;

  get active() {
    return this.timer !== null;
  }

  /** Start ticking in this tab. Idempotent. */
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
    this.setSource(s.source, true);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    setState({ engineTab: "self" });
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * The landing page's 3D tour, when no other tab runs the floor: it shows
   * its own simulated café. A camera mode has no video on that page (its clock
   * would stand still), so the mode the dashboard was in is remembered and
   * put back by restoreAfterTour() when the dashboard opens.
   */
  startTourPreview() {
    this.start();
    const s = getState();
    if (s.source === "sim" && s.tables.length > 0) return;
    if (s.source !== "sim") {
      try {
        localStorage.setItem(TOUR_RESUME_KEY, s.source);
      } catch {
        /* private mode: the dashboard just opens in the simulator */
      }
    }
    this.setSource("sim");
  }

  /** Put back the input mode the 3D tour switched away from (see startTourPreview). */
  restoreAfterTour() {
    let mode: string | null = null;
    try {
      mode = localStorage.getItem(TOUR_RESUME_KEY);
      localStorage.removeItem(TOUR_RESUME_KEY);
    } catch {
      return;
    }
    if ((mode === "demo" || mode === "webcam") && getState().source === "sim") this.setSource(mode);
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
    const st = getState();
    const s = st.settings;
    const cfg = defaultConfig(s.slaSeconds, s.dwellSeconds, s.graceSeconds);
    return st.source === "sim" ? simConfig(cfg) : cameraConfig(cfg);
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
      assumptions: s.rush,
    });
  }

  // -------------------------------------------------------------------------
  // Mode / zone management
  // -------------------------------------------------------------------------
  setSource(mode: SourceMode, keepKpis = false) {
    const s = getState();
    this.clearVision();
    this.lastQueueLost = 0;
    this.lastQueueCount = 0;
    this.simAI = this.simManual = null;
    let tables: TableState[] = [];
    let clock = this.realClock();

    let queueDepth = s.sim.queueDepth;
    if (mode === "sim") {
      this.simAI = this.newWorld(true);
      this.simManual = this.newWorld(false);
      clock = keepKpis ? s.clock : 0;
      tables = keepKpis && s.tables.length > 0 ? s.tables : buildShowcaseTables(s.settings.tableCount, 0);
      if (!keepKpis) queueDepth = 4;
      // The worlds start from the floor on screen (and its door queue), so
      // starting the rush continues the scene instead of emptying it.
      const floor = tables.map((t) => worldPhaseOf(t, clock));
      const parties = Array.from({ length: queueDepth }, (_, i) => [2, 4, 3, 2, 5, 1][i % 6]);
      this.simAI.seed(floor, parties);
      this.simManual.seed(floor, parties);
      this.simOffset = clock - this.simAI.t;
      this.appliedRush = s.settings.rush;
      this.lastSampleT = 0;
    } else {
      // Demo CCTV and the webcam are camera inputs: real time, no hidden simulation.
      tables = keepKpis && s.source === mode ? s.tables : [];
      // No camera watches the door, so there is no known queue: the simulator's
      // queue must not feed the low-yield rule or the opportunity cost here.
      queueDepth = 0;
    }

    setState({
      source: mode,
      clock,
      tables: tables.map((t) => (keepKpis ? t : { ...t, statusSince: clock })),
      events: keepKpis ? s.events : [],
      kpis: keepKpis ? s.kpis : emptyKpis(),
      sim: {
        ...s.sim,
        running: false,
        queueDepth,
        // New worlds: the A/B comparison and its chart start again too.
        ...(mode === "sim" && this.simAI && this.simManual
          ? {
              ai: { ...this.simAI.stats },
              manual: { ...this.simManual.stats },
              history: [sampleOf(this.simAI, this.simManual)],
              stages: (s.sim.aiMode ? this.simAI : this.simManual).stages(), scene: (s.sim.aiMode ? this.simAI : this.simManual).scene(),
            }
          : {}),
      },
    });
    if (!keepKpis) audit("system", "input_mode", `Switched input mode to ${mode.toUpperCase()}`);
  }

  /**
   * Replace all zones. A new zone keeps the state of the old zone it mostly
   * covers (a re-scan that finds the same table a few pixels off keeps its
   * guests and timers); any other zone starts empty. Matching by list
   * position gave a new zone the guests and timers of whatever table used to
   * be first, e.g. the whole-frame Instant zone inherited Meja 1's diners.
   */
  setZones(rois: ROI[], reason: string) {
    const s = getState();
    const tables = rezone(s.tables, rois, s.clock);
    // Observations are keyed by table id, and the ids were just renumbered.
    this.clearVision();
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

  /**
   * Start every table from a clean slate but keep the zones. Used when the
   * demo clip loops: the scene jumps back 35 s, and evidence from the end of
   * the clip (an empty seat, a glass left behind) must not carry over.
   */
  resetTableStates(reason: string) {
    const s = getState();
    this.clearVision();
    setState({ tables: s.tables.map((t) => createTable(t.id, t.name, t.zone, t.roi, s.clock, t.seats)) });
    audit("system", "tables_reset", reason);
  }

  setVisionObservations(obs: Record<string, TableObservation>) {
    this.visionObs = obs;
    this.visionObsAt = performance.now();
  }

  private clearVision() {
    this.visionObs = {};
    this.visionObsAt = -Infinity;
    this.visionStaleSince = null;
  }

  /**
   * Camera feed came back after a gap: move every table's evidence times
   * forward by the gap, so time without pictures is neither read as "the
   * guests left" nor as "they sat here all along". Business timers (wait,
   * dining, dirty) keep real time.
   */
  private shiftEvidence(tables: TableState[], gap: number): TableState[] {
    const sh = (v: number | null) => (v === null ? null : v + gap);
    return tables.map((t) => ({
      ...t,
      personSince: sh(t.personSince),
      personLastSeen: sh(t.personLastSeen),
      tablewareSince: sh(t.tablewareSince),
      tablewareLastSeen: sh(t.tablewareLastSeen),
    }));
  }

  // -------------------------------------------------------------------------
  // Simulation controls
  // -------------------------------------------------------------------------
  setSimRunning(on: boolean) {
    if (on && this.simAI) this.simOffset = getState().clock - this.simAI.t;
    this.simAI?.setRunning(on);
    this.simManual?.setRunning(on);
    setState((s) => ({ sim: { ...s.sim, running: on } }));
    audit("manager", on ? "rush_sim_start" : "rush_sim_pause", `Rush-hour simulation ${on ? "started" : "paused"}`);
  }

  setSimAiMode(ai: boolean) {
    const s = getState();
    if (s.sim.aiMode === ai) return;
    const world = ai ? this.simAI : this.simManual;
    if (s.source !== "sim" || !world) {
      setState({ sim: { ...s.sim, aiMode: ai } });
      return;
    }
    // Show the other world as it is right now. Its tables are put on screen
    // directly: run through the state machine they would replay as a burst of
    // fake arrivals, departures and walk-aways, and the session totals would
    // pick up the other world's door-queue losses in one jump.
    const clock = s.clock;
    const obs = world.observe();
    const tables = s.tables.map((t) => {
      const w = world.tables.find((x) => x.id === t.id);
      return w ? tableFromWorld(t, w, obs[t.id], clock, this.simOffset, s.settings.slaSeconds * 1000, s.settings.avgCheckIdr) : t;
    });
    this.lastQueueLost = world.stats.queueLostIdr;
    this.lastQueueCount = world.stats.queueWalkaways;
    setState({
      tables,
      kitchenBacklog: tables.filter((t) => t.status === "WAITING" || t.status === "URGENT").length,
      sim: { ...s.sim, aiMode: ai, queueDepth: world.queue.length, stages: world.stages(), scene: world.scene() },
    });
  }

  resetSim() {
    this.seed++;
    this.setSource("sim");
  }

  applySettingsChange() {
    const s = getState();
    if (s.source === "sim") this.setSource("sim");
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

    // Scenario sliders moved (here or in another tab): both worlds change together.
    if (s.source === "sim" && this.simAI && this.simManual && s.settings.rush !== this.appliedRush) {
      this.appliedRush = s.settings.rush;
      this.simAI.setAssumptions(s.settings.rush);
      this.simManual.setAssumptions(s.settings.rush);
      const shown = s.sim.aiMode ? this.simAI : this.simManual;
      setState({ sim: { ...s.sim, ai: { ...this.simAI.stats }, manual: { ...this.simManual.stats }, stages: shown.stages(), scene: shown.scene() } });
      return;
    }

    // When in sim mode and paused (showcase state), only commit UI clock at 1 Hz
    // and preserve referential equality on `tables` when no status changed — eliminating 10 Hz re-render thrashing!
    if (s.source === "sim" && !s.sim.running) {
      this.idleClockAccum += dtReal;
      const nextClock = s.clock + this.idleClockAccum;
      const elapsedSinceCommit = nowReal - this.lastUiCommit;
      const cfg = this.cfg();
      let escalated = false;
      for (const t of s.tables) {
        if (t.status === "WAITING" && t.waitStart !== null && nextClock - t.waitStart > cfg.slaMs) {
          escalated = true;
          break;
        }
      }
      if (!escalated && elapsedSinceCommit < 1000) {
        return;
      }
      this.lastUiCommit = nowReal;
      this.idleClockAccum = 0;

      if (!escalated) {
        // Once a second: also tells the other tabs this tab still runs the floor
        // (and moves their timers along with it).
        setState({ clock: nextClock });
        return;
      }

      const kpis = { ...s.kpis };
      const newEvents: FloorEvent[] = [];
      const tables = s.tables.map((t) => {
        if (t.status === "WAITING" && t.waitStart !== null && nextClock - t.waitStart > cfg.slaMs) {
          const updated: TableState = { ...t, status: "URGENT", statusSince: nextClock };
          this.recordEvents(updated, [{ kind: "SLA_ESCALATED", waitMs: nextClock - t.waitStart }], nextClock, kpis, newEvents);
          return updated;
        }
        return t;
      });
      const backlog = tables.filter((t) => t.status === "WAITING" || t.status === "URGENT").length;
      setState(
        {
          clock: nextClock,
          tables,
          kpis,
          kitchenBacklog: backlog,
          events: newEvents.length ? [...newEvents.reverse(), ...s.events].slice(0, 120) : s.events,
        },
      );
      return;
    }

    let clock: number;
    let obs: Record<string, TableObservation>;

    if (s.source === "sim" && this.simAI && this.simManual) {
      this.simAI.step(dtReal * speed);
      this.simManual.step(dtReal * speed);
      const world = (s.sim.aiMode ? this.simAI : this.simManual)!;
      clock = world.t + this.simOffset;
      obs = world.observe();
    } else {
      clock = this.realClock();
      obs = this.visionObs;
      if (performance.now() - this.visionObsAt > VISION_STALE_MS) {
        if (s.source === "demo") {
          // A recording that is not playing (paused, tab hidden, reloading):
          // its time stands still, so no wait timer runs on while it is stopped.
          this.epoch = performance.now() - s.clock;
          return;
        }
        // A live camera without pictures: hold the tables, real time moves on.
        this.visionStaleSince ??= clock;
        setState({ clock });
        return;
      }
    }

    let current = s.tables;
    if (this.visionStaleSince !== null) {
      current = this.shiftEvidence(current, clock - this.visionStaleSince);
      this.visionStaleSince = null;
    }

    const cfg = this.cfg();
    const kpis = { ...s.kpis };
    const newEvents: FloorEvent[] = [];
    const tables = current.map((t) => {
      const r = stepTable(t, obs[t.id] ?? null, clock, cfg);
      let nextTable = r.table;
      // Populate live POS check when table enters DINING with no bill yet.
      if (nextTable.status === "DINING" && nextTable.posBillIdr === 0) {
        // Scripted showcase: in the simulator Meja 2 is the low-spend "camper".
        // Camera modes never single out a table by its id.
        const isCamper = s.source === "sim" && nextTable.id === "T2";
        if (isCamper) {
          nextTable = {
            ...nextTable,
            posItems: [{ id: `c-${clock}`, name: "Iced Black Coffee", qty: 1, priceIdr: 28_000 }],
            posBillIdr: 28_000,
          };
        } else {
          const check = synthPosCheck(nextTable.guests, s.settings.avgCheckIdr, `${nextTable.id}-${Math.round(clock)}`);
          // Cameras have no till behind them: the stand-in bill is marked as an estimate.
          nextTable = { ...nextTable, posItems: check.items, posBillIdr: check.total, posEstimated: s.source !== "sim" };
        }
      }
      this.recordEvents(nextTable, r.events, clock, kpis, newEvents);
      return nextTable;
    });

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
    let sim = s.sim;
    if (s.source === "sim" && this.simAI && this.simManual) {
      const shown = s.sim.aiMode ? this.simAI : this.simManual;
      let history = s.sim.history;
      if (this.simAI.t - this.lastSampleT >= FloorEngine.SAMPLE_MS) {
        this.lastSampleT = this.simAI.t;
        history = [...history, sampleOf(this.simAI, this.simManual)].slice(-400);
      }
      sim = {
        ...s.sim,
        ai: { ...this.simAI.stats },
        manual: { ...this.simManual.stats },
        queueDepth: shown.queue.length,
        history,
        stages: shown.stages(), scene: shown.scene(),
      };
    }
    setState({
      clock,
      tables,
      kpis,
      kitchenBacklog: backlog,
      events: newEvents.length ? [...newEvents.reverse(), ...s.events].slice(0, 120) : s.events,
      sim,
    });
  }

  private recordEvents(
    t: TableState,
    evs: SMEvent[],
    clock: number,
    kpis: ReturnType<typeof emptyKpis>,
    out: FloorEvent[],
  ) {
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
        ev.revenueIdr = t.posBillIdr > 0 ? t.posBillIdr : (e.guests || 1) * avg;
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
    if (cmd.kind === "complete_task") {
      useFloorStore.getState().completeStaffTask(cmd.taskId);
      return;
    }
    this.tableEvent(cmd.tableId, cmd.event, cmd.actor);
  }

  tableEvent(tableId: string, event: ManualEvent, actor: "staff" | "manager") {
    const s = getState();
    const world = s.source === "sim" ? this.displayedWorld() : null;
    world?.command(tableId, event);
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
      let nextTable = r.table;
      // Simulator: the party on screen is the one the world actually seated.
      const seatedParty = event === "seat" ? world?.tables.find((w) => w.id === t.id) : undefined;
      if (seatedParty && seatedParty.phase === "seated" && nextTable.status === "WAITING") {
        nextTable = { ...nextTable, guests: seatedParty.guests };
        for (const e of r.events) if (e.kind === "SEATED") e.guests = seatedParty.guests;
      }
      if (event === "serve" && nextTable.posBillIdr === 0) {
        const check = synthPosCheck(nextTable.guests, s.settings.avgCheckIdr, `${nextTable.id}-m`);
        nextTable = { ...nextTable, posItems: check.items, posBillIdr: check.total, posEstimated: s.source !== "sim" };
      }
      this.recordEvents(nextTable, r.events, s.clock, kpis, newEvents);
      return nextTable;
    });
    setState({
      tables,
      kpis,
      events: [...newEvents.reverse(), ...s.events].slice(0, 120),
      // Seating takes a party from the door: show it even while the rush is paused.
      ...(world ? { sim: { ...s.sim, queueDepth: world.queue.length, stages: world.stages(), scene: world.scene() } } : {}),
    });
    if (event === "clean" || event === "serve") {
      useFloorStore.getState().pushDispatchAnimation(tableId, `${event === "clean" ? "Reset" : "Serve"} ${name}`, event === "clean" ? "clean" : "serve");
    }
    const verbs: Record<ManualEvent, string> = {
      seat: "Seated guests",
      serve: "Served food",
      leave: "Guests left",
      clean: "Cleaned table",
    };
    audit(actor, `table_${event}`, `${verbs[event]} · ${name}`);
  }

  // -------------------------------------------------------------------------
  // Agent actions (after HITL approval, or autonomous low-stakes ones)
  // -------------------------------------------------------------------------
  applyAgentAction(
    action: AgentAction,
    meta: { approvedBy: "manager" | "agent"; costIdr: number; protectedIdr: number; title: string },
  ) {
    const s = getState();
    const store = useFloorStore.getState();

    if (action.tool === "draft_soft_upsell_offer") {
      store.approveSoftUpsell(action.input.table_id, {
        offer: action.input.offer_name,
        priceIdr: action.input.offer_price_idr,
        costIdr: action.input.estimated_cost_idr,
        actor: meta.approvedBy,
      });
      return;
    }

    if (action.tool === "draft_policy_courtesy_reminder") {
      store.sendCourtesyReminder(action.input.table_id, {
        message: action.input.message,
        actor: meta.approvedBy,
      });
      return;
    }

    if (action.tool === "trigger_kitchen_prep_priority") {
      const { table_id, priority_level } = action.input;
      setState({ tables: s.tables.map((t) => (t.id === table_id ? { ...t, kitchenPriority: priority_level } : t)) });
      this.simAI?.setPriority(table_id, priority_level);
      this.simManual?.setPriority(table_id, priority_level);
      addLedger({ kind: "kitchen_priority", label: meta.title, costIdr: 0, protectedIdr: meta.protectedIdr });
    } else if (action.tool === "draft_recovery_voucher") {
      const { table_id, discount_pct, max_value_idr } = action.input;
      const target = s.tables.find((t) => t.id === table_id);
      setState({
        tables: s.tables.map((t) =>
          t.id === table_id ? { ...t, voucher: { pct: discount_pct, maxIdr: max_value_idr } } : t,
        ),
        staffTasks: target
          ? [
              {
                id: `task-v-${Date.now()}`,
                tableId: target.id,
                tableName: target.name,
                zone: target.zone,
                kind: "RECOVERY" as const,
                title: `Deliver ${discount_pct}% recovery voucher · ${target.name}`,
                detail: `Capped at ${formatIdr(max_value_idr)} — manager HITL approved`,
                createdAt: Date.now(),
                completed: false,
              },
              ...s.staffTasks,
            ].slice(0, 20)
          : s.staffTasks,
      });
      store.pushDispatchAnimation(table_id, `Recovery Voucher → ${target?.name ?? table_id}`, "serve");
      this.displayedWorld()?.setVoucher(table_id);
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
      const targetDirty = s.tables.find((t) => t.zone === target_zone && t.status === "DIRTY") ?? s.tables.find((t) => t.zone === target_zone);
      if (targetDirty) {
        store.pushDispatchAnimation(targetDirty.id, `Runner dispatched → Zone ${target_zone}`, "clean");
      }
      this.displayedWorld()?.addRunner(target_zone);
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
    const qDepth = s.sim.queueDepth;
    return {
      capturedAt: new Date().toISOString(),
      source: s.source,
      settings: {
        slaSeconds: s.settings.slaSeconds,
        avgCheckIdr: s.settings.avgCheckIdr,
        tableCount: s.tables.length,
        minSpendIdr: s.settings.minSpendIdr,
        maxDwellMins: s.settings.maxDwellMins,
      },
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
        posBillIdr: t.posBillIdr,
        posEstimated: Boolean(t.posEstimated),
        posItems: t.posItems,
        dwellMins: tableDwellMinutes(t, now, s.settings),
        isLowYield: isTableLowYield(t, now, s.settings, qDepth),
        opportunityCostIdr: tableOpportunityCostIdr(t, now, s.settings, qDepth),
        vipExempt: t.vipExempt,
        softUpsellSent: t.softUpsell !== null,
        courtesyReminderSent: t.courtesyReminderSent,
        tablewareLabels: t.lastObs?.tablewareLabels ?? [],
      })),
      queueDepth: qDepth,
      kitchenBacklog: s.kitchenBacklog,
      staff: s.staff,
      kpis: s.kpis,
      committedPayrollIdr: s.ledger.filter((l) => l.kind === "reassignment").reduce((a, l) => a + l.costIdr, 0),
    };
  }
}

export const floorEngine = new FloorEngine();

export { floorLayout };

/** The simulation phase a dashboard table is in, and for how long (ms). */
function worldPhaseOf(t: TableState, clock: number): { id: string; phase: SimPhase; guests: number; sinceMs: number } {
  const since = (from: number | null) => Math.max(0, clock - (from ?? t.statusSince));
  switch (t.status) {
    case "WAITING":
    case "URGENT":
      return { id: t.id, phase: "seated", guests: t.guests, sinceMs: since(t.waitStart) };
    case "DINING":
      return { id: t.id, phase: "eating", guests: t.guests, sinceMs: since(t.diningStart) };
    case "DIRTY":
      return { id: t.id, phase: "dirty", guests: t.guests, sinceMs: since(t.dirtySince) };
    default:
      return { id: t.id, phase: "empty", guests: 0, sinceMs: 0 };
  }
}

/**
 * A dashboard table showing a simulation table as it is now, with evidence
 * the state machine accepts as settled (no transition on the next tick).
 * A table already showing the same phase and party is kept as it is.
 */
function tableFromWorld(
  t: TableState,
  w: SimTable,
  obs: TableObservation | undefined,
  clock: number,
  offset: number,
  slaMs: number,
  avgCheckIdr: number,
): TableState {
  const same =
    (w.phase === "empty" && t.status === "AVAILABLE") ||
    (w.phase === "seated" && (t.status === "WAITING" || t.status === "URGENT") && t.guests === w.guests) ||
    (w.phase === "eating" && t.status === "DINING" && t.guests === w.guests) ||
    (w.phase === "dirty" && t.status === "DIRTY");
  if (same) return t;

  const blank = createTable(t.id, t.name, t.zone, t.roi, clock, t.seats);
  const base: TableState = { ...blank, lastObs: obs ?? null, kitchenPriority: w.priority };
  if (w.phase === "empty") return base;
  if (w.phase === "seated") {
    const waitStart = Math.min(clock, w.seatedAt + offset);
    const urgent = clock - waitStart > slaMs;
    return {
      ...base,
      status: urgent ? "URGENT" : "WAITING",
      statusSince: urgent ? waitStart + slaMs : waitStart,
      waitStart,
      guests: w.guests,
      personSince: waitStart,
      personLastSeen: clock,
    };
  }
  if (w.phase === "eating") {
    const check = synthPosCheck(w.guests, avgCheckIdr, `${t.id}-${Math.round(clock)}`);
    return {
      ...base,
      status: "DINING",
      diningStart: clock,
      guests: w.guests,
      personSince: clock,
      personLastSeen: clock,
      tablewareSince: clock,
      tablewareLastSeen: clock,
      posItems: check.items,
      posBillIdr: check.total,
    };
  }
  const dirtySince = Math.min(clock, w.dirtyAt + offset);
  return {
    ...base,
    status: "DIRTY",
    statusSince: dirtySince,
    dirtySince,
    guests: w.guests,
    tablewareSince: dirtySince,
    tablewareLastSeen: clock,
  };
}

/** One chart point: both worlds' cumulative losses and door queues. */
function sampleOf(ai: SimWorld, manual: SimWorld): SimSample {
  return {
    t: Math.round(ai.t / 1000),
    aiLost: ai.stats.lostRevenueIdr,
    manualLost: manual.stats.lostRevenueIdr,
    aiQueue: ai.queue.length,
    manualQueue: manual.queue.length,
  };
}
