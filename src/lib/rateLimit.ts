// Per-user limit on paid agent runs (Claude / OpenAI calls cost money).
//
// Sliding windows kept in memory. On a serverless host every instance keeps
// its own counts, so this is a guard against one user hammering the button or
// a script looping on the endpoint, not an exact global quota.

export interface RateWindow {
  /** Window length, ms. */
  ms: number;
  /** Most requests allowed inside it. */
  max: number;
}

export const AGENT_LIMITS: RateWindow[] = [
  { ms: 60_000, max: 6 },
  { ms: 60 * 60_000, max: 60 },
];

export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(private windows: RateWindow[]) {}

  /**
   * Record a request for `key` if it is allowed. Returns 0 when allowed, or
   * the seconds to wait before the next request will be.
   */
  take(key: string, now = Date.now()): number {
    const longest = Math.max(...this.windows.map((w) => w.ms));
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < longest);
    let wait = 0;
    for (const w of this.windows) {
      const inWindow = list.filter((t) => now - t < w.ms);
      if (inWindow.length >= w.max) wait = Math.max(wait, inWindow[inWindow.length - w.max] + w.ms - now);
    }
    if (wait > 0) {
      this.hits.set(key, list);
      return Math.ceil(wait / 1000);
    }
    list.push(now);
    this.hits.set(key, list);
    // Keep memory bounded on a long-lived instance.
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (!v.some((t) => now - t < longest)) this.hits.delete(k);
    }
    return 0;
  }
}
