// The engine's book of AI Dish Verify answers, per table: which tables the
// AI says were served, the checks asked this seating, the note shown on the
// table, and the requests in flight. No browser APIs, so the whole live chain
// (ask → late answer → Dining → reset) is unit-tested with the floor engine.
//
// Every answer is checked against the generation it was asked in: after a
// reset (camera stopped or switched, clip looped, zones changed) an answer
// still on its way is about a scene that is gone, and is dropped.

import type { CvPhase } from "./cvStateMachine";
import { AI_DISH_CONFIDENCE, aiFoodCounts, freshChecks, type WaitChecks, type WaitReason } from "./verifyPolicy";

/** Why the AI was asked: an unnamed dish-like blob, a table that just needs cleaning, or a seated party with no dish seen (see verifyPolicy.ts). */
export type VerifyReason = "blob" | "needs_cleaning" | WaitReason;

/** One AI Dish Verify question, as the engine asks it. */
export interface VerifyRequest {
  tableId: string;
  reason: VerifyReason;
  /** The table now (CvEngine.verifyCrop). */
  jpeg: string;
  /** The same table empty and clean, when the camera has it. */
  reference: string | null;
  /** The table is too small in the picture for the detector (a second opinion is worth it). */
  far: boolean;
  /** The camera cannot see dishes on any table (verifyPolicy.ts): one sure answer counts. Not sent to the server. */
  blind?: boolean;
  /** Aborted when the camera stops or the evidence is reset. */
  signal: AbortSignal;
}

export interface VerifyResult {
  verdict: "food_or_drinks" | "personal_items_only" | "empty_table" | "unclear" | null;
  confidence?: number;
  evidence?: string;
  model?: string;
  /** Answered from the dev scorecard's cache. */
  cached?: boolean;
  /** Every model tried, in order (failover and second opinion). */
  attempts?: { model: string; status: number; ms: number; ok: boolean }[];
  /** No verdict: why (signed out, rate limited, no key on the server, every model failed, offline). Kept for diagnostics, never shown on a table. */
  error?: string;
  /** The server cannot run the check at all (no vision AI key): stop asking. */
  unavailable?: boolean;
}

export type VerifySender = (q: VerifyRequest) => Promise<VerifyResult | null>;

const CHECKING = "AI Dish Verify: checking…";

const isWaitReason = (r: VerifyReason): r is WaitReason => r === "lowres" || r === "blind" || r === "boot" || r === "waiting" || r === "retry";

export class AiVerifyLedger {
  /** Tables the AI says were served (until the party leaves). */
  private dish = new Map<string, number>();
  private checks = new Map<string, WaitChecks>();
  private notes = new Map<string, string>();
  private controller = new AbortController();
  private gen = 0;
  /** Per table: bumped when a seating ends, so a late answer about the party that left is dropped. */
  private seating = new Map<string, number>();
  private phases = new Map<string, CvPhase>();
  /** The server said it has no AI key: nothing more is sent this session. */
  private off = false;
  /** Last failure per table (diagnostics only: raw server text never goes on a table card). */
  private errors = new Map<string, string>();

  constructor(
    private send: VerifySender,
    /** The AI saw only guests' things here: the table-top change check stands down for this table. */
    private onPersonalItems: (tableId: string) => void = () => {},
    /** Whether the check may run at all (setting on, server known to have a key). */
    private available: () => boolean = () => true,
  ) {}

  /** The check can be asked (not switched off, and the server has not said it has no key). */
  get usable(): boolean {
    return !this.off && this.available();
  }

  lastError(tableId: string): string | undefined {
    return this.errors.get(tableId);
  }

  hasDish(tableId: string): boolean {
    return this.dish.has(tableId);
  }

  note(tableId: string): string | undefined {
    return this.notes.get(tableId);
  }

  /** This seating's checks (a fresh record when none were asked yet). */
  checksFor(tableId: string): WaitChecks {
    return this.checks.get(tableId) ?? freshChecks();
  }

  /** The party left (or the table needs cleaning): its AI dish and its checks end with it. */
  endSeating(tableId: string) {
    this.dish.delete(tableId);
    this.checks.delete(tableId);
    this.seating.set(tableId, (this.seating.get(tableId) ?? 0) + 1);
  }

  /**
   * Called every frame with the table's phase: a seating ends when the table
   * goes empty or turns "needs cleaning" (the guests left).
   */
  syncPhase(tableId: string, phase: CvPhase | undefined) {
    const now = phase ?? "EMPTY";
    const prev = this.phases.get(tableId);
    this.phases.set(tableId, now);
    if ((now === "EMPTY" || now === "NEEDS_CLEANING") && (prev !== now || this.dish.has(tableId))) this.endSeating(tableId);
  }

