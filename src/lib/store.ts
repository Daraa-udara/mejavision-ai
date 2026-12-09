// Tiny external store (useSyncExternalStore) shared by every page.
// Cross-tab sync: the tab that runs the floor engine broadcasts snapshots over
// BroadcastChannel; passive tabs (e.g. /staff on a second tab) mirror them and
// send commands back. Nothing leaves the browser.

import { useSyncExternalStore } from "react";
import { floorLayout, emptyStats } from "./simulation";
import { createTable } from "./stateMachine";
import type {
  AuditEntry,
  FloorEvent,
  Kpis,
  LedgerEntry,
  Settings,
  SimStats,
  SourceMode,
  StaffMember,
  TableState,
  VisionStats,
} from "./types";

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
  sim: { running: boolean; aiMode: boolean; ai: SimStats; manual: SimStats; queueDepth: number };
  vision: VisionStats;
  kitchenBacklog: number;
  engineTab: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  slaSeconds: 15,
  avgCheckIdr: 85_000,
  tableCount: 8,
  demoSpeed: 3,
  dwellSeconds: 1.5,
  graceSeconds: 5,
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
  return floorLayout(n).map((l, i) => createTable(`T${i + 1}`, `Meja ${i + 1}`, l.zone, l.roi, clock, l.seats));
}

function initialState(): AppState {
  return {
    rev: 0,
    wall: 0,
    source: "sim",
    clock: 0,
    tables: layoutTables(DEFAULT_SETTINGS.tableCount, 0),
    settings: DEFAULT_SETTINGS,
    staff: INITIAL_STAFF,
    events: [],
    ledger: [],
    audit: [],
    kpis: emptyKpis(),
    sim: { running: false, aiMode: true, ai: emptyStats(), manual: emptyStats(), queueDepth: 0 },
    vision: {
      modelStatus: "idle",
      backend: "-",
      inferenceMs: 0,
      loopFps: 0,
      lastZoomTable: null,
      lastZoomFactor: 0,
      error: null,
    },
    kitchenBacklog: 0,
    engineTab: null,
  };
}

const SERVER_STATE = initialState();
let state: AppState = SERVER_STATE;
const listeners = new Set<() => void>();

export const TAB_ID =
  typeof window !== "undefined" ? Math.random().toString(36).slice(2, 10) : "server";

export function getState(): AppState {
  return state;
}

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>), broadcast = true) {
  const patch = typeof update === "function" ? update(state) : update;
  state = { ...state, ...patch, rev: state.rev + 1, wall: Date.now() };
  listeners.forEach((l) => l());
  if (broadcast) scheduleBroadcast();
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(SERVER_STATE),
  );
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

export function audit(actor: AuditEntry["actor"], action: string, detail: string) {
  setState((s) => ({ audit: [...s.audit, buildAuditEntry(s.audit[s.audit.length - 1], actor, action, detail)] }));
}

export function addLedger(entry: Omit<LedgerEntry, "id" | "wall">) {
  setState((s) => ({
    ledger: [...s.ledger, { ...entry, id: `L${s.ledger.length + 1}`, wall: Date.now() }],
  }));
}

export function updateSettings(patch: Partial<Settings>) {
  setState((s) => ({ settings: { ...s.settings, ...patch } }));
}

// ---------------------------------------------------------------------------
// Cross-tab sync + persistence
// ---------------------------------------------------------------------------
export type SyncCommand =
  | { kind: "table"; tableId: string; event: "seat" | "serve" | "leave" | "clean"; actor: "staff" | "manager" }
  | { kind: "settings"; patch: Partial<Settings> };

type SyncMessage =
  | { type: "snapshot"; from: string; claim: number; state: AppState }
  | { type: "command"; from: string; cmd: SyncCommand };

let channel: BroadcastChannel | null = null;
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let commandHandler: ((cmd: SyncCommand) => void) | null = null;
let isEngineTab = () => false;
let onYield: (() => void) | null = null;
let engineClaim = 0;
let lastRemoteSnapshot = 0;

export function claimEngine() {
  engineClaim = Date.now();
}

export function lastRemoteSnapshotAt() {
  return lastRemoteSnapshot;
}
const STORAGE_KEY = "mejavision-state-v1";

export function registerEngine(handler: (cmd: SyncCommand) => void, active: () => boolean, yieldEngine: () => void) {
  commandHandler = handler;
  isEngineTab = active;
  onYield = yieldEngine;
}

function scheduleBroadcast() {
  if (typeof window === "undefined") return;
  if (!broadcastTimer) {
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      if (channel && isEngineTab()) {
        const msg: SyncMessage = { type: "snapshot", from: TAB_ID, claim: engineClaim, state };
        try {
          channel.postMessage(msg);
        } catch {
          /* structured clone failure is non-fatal */
        }
      }
    }, 250);
  }
  // Only the engine tab (or a tab with no live engine elsewhere) persists, so a
  // passive mirror can never overwrite fresher state with a stale copy.
  if (!persistTimer && (isEngineTab() || Date.now() - lastRemoteSnapshot > 3000)) {
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        const { vision: _v, ...rest } = state;
        void _v;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
      } catch {
        /* quota or private mode */
      }
    }, 1500);
  }
}

/** Send a command: handled locally if this tab runs the engine, else forwarded to the engine tab. */
export function sendCommand(cmd: SyncCommand) {
  if (isEngineTab() && commandHandler) {
    commandHandler(cmd);
    return;
  }
  channel?.postMessage({ type: "command", from: TAB_ID, cmd } satisfies SyncMessage);
  // Optimistic local handling so a stand-alone staff tab still works.
  commandHandler?.(cmd);
}

let syncStarted = false;
export function startSync() {
  if (syncStarted || typeof window === "undefined") return;
  syncStarted = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<AppState>;
      if (saved && Array.isArray(saved.tables) && saved.settings) {
        state = { ...state, ...saved, vision: state.vision, rev: state.rev + 1 };
        state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
        listeners.forEach((l) => l());
      }
    }
  } catch {
    /* corrupt storage: start fresh */
  }
  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel("mejavision-sync");
    channel.onmessage = (ev: MessageEvent<SyncMessage>) => {
      const msg = ev.data;
      if (!msg || msg.from === TAB_ID) return;
      if (msg.type === "snapshot") {
        lastRemoteSnapshot = Date.now();
        // A newer engine claim elsewhere (e.g. the Command Center opened in another tab) wins.
        if (isEngineTab() && msg.claim > engineClaim) onYield?.();
        if (!isEngineTab()) {
          state = { ...msg.state, rev: state.rev + 1 };
          listeners.forEach((l) => l());
        }
      } else if (msg.type === "command" && isEngineTab() && commandHandler) {
        commandHandler(msg.cmd);
      }
    };
  }
}
