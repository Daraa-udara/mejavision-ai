// Shared Zustand store for MejaVision AI (3D Spatial Tour, Command Center,
// Cashflow Supervisor, Agentic HITL Copilot, Analytics, and Staff View).
// Cross-tab sync via BroadcastChannel + localStorage persistence stays 100% in-browser.

import { create } from "zustand";
import { floorLayout, emptyStats, RUSH_PRESETS } from "@/lib/simulation";
import { DEFAULT_SIM_SPEED, LIMITS, MINUTE, isSimSpeed } from "@/lib/timing";
import { createTable } from "@/lib/stateMachine";
import { tableOpportunityCostIdr, isTableLowYield } from "@/lib/status";
import { formatIdr } from "@/lib/economics";
import type {
  AuditEntry,
  DispatchAnimation,
  FloorEvent,
  Kpis,
  LedgerEntry,
  PosItem,
  Settings,
  SimSample,
  SimStage,
  SimScene,
  SimStats,
  SourceMode,
  StaffDispatchTask,
  SlaAlert,
  StaffMember,
  TableTurnEvent,
  TableState,
  VisionStats,
} from "@/lib/types";

export interface AppState {
  rev: number;
  wall: number;
  source: SourceMode;
  clock: number;
  tables: TableState[];
  settings: Settings;
  staff: StaffMember[];
  events: FloorEvent[];
  ledger: LedgerEntry[];
  audit: AuditEntry[];
  kpis: Kpis;
  sim: {
    running: boolean;
    aiMode: boolean;
    ai: SimStats;
    manual: SimStats;
    queueDepth: number;
    /** A/B over time, one point every few simulated seconds. */
    history: SimSample[];
    /** Service stage of each table in the world on screen. */
    stages: Record<string, SimStage>;
    /** Waiters, cooks and door queue of the world on screen (floor plan). */
    scene?: SimScene;
  };
  vision: VisionStats;
  kitchenBacklog: number;
  engineTab: string | null;
  /** Live dispatched runner tasks pushed from HITL approvals (synced to /staff) */
  staffTasks: StaffDispatchTask[];
  /** Active 3D runner animations along glowing terracotta paths */
  activeDispatches: DispatchAnimation[];
  /** Tracks Station 5 live HITL soft-upsell approval */
  station5Approved: boolean;
  /** Completed table turns measured by the camera (newest first). */
  turns: TableTurnEvent[];
  /** Camera tables past their red SLA, for a person to act on (newest first). */
  alerts: SlaAlert[];
}

export interface FloorStoreActions {
  approveSoftUpsell: (
    tableId: string,
    opts?: { offer?: string; priceIdr?: number; costIdr?: number; actor?: "manager" | "agent" },
  ) => void;
  sendCourtesyReminder: (
    tableId: string,
    opts?: { message?: string; actor?: "manager" | "agent" },
  ) => void;
  markVipExempt: (tableId: string, exempt: boolean, actor?: "manager" | "staff") => void;
  completeStaffTask: (taskId: string) => void;
  pushDispatchAnimation: (
    tableId: string,
    label: string,
    kind: DispatchAnimation["kind"],
  ) => void;
  addPosOrder: (tableId: string, item: Omit<PosItem, "id">) => void;
  updatePolicy: (patch: Partial<Pick<Settings, "minSpendIdr" | "maxDwellMins" | "cashflowTimeScale">>) => void;
  resetShowcaseFloor: () => void;
  /** The camera view attaches a small picture of the table to an alert. */
  attachAlertThumb: (alertId: string, thumb: string) => void;
}

export type FloorStore = AppState & FloorStoreActions;

export const DEFAULT_SETTINGS: Settings = {
  // Restaurant time (lib/timing.ts): first food or drink within 12 minutes.
  slaSeconds: LIMITS.slaMinutes * 60,
  avgCheckIdr: 85_000,
  tableCount: 8,
  demoSpeed: DEFAULT_SIM_SPEED,
  dwellSeconds: 3,
  graceSeconds: 10,
  minSpendIdr: 50_000,
  maxDwellMins: LIMITS.maxDwellMinutes,
  cashflowTimeScale: 60,
  rush: { ...RUSH_PRESETS.lunch },
};

