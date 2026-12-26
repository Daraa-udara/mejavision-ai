import { formatIdr } from "@/lib/economics";
import type { SimStats } from "@/lib/types";

export interface RunMetrics {
  /** Modeled sales lost to door and seated walk-aways (already includes queueLostIdr). */
  lostSalesIdr: number;
  /** Total parties lost (already includes queueWalkaways). */
  partiesLost: number;
  /** Parties still waiting at the door at the end of the hour (excluded from losses). */
  partiesStillWaiting: number;
  /** Completed checks paid upon departure (kept separate from avoided loss). */
  completedRevenueIdr: number;
  /** Number of first-service deliveries captured during the run. */
  deliveries: number;
  /** Average wait from seating to first delivery (ms), including pre-start wait; null if 0 deliveries. */
  avgFirstServiceWaitMs: number | null;
  /** First deliveries meeting the 12-min service target. */
  slaMet: number;
  /** Total first deliveries evaluated against the 12-min target. */
  slaTotal: number;
  /** SLA compliance rate (0..1), or null when slaTotal === 0. */
  slaRate: number | null;
  /** Completed table turns (departures). */
  turns: number;
  /** Incremental cost of approved actions in IDR. */
  actionCostIdr: number;
}

export type OutcomeVerdict = "benefit" | "cost" | "tie" | "identical";

export interface ChaosComparison {
  standard: RunMetrics;
  response: RunMetrics;
  /** Standard lost sales − response lost sales (before action cost). */
  avoidedLossIdr: number;
  /** Standard lost sales − response lost sales − incremental response cost. */
  estimatedNetBenefitIdr: number;
  /** Signed percentage-point change in 12-min SLA rate (response − standard), null if either side has 0 deliveries. */
  slaDeltaPp: number | null;
  /** Wait difference in ms (response − standard; negative means faster response). */
  avgWaitDeltaMs: number | null;
  /** Parties saved = standard.partiesLost − response.partiesLost. */
  partiesSaved: number;
  verdict: OutcomeVerdict;
  headline: string;
  explanation: string;
  downside: string | null;
}

export function buildRunMetrics(
  stats: SimStats,
  deliveries: { count: number; totalWaitMs: number },
  actionCostIdr: number,
): RunMetrics {
  const count = Math.max(0, deliveries.count);
  const slaTotal = Math.max(0, stats.slaTotal);
  const slaMet = Math.max(0, Math.min(slaTotal, stats.slaMet));
  return {
    // SimStats.lostRevenueIdr already includes queueLostIdr; walkaways already includes queueWalkaways.
    lostSalesIdr: Math.max(0, Math.round(stats.lostRevenueIdr)),
    partiesLost: Math.max(0, stats.walkaways),
    partiesStillWaiting: Math.max(0, stats.queueDepth),
    completedRevenueIdr: Math.max(0, Math.round(stats.revenueIdr)),
    deliveries: count,
    avgFirstServiceWaitMs: count > 0 ? deliveries.totalWaitMs / count : null,
    slaMet,
    slaTotal,
    slaRate: slaTotal > 0 ? slaMet / slaTotal : null,
    turns: Math.max(0, stats.turns),
    actionCostIdr: Math.max(0, Math.round(actionCostIdr)),
  };
}

export function formatSignedIdr(n: number): string {
  const rounded = Math.round(n);
  if (rounded > 0) return `+${formatIdr(rounded)}`;
  if (rounded < 0) return `-${formatIdr(Math.abs(rounded))}`;
  return formatIdr(0);
}

export function formatSlaDisplay(m: Pick<RunMetrics, "slaMet" | "slaTotal" | "slaRate">): string {
  if (m.slaTotal === 0 || m.slaRate === null) return "— (0/0)";
  return `${Math.round(m.slaRate * 100)}% (${m.slaMet}/${m.slaTotal})`;
}

export function formatWaitDisplay(avgWaitMs: number | null): string {
  if (avgWaitMs === null) return "—";
  const mins = avgWaitMs / 60_000;
  return `${mins.toFixed(1)} min`;
}

export function formatPpDelta(deltaPp: number | null): string {
  if (deltaPp === null) return "—";
  const r = Math.round(deltaPp);
  if (r > 0) return `+${r} pp`;
  if (r < 0) return `${r} pp`;
  return "0 pp";
}

export interface ComparisonContext {
  rejectedPlan: boolean;
  usedRunner: boolean;
  priorityTableName: string | null;
  kitchenHoldActive: boolean;
}

