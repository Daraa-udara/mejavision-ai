// Compatibility bridge forwarding all legacy store imports to the shared Zustand store
// (`src/store/useFloorStore.ts`) so every route, engine, and unit test shares one source of truth.

import {
  useFloorStore,
  DEFAULT_SETTINGS,
  INITIAL_STAFF,
  TAB_ID,
  buildAuditEntry,
  verifyAuditChain,
  emptyKpis,
  BOOT_WALL,
  freshBootAudit,
  layoutTables,
  buildShowcaseTables,
  claimEngine,
  lastRemoteSnapshotAt,
  registerEngine,
  scheduleBroadcast,
  sendCommand,
  startSync,
  type AppState,
  type SyncCommand,
} from "@/store/useFloorStore";
import type { AuditEntry, LedgerEntry, Settings } from "./types";

export {
  DEFAULT_SETTINGS,
  INITIAL_STAFF,
  TAB_ID,
  buildAuditEntry,
  verifyAuditChain,
  emptyKpis,
  BOOT_WALL,
  freshBootAudit,
  layoutTables,
  buildShowcaseTables,
  claimEngine,
  lastRemoteSnapshotAt,
  registerEngine,
  sendCommand,
  startSync,
  type AppState,
  type SyncCommand,
};

export function getState(): AppState {
  return useFloorStore.getState();
}

export function setState(
  update: Partial<AppState> | ((s: AppState) => Partial<AppState>),
  broadcast = true,
) {
  useFloorStore.setState((cur) => {
    const patch = typeof update === "function" ? update(cur) : update;
    return { ...patch, rev: cur.rev + 1, wall: Date.now() };
  });
  if (broadcast) scheduleBroadcast();
}

export function subscribe(l: () => void): () => void {
  return useFloorStore.subscribe(l);
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useFloorStore(selector);
}

export function audit(actor: AuditEntry["actor"], action: string, detail: string) {
  setState((s) => ({
    audit: [...s.audit, buildAuditEntry(s.audit[s.audit.length - 1], actor, action, detail)],
  }));
}

export function addLedger(entry: Omit<LedgerEntry, "id" | "wall">) {
  setState((s) => ({
    ledger: [...s.ledger, { ...entry, id: `L${s.ledger.length + 1}`, wall: Date.now() }],
  }));
}

export function updateSettings(patch: Partial<Settings>) {
  setState((s) => ({ settings: { ...s.settings, ...patch } }));
}