export const INITIAL_STAFF: StaffMember[] = [
  { id: "S1", name: "Budi", role: "runner", zone: "A", onShift: true, hourlyIdr: 28_000, shiftEndsInMins: 120, extensionMins: 0 },
  { id: "S2", name: "Sari", role: "waiter", zone: "B", onShift: true, hourlyIdr: 30_000, shiftEndsInMins: 180, extensionMins: 0 },
  { id: "S3", name: "Andi", role: "busser", zone: "B", onShift: true, hourlyIdr: 25_000, shiftEndsInMins: 45, extensionMins: 0 },
  { id: "S4", name: "Dewi", role: "expeditor", zone: "KITCHEN", onShift: true, hourlyIdr: 32_000, shiftEndsInMins: 240, extensionMins: 0 },
  { id: "S5", name: "Rizky", role: "runner", zone: "FLOAT", onShift: false, hourlyIdr: 28_000, shiftEndsInMins: 0, extensionMins: 0 },
];

export const emptyKpis = (): Kpis => ({
  revenueIdr: 0,
  lostRevenueIdr: 0,
  slaMet: 0,
  slaTotal: 0,
  walkaways: 0,
  turns: 0,
  waitMsTotal: 0,
  dirtyIdleMsTotal: 0,
  dirtyCleanCount: 0,
});

export function layoutTables(n: number, clock: number): TableState[] {
  return floorLayout(n).map((l, i) =>
    createTable(`T${i + 1}`, `Meja ${i + 1}`, l.zone, l.roi, clock, l.seats),
  );
}

