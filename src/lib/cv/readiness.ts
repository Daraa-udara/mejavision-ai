// When the live camera may start its clock, and how a model download is
// retried. Pure (no browser APIs), so both are unit-tested.

/**
 * What the live loop does with this frame:
 * - "wait": no model yet, or no decoded picture (readyState < 2, no size), paused or hidden;
 * - "warm": model loaded, a real frame decoded, but no pass on a real frame yet:
 *   run one and throw it away, before the startup clock (startup zoom, people
 *   already seated, AI checks) starts;
 * - "run": the real thing.
 */
export function liveGate(o: {
  modelReady: boolean;
  readyState: number;
  videoWidth: number;
  paused: boolean;
  hidden: boolean;
  usable: boolean;
  warmed: boolean;
}): "wait" | "warm" | "run" {
  if (!o.modelReady || o.readyState < 2 || !o.videoWidth || o.paused || o.hidden || !o.usable) return "wait";
  return o.warmed ? "run" : "warm";
}

/** A model download is tried this many times before the far weaker fallback detector is used. */
export const MODEL_TRIES = 3;

/** Tries `load` up to `tries` times, waiting 1.5 s × attempt between tries; the last failure is thrown. */
export async function withRetries<T>(
  load: () => Promise<T>,
  onRetry: (attempt: number, tries: number) => void = () => {},
  tries = MODEL_TRIES,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await load();
    } catch (err) {
      if (i >= tries) throw err;
      onRetry(i, tries);
      await wait(1_500 * i);
    }
  }
}
