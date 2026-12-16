"use client";

// Clean View / Debug CV, shared by Demo CCTV and Live Camera. The dashboard
// remounts the vision monitor when the mode changes, so the choice lives here
// (and on this device) instead of in the component.

import { useSyncExternalStore } from "react";
import { VIEW_KEY, type ViewMode } from "./cleanView";

let current: ViewMode | null = null;
const listeners = new Set<() => void>();

function read(): ViewMode {
  if (current) return current;
  try {
    current = localStorage.getItem(VIEW_KEY) === "debug" ? "debug" : "clean";
  } catch {
    current = "clean";
  }
  return current;
}

export function setViewMode(v: ViewMode) {
  current = v;
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* storage blocked: kept for this page only */
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useViewMode(): [ViewMode, (v: ViewMode) => void] {
  return [useSyncExternalStore(subscribe, read, () => "clean"), setViewMode];
}