/** Seeded live simulated floor state for immediate 3D storytelling + Cashflow Supervisor telemetry. */
export function buildShowcaseTables(n: number, clock: number): TableState[] {
  const base = layoutTables(n, clock);
  return base.map((t, idx) => {
    if (idx === 0) {
      // Meja 1: URGENT SLA alert (3 guests waiting past the 12-min SLA)
      return {
        ...t,
        status: "URGENT",
        // Seated 14 min ago, nothing served: past the 12-min SLA for 2 min.
        statusSince: clock - 2 * MINUTE,
        waitStart: clock - 14 * MINUTE,
        personSince: clock - 14.5 * MINUTE,
        personLastSeen: clock,
        guests: 3,
        lastObs: {
          personPresent: true,
          personCount: 3,
          tablewarePresent: false,
          tablewareLabels: [],
          plateScore: 0.08,
        },
      };
    }
    if (idx === 1) {
      // Meja 2: Table Camper — LOW_YIELD / OVERTIME (142 min dwell vs 120 min policy, Rp 28,000 vs Rp 50,000 min)
      const items: PosItem[] = [{ id: "p-m2-1", name: "Iced Black Coffee", qty: 1, priceIdr: 28_000 }];
      return {
        ...t,
        status: "DINING",
        // Served 2 h 22 min ago, still on one iced coffee.
        statusSince: clock - 142 * MINUTE,
        diningStart: clock - 142 * MINUTE,
        personSince: clock - 150 * MINUTE,
        personLastSeen: clock,
        tablewareSince: clock - 142 * MINUTE,
        tablewareLastSeen: clock,
        guests: 2,
        posItems: items,
        posBillIdr: 28_000,
        baseDwellMins: 0,
        lastObs: {
          personPresent: true,
          personCount: 2,
          tablewarePresent: true,
          tablewareLabels: ["cup"],
          plateScore: 0.19,
        },
      };
    }
    if (idx === 2) {
      // Meja 3: Healthy active dining table
      const items: PosItem[] = [
        { id: "p-m3-1", name: "Wagyu Donburi", qty: 2, priceIdr: 196_000 },
        { id: "p-m3-2", name: "Truffle Fries", qty: 1, priceIdr: 58_000 },
        { id: "p-m3-3", name: "Matcha Latte", qty: 2, priceIdr: 86_000 },
      ];
      return {
        ...t,
        status: "DINING",
        statusSince: clock - 38 * MINUTE,
        diningStart: clock - 38 * MINUTE,
        personSince: clock - 47 * MINUTE,
        personLastSeen: clock,
        tablewareSince: clock - 38 * MINUTE,
        tablewareLastSeen: clock,
        guests: 4,
        posItems: items,
        posBillIdr: 340_000,
        baseDwellMins: 0,
        lastObs: {
          personPresent: true,
          personCount: 4,
          tablewarePresent: true,
          tablewareLabels: ["bowl", "cup", "spoon"],
          plateScore: 0.84,
        },
      };
    }
    if (idx === 4) {
      // Meja 5: DIRTY for 7 min, past the 5-min reset target
      return {
        ...t,
        status: "DIRTY",
        statusSince: clock - 7 * MINUTE,
        dirtySince: clock - 7 * MINUTE,
        tablewareSince: clock - 60 * MINUTE,
        tablewareLastSeen: clock,
        guests: 0,
        lastObs: {
          personPresent: false,
          personCount: 0,
          tablewarePresent: true,
          tablewareLabels: ["bowl", "cup"],
          plateScore: 0.76,
        },
      };
    }
    if (idx === 5) {
      // Meja 6: WAITING inside SLA
      return {
        ...t,
        status: "WAITING",
        // Seated 9 min ago: 3 min left on the 12-min SLA.
        statusSince: clock - 9 * MINUTE,
        waitStart: clock - 9 * MINUTE,
        personSince: clock - 9.5 * MINUTE,
        personLastSeen: clock,
        guests: 2,
        lastObs: {
          personPresent: true,
          personCount: 2,
          tablewarePresent: false,
          tablewareLabels: [],
          plateScore: 0.11,
        },
      };
    }
    if (idx === 6) {
      // Meja 7: Healthy active dining
      const items: PosItem[] = [
        { id: "p-m7-1", name: "Signature Ramen", qty: 3, priceIdr: 225_000 },
        { id: "p-m7-2", name: "Cold Ocha", qty: 3, priceIdr: 36_000 },
      ];
      return {
        ...t,
        status: "DINING",
        statusSince: clock - 26 * MINUTE,
        diningStart: clock - 26 * MINUTE,
        personSince: clock - 35 * MINUTE,
        personLastSeen: clock,
        tablewareSince: clock - 26 * MINUTE,
        tablewareLastSeen: clock,
        guests: 3,
        posItems: items,
        posBillIdr: 261_000,
        baseDwellMins: 0,
        lastObs: {
          personPresent: true,
          personCount: 3,
          tablewarePresent: true,
          tablewareLabels: ["bowl", "cup"],
          plateScore: 0.79,
        },
      };
    }
    return t;
  });
}

// ---------------------------------------------------------------------------
// Immutable, hash-chained audit trail (FNV-1a; tamper-evident, not crypto-grade)
// ---------------------------------------------------------------------------
function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function buildAuditEntry(
  prev: AuditEntry | undefined,
  actor: AuditEntry["actor"],
  action: string,
  detail: string,
  wall = Date.now(),
): AuditEntry {
  const seq = (prev?.seq ?? 0) + 1;
  const prevHash = prev?.hash ?? "00000000";
  const hash = fnv1a(`${prevHash}|${seq}|${wall}|${actor}|${action}|${detail}`);
  return Object.freeze({ seq, wall, actor, action, detail, prevHash, hash });
}

export function verifyAuditChain(entries: AuditEntry[]): boolean {
  let prev = "00000000";
  for (const e of entries) {
    if (e.prevHash !== prev) return false;
    if (fnv1a(`${e.prevHash}|${e.seq}|${e.wall}|${e.actor}|${e.action}|${e.detail}`) !== e.hash) return false;
    prev = e.hash;
  }
  return true;
}

