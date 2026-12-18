/**
 * Lightweight mutual-exclusion coordinator for the landing page WebGL scenes.
 * Guarantees at most ONE active WebGL render loop runs at any moment across
 * the 3D Tour (`tour`) and the 6-Chapter Blueprint Scroll Guide (`guide`).
 */

export type WebglSlotId = "tour" | "guide";

type Listener = (active: WebglSlotId | null) => void;

const visibilityRatio: Record<WebglSlotId, number> = {
  tour: 0,
  guide: 0,
};

let activeSlot: WebglSlotId | null = null;
const listeners = new Set<Listener>();

function recompute() {
  const t = visibilityRatio.tour;
  const g = visibilityRatio.guide;
  let next: WebglSlotId | null = null;
  if (t > 0 || g > 0) {
    // Prefer whichever canvas occupies more of the viewport; break ties toward tour.
    next = t >= g ? "tour" : "guide";
  }
  if (next !== activeSlot) {
    activeSlot = next;
    for (const fn of listeners) fn(activeSlot);
  }
}

export function reportWebglVisibility(id: WebglSlotId, ratio: number) {
  const clamped = ratio > 0.005 ? ratio : 0;
  if (Math.abs(visibilityRatio[id] - clamped) < 0.005 && (clamped === 0) === (visibilityRatio[id] === 0)) {
    return;
  }
  visibilityRatio[id] = clamped;
  recompute();
}

export function subscribeWebglActive(fn: Listener): () => void {
  listeners.add(fn);
  fn(activeSlot);
  return () => {
    listeners.delete(fn);
  };
}
