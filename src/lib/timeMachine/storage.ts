// Dedicated, validated localStorage recipe store for MejaVision Time Machine.
// Saves ONLY tiny scenario + decision recipes (never full traces, never touches
// operational floorEngine or useFloorStore keys). Degrades cleanly if unavailable.

import { TIME_MACHINE_SCENARIOS } from "./scenarios";
import {
  TM_CONSTANTS,
  type Intervention,
  type SavedComparisonRecipe,
  type ShiftScenarioId,
} from "./types";

const STORAGE_KEY = "mv_time_machine_comparisons_v1";
const MAX_SAVED = 12;

function isValidScenarioId(v: unknown): v is ShiftScenarioId {
  return typeof v === "string" && v in TIME_MACHINE_SCENARIOS;
}

function isValidIntervention(v: unknown): v is Intervention {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  if (obj.kind === "none" || obj.kind === "relief_runner") return true;
  if (obj.kind === "clear_next") {
    return obj.tableId === undefined || (typeof obj.tableId === "string" && /^T[1-8]$/.test(obj.tableId));
  }
  return false;
}

export function sanitizeRecipeName(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, 60);
  return cleaned || "Saved comparison";
}

function validateRecipe(raw: unknown): SavedComparisonRecipe | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (typeof r.id !== "string" || !r.id || r.id.length > 64) return null;
  if (typeof r.name !== "string") return null;
  if (typeof r.savedAtMs !== "number" || !Number.isFinite(r.savedAtMs)) return null;
  if (!isValidScenarioId(r.scenarioId)) return null;
  if (
    typeof r.cutSec !== "number" ||
    !Number.isInteger(r.cutSec) ||
    r.cutSec < 0 ||
    r.cutSec > TM_CONSTANTS.shiftDurationSec
  ) {
    return null;
  }
  if (!isValidIntervention(r.intervention)) return null;
  if (r.budgetLimitIdr !== 0 && r.budgetLimitIdr !== TM_CONSTANTS.runnerCostIdr) return null;

  return {
    v: 1,
    id: r.id,
    name: sanitizeRecipeName(r.name),
    savedAtMs: r.savedAtMs,
    scenarioId: r.scenarioId,
    cutSec: r.cutSec,
    intervention:
      r.intervention.kind === "clear_next"
        ? { kind: "clear_next", tableId: r.intervention.tableId ?? "T5" }
        : { kind: r.intervention.kind },
    budgetLimitIdr: r.budgetLimitIdr,
  };
}

export function loadSavedComparisons(storage?: Storage | null): SavedComparisonRecipe[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: SavedComparisonRecipe[] = [];
    for (const item of parsed) {
      const valid = validateRecipe(item);
      if (valid) out.push(valid);
    }
    return out.slice(0, MAX_SAVED);
  } catch {
    return [];
  }
}

export function saveComparisonRecipe(
  recipe: Omit<SavedComparisonRecipe, "v" | "id" | "savedAtMs">,
  storage?: Storage | null,
): SavedComparisonRecipe | null {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  const entry: SavedComparisonRecipe = {
    v: 1,
    id: `tm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    savedAtMs: Date.now(),
    ...recipe,
    name: sanitizeRecipeName(recipe.name),
  };
  if (!store) return entry;
  try {
    const existing = loadSavedComparisons(store);
    const next = [entry, ...existing].slice(0, MAX_SAVED);
    store.setItem(STORAGE_KEY, JSON.stringify(next));
    return entry;
  } catch {
    return null;
  }
}

export function removeSavedComparison(id: string, storage?: Storage | null): SavedComparisonRecipe[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return [];
  try {
    const next = loadSavedComparisons(store).filter((r) => r.id !== id);
    store.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}