function createInitialAudit(): AuditEntry[] {
  const e1 = buildAuditEntry(
    undefined,
    "system",
    "floor_bootstrapped",
    "Edge CV telemetry online · 8 table zones mapped (Privacy-by-Design local mode)",
    1733720000000,
  );
  const e2 = buildAuditEntry(
    e1,
    "agent",
    "cashflow_flag",
    "Meja 2 flagged LOW_YIELD/OVERTIME · 142m dwell vs Rp28.000 POS bill (< Rp50.000/2h policy)",
    1733720015000,
  );
  return [e1, e2];
}

function initialStateData(): AppState {
  const tables = buildShowcaseTables(DEFAULT_SETTINGS.tableCount, 0);
  return {
    rev: 0,
    wall: 0,
    source: "sim",
    clock: 0,
    tables,
    settings: DEFAULT_SETTINGS,
    staff: INITIAL_STAFF,
    events: [],
    ledger: [],
    audit: createInitialAudit(),
    kpis: {
      revenueIdr: 3_094_000,
      lostRevenueIdr: 255_000,
      slaMet: 12,
      slaTotal: 14,
      walkaways: 1,
      turns: 14,
      waitMsTotal: 14 * 8.5 * MINUTE,
      dirtyIdleMsTotal: 11 * 4 * MINUTE,
      dirtyCleanCount: 11,
    },
    sim: {
      running: false,
      aiMode: true,
      ai: emptyStats(),
      manual: emptyStats(),
      queueDepth: 4,
      history: [],
      stages: {},
    },
    vision: {
      modelStatus: "idle",
      backend: "-",
      inferenceMs: 0,
      loopFps: 0,
      lastZoomTable: null,
      lastZoomFactor: 0,
      error: null,
    },
    kitchenBacklog: 2,
    engineTab: null,
    staffTasks: [],
    activeDispatches: [],
    station5Approved: false,
    turns: [],
    alerts: [],
  };
}

// ---------------------------------------------------------------------------
// Cross-tab sync + persistence (shared with lib/store.ts)
// ---------------------------------------------------------------------------
export const TAB_ID =
  typeof window !== "undefined" ? Math.random().toString(36).slice(2, 10) : "server";

export type SyncCommand =
  | { kind: "table"; tableId: string; event: "seat" | "serve" | "leave" | "clean"; actor: "staff" | "manager" }
  | { kind: "settings"; patch: Partial<Settings> }
  | { kind: "complete_task"; taskId: string };

type SyncMessage =
  | { type: "snapshot"; from: string; claim: number; state: AppState }
  /** A tab just opened: the tab running the engine answers with a snapshot at once. */
  | { type: "hello"; from: string }
  | { type: "command"; from: string; cmd: SyncCommand };

let channel: BroadcastChannel | null = null;
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let commandHandler: ((cmd: SyncCommand) => void) | null = null;
let isEngineTab = () => false;
let onYield: (() => void) | null = null;
let engineClaim = 0;
let lastRemoteSnapshot = 0;

const STORAGE_KEY = "mejavision-state-v2";

export function claimEngine() {
  engineClaim = Date.now();
}

export function lastRemoteSnapshotAt() {
  return lastRemoteSnapshot;
}

export function registerEngine(
  handler: (cmd: SyncCommand) => void,
  active: () => boolean,
  yieldEngine: () => void,
) {
  commandHandler = handler;
  isEngineTab = active;
  onYield = yieldEngine;
}

function extractSerializable(s: FloorStore): AppState {
  return {
    rev: s.rev,
    wall: s.wall,
    source: s.source,
    clock: s.clock,
    tables: s.tables,
    settings: s.settings,
    staff: s.staff,
    events: s.events,
    ledger: s.ledger,
    audit: s.audit,
    kpis: s.kpis,
    sim: s.sim,
    vision: s.vision,
    kitchenBacklog: s.kitchenBacklog,
    engineTab: s.engineTab,
    staffTasks: s.staffTasks,
    activeDispatches: s.activeDispatches,
    station5Approved: s.station5Approved,
    turns: s.turns,
    alerts: s.alerts,
  };
}

