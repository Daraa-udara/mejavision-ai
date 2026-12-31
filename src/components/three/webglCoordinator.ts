/**
 * Lightweight mutual-exclusion coordinator for the landing page WebGL scenes.
 * Guarantees at most ONE active WebGL render loop runs at any moment across
 * the 3D Tour (`tour`) and the 6-Chapter Blueprint Scroll Guide (`guide`).
 *
 * Uses exact visible viewport pixel overlap (not coarse IO ratios) and supports
 * explicit tab-visibility resume notifications so hidden-tab transitions never
 * leave an active slot frozen.
 */

export type WebglSlotId = "tour" | "guide";

type Listener = (active: WebglSlotId | null) => void;

const visibilityPx: Record<WebglSlotId, number> = {
  tour: 0,
  guide: 0,
};

let activeSlot: WebglSlotId | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const fn of listeners) fn(activeSlot);
}

function recompute(forceNotify = false) {
  const t = visibilityPx.tour;
  const g = visibilityPx.guide;
  let next: WebglSlotId | null = null;
  if (t > 0 || g > 0) {
    // Prefer whichever canvas occupies more visible viewport pixels; break ties toward tour.
    next = t >= g ? "tour" : "guide";
  }
  if (next !== activeSlot || forceNotify) {
    activeSlot = next;
    emit();
  }
}

export function reportWebglVisibility(id: WebglSlotId, visiblePixels: number, forceNotify = false) {
  const clamped = visiblePixels > 1 ? visiblePixels : 0;
  if (
    !forceNotify &&
    Math.abs(visibilityPx[id] - clamped) < 4 &&
    (clamped === 0) === (visibilityPx[id] === 0)
  ) {
    return;
  }
  visibilityPx[id] = clamped;
  recompute(forceNotify);
}

/** Re-notifies subscribers of the current active slot (used after tab returns from hidden state). */
export function notifyWebglResume() {
  recompute(true);
}

export function getActiveWebglSlot(): WebglSlotId | null {
  return activeSlot;
}

export function subscribeWebglActive(fn: Listener): () => void {
  listeners.add(fn);
  fn(activeSlot);
  return () => {
    listeners.delete(fn);
  };
}

/** Test-only helper to reset singleton coordinator state cleanly between unit tests. */
export function _resetWebglCoordinatorForTest() {
  visibilityPx.tour = 0;
  visibilityPx.guide = 0;
  activeSlot = null;
  listeners.clear();
}