  /** "Mark empty": nothing the AI said about this table still holds. */
  markEmpty(tableId: string) {
    this.endSeating(tableId);
    this.notes.delete(tableId);
  }

  /** Cancels the requests in flight; their answers, if any arrive, are dropped. */
  cancel() {
    this.controller.abort();
    this.controller = new AbortController();
    this.gen++;
    for (const c of this.checks.values()) c.inFlight = false;
    // Cancelled checks will never answer: their "checking…" notes go.
    for (const [id, n] of this.notes) if (n === CHECKING) this.notes.delete(id);
  }

  /** Camera stopped or switched, clip looped, zones changed: cancel and forget every table's AI evidence. */
  clear() {
    this.cancel();
    this.dish.clear();
    this.checks.clear();
  }

  /**
   * Asks the AI about one table. Never throws; the returned promise settles
   * once the answer (or failure) is booked. Live callers do not wait for it.
   */
  ask(q: Omit<VerifyRequest, "signal">, now: number): Promise<void> {
    const { tableId, reason, far, blind } = q;
    // No key on the server (or the setting off): nothing is sent and nothing is noted.
    if (!this.usable) return Promise.resolve();
    const waitCheck = isWaitReason(reason);
    const checks = this.checksFor(tableId);
    if (waitCheck) {
      checks.count++;
      checks.lastAt = now;
      checks.inFlight = true;
      this.checks.set(tableId, checks);
    }
    const gen = this.gen;
    const seat = this.seating.get(tableId) ?? 0;
    // Seen on the table while the answer is on its way (it can take 10-25 s).
    if (!this.notes.has(tableId)) this.notes.set(tableId, CHECKING);
    return this.send({ ...q, signal: this.controller.signal })
      .then((r) => {
        // Reset or stopped since it was asked: the answer is about a scene that is gone.
        if (gen !== this.gen) return;
        // The party it was about has left: its dish would go to the next one.
        const sameParty = (this.seating.get(tableId) ?? 0) === seat;
        if (r?.unavailable) {
          this.off = true;
          for (const [id, n] of this.notes) if (n === CHECKING) this.notes.delete(id);
          if (waitCheck) checks.count = Math.max(0, checks.count - 1);
          return;
        }
        if (!r?.verdict) {
          // No answer at all (every model busy, offline): it does not use up a check, and is asked again sooner.
          if (waitCheck && sameParty) {
            checks.count = Math.max(0, checks.count - 1);
            checks.failures++;
            checks.lastFailed = true;
          }
          // Kept for diagnostics only. The table's note just loses its "checking…".
          if (r?.error && sameParty) this.errors.set(tableId, r.error);
          if (this.notes.get(tableId) === CHECKING) this.notes.delete(tableId);
          return;
        }
        if (waitCheck) checks.lastFailed = false;
        const sure = (r.confidence ?? 0) >= AI_DISH_CONFIDENCE;
        if (r.verdict === "personal_items_only") this.onPersonalItems(tableId);
        if (waitCheck) {
          // A party with no dish seen: one sure answer on a far table or a blind camera, two agreeing ones on a well-seen table.
          const counts = aiFoodCounts({ verdict: r.verdict, confidence: r.confidence ?? 0, far, blind, priorVotes: checks.foodVotes });
          if (r.verdict === "food_or_drinks" && sure) checks.foodVotes++;
          if (counts && sameParty) this.dish.set(tableId, now);
          checks.settled = r.verdict === "personal_items_only" || counts;
        } else if (reason === "blob" && r.verdict === "food_or_drinks" && sure && sameParty) {
          // The table top changed and the AI names it food: the change itself corroborates it.
          this.dish.set(tableId, now);
        }
        const label: Record<NonNullable<VerifyResult["verdict"]>, string> = {
          food_or_drinks: reason === "needs_cleaning" ? "leftovers to clear" : "food or drinks served",
          personal_items_only: "personal items only",
          empty_table: "table looks clear",
          unclear: "AI could not tell",
        };
        this.notes.set(tableId, r.evidence ? `${label[r.verdict]}: ${r.evidence}` : label[r.verdict]);
      })
      .catch(() => {
        /* the AI check is optional: failures are silent */
      })
      .finally(() => {
        if (waitCheck && gen === this.gen) checks.inFlight = false;
      });
  }
}