export function scheduleBroadcast() {
  if (typeof window === "undefined") return;
  if (!broadcastTimer) {
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      if (channel && isEngineTab()) {
        const snap = extractSerializable(useFloorStore.getState());
        const msg: SyncMessage = { type: "snapshot", from: TAB_ID, claim: engineClaim, state: snap };
        try {
          channel.postMessage(msg);
        } catch {
          /* non-fatal */
        }
      }
    }, 250);
  }
  if (!persistTimer && (isEngineTab() || Date.now() - lastRemoteSnapshot > 3000)) {
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        const snap = extractSerializable(useFloorStore.getState());
        const { vision: _v, ...rest } = snap;
        void _v;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
      } catch {
        /* quota or private mode */
      }
    }, 1500);
  }
}

export function sendCommand(cmd: SyncCommand) {
  if (cmd.kind === "complete_task") {
    useFloorStore.getState().completeStaffTask(cmd.taskId);
    channel?.postMessage({ type: "command", from: TAB_ID, cmd } satisfies SyncMessage);
    return;
  }
  if (isEngineTab() && commandHandler) {
    commandHandler(cmd);
    return;
  }
  channel?.postMessage({ type: "command", from: TAB_ID, cmd } satisfies SyncMessage);
  commandHandler?.(cmd);
}

let syncStarted = false;
/**
 * Settings saved by an older version. Those ran on a compressed clock (a
 * 15-second SLA, 1x/3x/10x speeds, a separate dwell time-scale): their time
 * limits are replaced by the restaurant-time defaults; everything else is kept.
 */
function isLegacyTimeline(saved: Partial<Settings>): boolean {
  return !saved.slaSeconds || saved.slaSeconds < 60 || !isSimSpeed(saved.demoSpeed);
}

function migrateSettings(saved: Partial<Settings>): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, ...saved };
  if (!saved.slaSeconds || saved.slaSeconds < 60) out.slaSeconds = DEFAULT_SETTINGS.slaSeconds;
  if (!isSimSpeed(saved.demoSpeed)) out.demoSpeed = DEFAULT_SIM_SPEED;
  const rush = saved.rush as Partial<Settings["rush"]> | undefined;
  out.rush = rush && typeof rush.cookMinutes === "number" ? { ...DEFAULT_SETTINGS.rush, ...rush } : { ...DEFAULT_SETTINGS.rush };
  return out;
}

export function startSync() {
  if (syncStarted || typeof window === "undefined") return;
  syncStarted = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<AppState>;
      if (saved?.settings && isLegacyTimeline(saved.settings)) {
        // Saved by the old compressed-clock version (15 s SLA): its floor,
        // timers and A/B history are on another time scale. Keep the
        // manager's settings (upgraded) and start the floor fresh.
        const settings = migrateSettings(saved.settings);
        useFloorStore.setState((cur) => ({
          ...initialStateData(),
          settings,
          tables: buildShowcaseTables(settings.tableCount, 0),
          audit: Array.isArray(saved.audit) && saved.audit.length ? saved.audit : cur.audit,
          rev: cur.rev + 1,
        }));
      } else if (saved && Array.isArray(saved.tables) && saved.settings) {
        const cur = useFloorStore.getState();
        useFloorStore.setState({
          ...saved,
          // Older saves may hold a removed input mode (e.g. "upload"): fall back to the simulator.
          source: saved.source === "demo" || saved.source === "webcam" || saved.source === "sim" ? saved.source : "sim",
          settings: migrateSettings(saved.settings),
          // Saves from older versions lack newer simulator fields.
          sim: {
            ...cur.sim,
            ...(saved.sim ?? {}),
            ai: { ...emptyStats(), ...(saved.sim?.ai ?? {}) },
            manual: { ...emptyStats(), ...(saved.sim?.manual ?? {}) },
            history: Array.isArray(saved.sim?.history) ? saved.sim.history : [],
            stages: saved.sim?.stages ?? {},
            scene: saved.sim?.scene,
          },
          vision: cur.vision,
          staffTasks: Array.isArray(saved.staffTasks) ? saved.staffTasks : cur.staffTasks,
          // Saves from before live turn telemetry and SLA alerts.
          turns: Array.isArray(saved.turns) ? saved.turns : [],
          alerts: Array.isArray(saved.alerts) ? saved.alerts : [],
          activeDispatches: [],
          rev: cur.rev + 1,
        });
      }
    }
  } catch {
    /* corrupt storage: use fresh initial state */
  }
  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel("mejavision-sync-v2");
    channel.onmessage = (ev: MessageEvent<SyncMessage>) => {
      const msg = ev.data;
      if (!msg || msg.from === TAB_ID) return;
      if (msg.type === "hello") {
        // Without this answer a paused floor (which sends nothing while idle)
        // looked like "no engine anywhere": the new tab started its own and
        // the dashboard stopped, silently dropping its manager's clicks.
        if (isEngineTab()) scheduleBroadcast();
        return;
      }
      if (msg.type === "snapshot") {
        lastRemoteSnapshot = Date.now();
        if (isEngineTab() && msg.claim > engineClaim) onYield?.();
        if (!isEngineTab()) {
          useFloorStore.setState((cur) => ({ ...msg.state, rev: cur.rev + 1 }));
        }
      } else if (msg.type === "command" && isEngineTab()) {
        if (msg.cmd.kind === "complete_task") {
          useFloorStore.getState().completeStaffTask(msg.cmd.taskId);
        } else {
          commandHandler?.(msg.cmd);
        }
      }
    };
    try {
      channel.postMessage({ type: "hello", from: TAB_ID } satisfies SyncMessage);
    } catch {
      /* non-fatal */
    }
  }
}