export function compareChaosRuns(
  standard: RunMetrics,
  response: RunMetrics,
  ctx: ComparisonContext,
): ChaosComparison {
  const avoidedLossIdr = standard.lostSalesIdr - response.lostSalesIdr;
  const estimatedNetBenefitIdr = avoidedLossIdr - response.actionCostIdr;
  const partiesSaved = standard.partiesLost - response.partiesLost;
  const slaDeltaPp =
    standard.slaRate !== null && response.slaRate !== null
      ? (response.slaRate - standard.slaRate) * 100
      : null;
  const avgWaitDeltaMs =
    standard.avgFirstServiceWaitMs !== null && response.avgFirstServiceWaitMs !== null
      ? response.avgFirstServiceWaitMs - standard.avgFirstServiceWaitMs
      : null;

  let verdict: OutcomeVerdict;
  if (ctx.rejectedPlan && estimatedNetBenefitIdr === 0 && partiesSaved === 0) {
    verdict = "identical";
  } else if (estimatedNetBenefitIdr > 0) {
    verdict = "benefit";
  } else if (estimatedNetBenefitIdr < 0) {
    verdict = "cost";
  } else {
    verdict = "tie";
  }

  let headline: string;
  if (verdict === "identical") {
    headline = `${formatIdr(0)} · Identical decisions`;
  } else if (verdict === "benefit") {
    headline = `${formatSignedIdr(estimatedNetBenefitIdr)} estimated net benefit`;
  } else if (verdict === "cost") {
    headline = `${formatSignedIdr(estimatedNetBenefitIdr)} additional estimated cost`;
  } else {
    headline = `${formatIdr(0)} · No net change`;
  }

  // Compact explanation strictly derived from observed run metrics & events.
  let explanation: string;
  if (verdict === "identical") {
    explanation = `You rejected the plan, so both sides ran standard manual service with ${formatIdr(0)} extra cost and lost ${standard.partiesLost} ${standard.partiesLost === 1 ? "party" : "parties"} (${formatIdr(standard.lostSalesIdr)}). Try approving or modifying a plan on the same crisis to compare.`;
  } else if (verdict === "benefit") {
    const bits: string[] = [];
    if (partiesSaved > 0) {
      bits.push(
        `saved ${partiesSaved} ${partiesSaved === 1 ? "party" : "parties"} from walking away (${formatIdr(avoidedLossIdr)} avoided loss)`,
      );
    } else if (avoidedLossIdr > 0) {
      bits.push(`reduced lost sales by ${formatIdr(avoidedLossIdr)} across smaller walk-away groups`);
    }
    if (slaDeltaPp !== null && Math.round(slaDeltaPp) > 0) {
      bits.push(`lifted 12-min service by +${Math.round(slaDeltaPp)} pp`);
    }
    if (response.actionCostIdr > 0) {
      bits.push(`after ${formatIdr(response.actionCostIdr)} in temporary runner payroll`);
    } else {
      bits.push("at Rp0 extra payroll");
    }
    explanation = `Your response ${bits.join(", ")}.`;
  } else if (verdict === "cost") {
    if (avoidedLossIdr <= 0) {
      explanation = `This response did not reduce lost sales (${formatIdr(response.lostSalesIdr)} vs ${formatIdr(standard.lostSalesIdr)} standard)${response.actionCostIdr > 0 ? ` and added ${formatIdr(response.actionCostIdr)} in extra payroll` : ""}.`;
    } else {
      explanation = `Avoided loss (${formatIdr(avoidedLossIdr)}) was smaller than the ${formatIdr(response.actionCostIdr)} action cost, leaving an additional estimated cost of ${formatIdr(Math.abs(estimatedNetBenefitIdr))}.`;
    }
  } else {
    explanation = `Both runs ended with identical net lost sales (${formatIdr(response.lostSalesIdr)}) and ${formatIdr(response.actionCostIdr)} extra cost.${slaDeltaPp !== null && Math.round(slaDeltaPp) !== 0 ? ` First-service SLA shifted by ${formatPpDelta(slaDeltaPp)}.` : ""}`;
  }

  // Explicit downside whenever applicable (honest trade-off reporting).
  const downsides: string[] = [];
  if (response.actionCostIdr > 0 && verdict !== "cost") {
    downsides.push(
      `Committed ${formatIdr(response.actionCostIdr)} in extra runner payroll for the first 30 minutes.`,
    );
  }
  if (response.partiesStillWaiting > standard.partiesStillWaiting) {
    downsides.push(
      `Left a longer remaining door queue at 20:00 (${response.partiesStillWaiting} vs ${standard.partiesStillWaiting} waiting).`,
    );
  }
  if (slaDeltaPp !== null && Math.round(slaDeltaPp) < 0) {
    downsides.push(
      `12-min service rate was ${Math.abs(Math.round(slaDeltaPp))} pp lower (${formatSlaDisplay(response)} vs ${formatSlaDisplay(standard)}).`,
    );
  }
  if (avgWaitDeltaMs !== null && avgWaitDeltaMs > 30_000) {
    downsides.push(
      `Average first-service wait was ${(avgWaitDeltaMs / 60_000).toFixed(1)} min slower.`,
    );
  }
  if (verdict === "cost" && downsides.length === 0) {
    downsides.push(
      ctx.kitchenHoldActive
        ? "The 15-minute kitchen hold capped how much floor capacity alone could recover."
        : "The chosen actions did not recover enough walk-away demand to pay back their cost.",
    );
  }

  return {
    standard,
    response,
    avoidedLossIdr,
    estimatedNetBenefitIdr,
    slaDeltaPp,
    avgWaitDeltaMs,
    partiesSaved,
    verdict,
    headline,
    explanation,
    downside: downsides.length > 0 ? downsides.join(" ") : null,
  };
}