// ---------------------------------------------------------------------------
// Shared Zustand Store
// ---------------------------------------------------------------------------
export const useFloorStore = create<FloorStore>((set, get) => ({
  ...initialStateData(),

  approveSoftUpsell: (tableId, opts) => {
    const s = get();
    const target = s.tables.find((t) => t.id === tableId);
    if (!target) return;

    const offer = opts?.offer ?? "Artisan Dessert & Signature Coffee Pairing";
    const priceIdr = opts?.priceIdr ?? 65_000;
    const costIdr = opts?.costIdr ?? 16_000;
    const actor = opts?.actor ?? "manager";
    const oppCost = Math.max(
      priceIdr,
      tableOpportunityCostIdr(target, s.clock, s.settings, s.sim.queueDepth),
    );
    const now = Date.now();

    const newItem: PosItem = {
      id: `upsell-${now}`,
      name: offer,
      qty: 1,
      priceIdr,
    };

    const nextTables = s.tables.map((t) =>
      t.id === tableId
        ? {
            ...t,
            posItems: [...t.posItems, newItem],
            posBillIdr: t.posBillIdr + priceIdr,
            softUpsell: { offer, priceIdr, costIdr, sentAt: now },
          }
        : t,
    );

    const task: StaffDispatchTask = {
      id: `task-${now}`,
      tableId: target.id,
      tableName: target.name,
      zone: target.zone,
      kind: "UPSELL",
      title: `Deliver soft upsell to ${target.name}`,
      detail: `${offer} (${formatIdr(priceIdr)}) — manager HITL approved`,
      createdAt: now,
      completed: false,
    };

    const dispatch: DispatchAnimation = {
      id: `disp-${now}`,
      tableId: target.id,
      label: `Soft Upsell → ${target.name}`,
      kind: "upsell",
      startedAt: now,
    };

    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      actor,
      "hitl_soft_upsell_approved",
      `Approved ${offer} (${formatIdr(priceIdr)}) for ${target.name} · bill ${formatIdr(target.posBillIdr)} → ${formatIdr(target.posBillIdr + priceIdr)} · runner dispatched`,
    );

    set({
      rev: s.rev + 1,
      wall: now,
      tables: nextTables,
      kpis: { ...s.kpis, revenueIdr: s.kpis.revenueIdr + priceIdr },
      ledger: [
        ...s.ledger,
        {
          id: `L${s.ledger.length + 1}`,
          wall: now,
          kind: "soft_upsell",
          label: `Soft upsell (${target.name}): ${offer}`,
          costIdr,
          protectedIdr: oppCost,
        },
      ],
      audit: [...s.audit, entry],
      staffTasks: [task, ...s.staffTasks].slice(0, 20),
      activeDispatches: [...s.activeDispatches.slice(-4), dispatch],
      station5Approved: tableId === "T2" ? true : s.station5Approved,
    });
    scheduleBroadcast();
  },

  sendCourtesyReminder: (tableId, opts) => {
    const s = get();
    const target = s.tables.find((t) => t.id === tableId);
    if (!target) return;

    const message =
      opts?.message ??
      `Polite peak-hour reminder: min spend ${formatIdr(s.settings.minSpendIdr)} / ${Math.round(s.settings.maxDwellMins / 60)}h while ${s.sim.queueDepth} parties wait.`;
    const actor = opts?.actor ?? "manager";
    const oppCost = Math.max(
      s.settings.avgCheckIdr * 2,
      tableOpportunityCostIdr(target, s.clock, s.settings, s.sim.queueDepth),
    );
    const now = Date.now();

    const task: StaffDispatchTask = {
      id: `task-${now}`,
      tableId: target.id,
      tableName: target.name,
      zone: target.zone,
      kind: "POLICY_REMINDER",
      title: `Courtesy policy check-in · ${target.name}`,
      detail: message,
      createdAt: now,
      completed: false,
    };

    const dispatch: DispatchAnimation = {
      id: `disp-${now}`,
      tableId: target.id,
      label: `Policy Courtesy → ${target.name}`,
      kind: "policy",
      startedAt: now,
    };

    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      actor,
      "hitl_courtesy_reminder",
      `Dispatched polite peak-hour reminder to ${target.name} · protects ${formatIdr(oppCost)}`,
    );

    set({
      rev: s.rev + 1,
      wall: now,
      tables: s.tables.map((t) => (t.id === tableId ? { ...t, courtesyReminderSent: true } : t)),
      ledger: [
        ...s.ledger,
        {
          id: `L${s.ledger.length + 1}`,
          wall: now,
          kind: "courtesy_reminder",
          label: `Courtesy policy reminder (${target.name})`,
          costIdr: 0,
          protectedIdr: oppCost,
        },
      ],
      audit: [...s.audit, entry],
      staffTasks: [task, ...s.staffTasks].slice(0, 20),
      activeDispatches: [...s.activeDispatches.slice(-4), dispatch],
    });
    scheduleBroadcast();
  },

  markVipExempt: (tableId, exempt, actor = "manager") => {
    const s = get();
    const target = s.tables.find((t) => t.id === tableId);
    if (!target) return;
    const now = Date.now();
    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      actor,
      exempt ? "vip_exempt_marked" : "vip_exempt_cleared",
      `${target.name} ${exempt ? "marked VIP exempt from overtime minimum-spend policy" : "returned to standard minimum-spend policy"}`,
    );
    set({
      rev: s.rev + 1,
      wall: now,
      tables: s.tables.map((t) => (t.id === tableId ? { ...t, vipExempt: exempt } : t)),
      audit: [...s.audit, entry],
    });
    scheduleBroadcast();
  },

  completeStaffTask: (taskId) => {
    const s = get();
    const target = s.staffTasks.find((tk) => tk.id === taskId);
    if (!target || target.completed) return;
    const now = Date.now();
    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      "staff",
      "staff_task_completed",
      `Completed: ${target.title}`,
    );
    set({
      rev: s.rev + 1,
      wall: now,
      staffTasks: s.staffTasks.map((tk) => (tk.id === taskId ? { ...tk, completed: true } : tk)),
      audit: [...s.audit, entry],
    });
    scheduleBroadcast();
  },

  pushDispatchAnimation: (tableId, label, kind) => {
    const s = get();
    const now = Date.now();
    set({
      activeDispatches: [
        ...s.activeDispatches.slice(-4),
        { id: `disp-${now}-${Math.random().toString(36).slice(2, 6)}`, tableId, label, kind, startedAt: now },
      ],
    });
  },

  addPosOrder: (tableId, item) => {
    const s = get();
    const target = s.tables.find((t) => t.id === tableId);
    if (!target) return;
    const now = Date.now();
    const fullItem: PosItem = { ...item, id: `pos-${now}` };
    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      "staff",
      "pos_order_added",
      `${target.name}: +${item.qty}× ${item.name} (${formatIdr(item.priceIdr)})`,
    );
    set({
      rev: s.rev + 1,
      wall: now,
      tables: s.tables.map((t) =>
        t.id === tableId
          ? { ...t, posItems: [...t.posItems, fullItem], posBillIdr: t.posBillIdr + item.priceIdr }
          : t,
      ),
      kpis: { ...s.kpis, revenueIdr: s.kpis.revenueIdr + item.priceIdr },
      audit: [...s.audit, entry],
    });
    scheduleBroadcast();
  },

  updatePolicy: (patch) => {
    const s = get();
    const next = { ...s.settings, ...patch };
    const now = Date.now();
    const entry = buildAuditEntry(
      s.audit[s.audit.length - 1],
      "manager",
      "cashflow_policy_updated",
      `Min spend ${formatIdr(next.minSpendIdr)} / ${next.maxDwellMins}m · time scale ${next.cashflowTimeScale}×`,
    );
    set({
      rev: s.rev + 1,
      wall: now,
      settings: next,
      audit: [...s.audit, entry],
    });
    scheduleBroadcast();
  },

  attachAlertThumb: (alertId, thumb) => {
    set((s) => ({ alerts: s.alerts.map((a) => (a.id === alertId ? { ...a, thumb } : a)) }));
    scheduleBroadcast();
  },

  resetShowcaseFloor: () => {
    const s = get();
    const fresh = initialStateData();
    set({
      ...fresh,
      vision: s.vision,
      rev: s.rev + 1,
      wall: Date.now(),
    });
    scheduleBroadcast();
  },
}));

/** Derived dynamic metrics helper — zero fabricated static constants. */
export function selectLiveMetrics(s: AppState) {
  const occupied = s.tables.filter((t) => t.status !== "AVAILABLE").length;
  const urgentCount = s.tables.filter((t) => t.status === "URGENT").length;
  const dirtyCount = s.tables.filter((t) => t.status === "DIRTY").length;
  const lowYieldTables = s.tables.filter((t) =>
    isTableLowYield(t, s.clock, s.settings, s.sim.queueDepth),
  );
  const totalOpportunityCostIdr = lowYieldTables.reduce(
    (acc, t) => acc + tableOpportunityCostIdr(t, s.clock, s.settings, s.sim.queueDepth),
    0,
  );
  const slaCompliancePct = s.kpis.slaTotal
    ? Math.round((s.kpis.slaMet / s.kpis.slaTotal) * 100)
    : 100;
  const activePosRevenueIdr = s.tables.reduce((acc, t) => acc + t.posBillIdr, 0);
  const totalProtectedIdr = s.ledger.reduce((acc, l) => acc + l.protectedIdr, 0);
  const totalAgentCostIdr = s.ledger.reduce((acc, l) => acc + l.costIdr, 0);
  const avgDirtyIdleSec = s.kpis.dirtyCleanCount
    ? Math.round(s.kpis.dirtyIdleMsTotal / s.kpis.dirtyCleanCount / 1000)
    : 0;

  return {
    occupied,
    totalTables: s.tables.length,
    urgentCount,
    dirtyCount,
    lowYieldCount: lowYieldTables.length,
    lowYieldTables,
    totalOpportunityCostIdr,
    slaCompliancePct,
    activePosRevenueIdr,
    totalProtectedIdr,
    totalAgentCostIdr,
    avgDirtyIdleSec,
  };
}

// Live Camera scorecard probe: lets a test browser read the floor exactly as the
// UI shows it (dev builds, or a build made with NEXT_PUBLIC_FLOOR_PROBE=1).
// Production builds without the flag never expose it.
if (typeof window !== "undefined" && (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_FLOOR_PROBE === "1")) {
  (window as Window & { __floorStore?: typeof useFloorStore }).__floorStore = useFloorStore;
}
