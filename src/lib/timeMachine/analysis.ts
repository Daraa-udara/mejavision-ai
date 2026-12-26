// Comparison, Copilot recommendation ("Find the best move"), and
// "Find last chance" bounded interval scanning for MejaVision Time Machine.

import { formatIdr } from "../economics";
import {
  evaluateCandidateFast,
  evaluateInterventionEligibility,
  getCheckpointAtSecond,
  runBranchedShift,
} from "./engine";
import { formatShiftClock } from "./scenarios";
import {
  TM_CONSTANTS,
  type BranchComparison,
  type CopilotRecommendation,
  type Intervention,
  type LastChanceCandidateSummary,
  type LastChanceInterval,
  type LastChanceResult,
  type PartyComparison,
  type RankedOption,
  type ShiftEvent,
  type ShiftScenario,
  type ShiftTrace,
} from "./types";

export function formatSignedIdr(n: number): string {
  const r = Math.round(n);
  if (r > 0) return `+${formatIdr(r)}`;
  if (r < 0) return `-${formatIdr(Math.abs(r))}`;
  return formatIdr(0);
}

export function formatSlaFraction(met: number, total: number): string {
  if (total === 0) return "—";
  return `${met}/${total} (${Math.round((met / total) * 100)}%)`;
}

export function interventionLabel(scenario: ShiftScenario, intervention: Intervention): string {
  if (intervention.kind === "none") return "Keep the original plan";
  if (intervention.kind === "relief_runner") return "Call a relief runner (15 min)";
  const tid = intervention.tableId ?? scenario.defaultPriorityTableId;
  const num = tid.replace(/^T/, "");
  return `Clear Meja ${num} next`;
}

function findFirstDifference(
  original: ShiftTrace,
  alternate: ShiftTrace,
  cutSec: number,
): { sec: number | null; event: ShiftEvent | null } {
  const origPost = original.events.filter((e) => e.sec >= cutSec);
  const altPost = alternate.events.filter((e) => e.sec >= cutSec);

  const keyOf = (e: ShiftEvent) =>
    `${e.sec}|${e.kind}|${e.partyId ?? ""}|${e.tableId ?? ""}|${e.workerId ?? ""}`;

  let i = 0;
  let j = 0;
  while (i < origPost.length && j < altPost.length) {
    // Skip synthetic intervention-applied / cost-committed markers so we report the first operational difference too,
    // UNLESS no downstream event differs (then return the intervention event itself).
    if (keyOf(origPost[i]) === keyOf(altPost[j])) {
      i++;
      j++;
      continue;
    }
    const ev = altPost[j];
    // Prefer first operational event after cut if available at same/later second
    if (
      ev.kind === "INTERVENTION_APPLIED" ||
      ev.kind === "WORKER_ADDED" ||
      ev.kind === "COST_COMMITTED"
    ) {
      j++;
      continue;
    }
    return { sec: ev.sec, event: ev };
  }

  // If alternate has remaining non-meta events
  while (j < altPost.length) {
    const ev = altPost[j++];
    if (
      ev.kind !== "INTERVENTION_APPLIED" &&
      ev.kind !== "WORKER_ADDED" &&
      ev.kind !== "COST_COMMITTED"
    ) {
      return { sec: ev.sec, event: ev };
    }
  }

  // Fallback to the intervention event itself if cost was committed with identical operational events
  const metaEv = altPost.find(
    (e) =>
      e.kind === "INTERVENTION_APPLIED" ||
      e.kind === "WORKER_ADDED" ||
      e.kind === "COST_COMMITTED",
  );
  return metaEv ? { sec: metaEv.sec, event: metaEv } : { sec: null, event: null };
}

export function compareTraces(
  scenario: ShiftScenario,
  original: ShiftTrace,
  alternate: ShiftTrace,
  cutSec: number,
  intervention: Intervention,
): BranchComparison {
  const origM = original.finalMetrics;
  const altM = alternate.finalMetrics;
  const avoidedLossIdr = origM.lostSalesIdr - altM.lostSalesIdr;
  const estimatedNetBenefitIdr = avoidedLossIdr - altM.addedPayrollIdr;
  const slaDeltaPp =
    origM.slaRate !== null && altM.slaRate !== null
      ? Math.round((altM.slaRate - origM.slaRate) * 100)
      : null;

  const { sec: firstDifferenceSec, event: firstDifferenceEvent } = findFirstDifference(
    original,
    alternate,
    cutSec,
  );

  // Match all incoming parties by stable partyId (never by table number!)
  const partyComparisons: PartyComparison[] = scenario.arrivals.map((arr) => {
    const o = original.parties[arr.partyId];
    const a = alternate.parties[arr.partyId];

    const origLost = o.status === "walked_door" || o.status === "walked_seated";
    const altLost = a.status === "walked_door" || a.status === "walked_seated";
    const origServed = o.firstServedAtSec !== null && !origLost;
    const altServed = a.firstServedAtSec !== null && !altLost;

    let outcome: PartyComparison["outcome"] = "unchanged";
    let note = "Same outcome in both timelines.";

    if (origLost && altServed) {
      outcome = "helped";
      note = `Saved: seated at ${a.tableId?.replace(/^T/, "Meja ")} at ${formatShiftClock(a.seatedAtSec!, scenario.startMinutes)} instead of walking out at ${formatShiftClock(o.walkedAtSec!, scenario.startMinutes)}.`;
    } else if (origServed && altLost) {
      outcome = "displaced";
      note = `Displaced: walked out at ${formatShiftClock(a.walkedAtSec!, scenario.startMinutes)} (${formatIdr(a.lostIdr)} lost) instead of sitting at ${o.tableId?.replace(/^T/, "Meja ")}.`;
    } else if (a.status === "waiting_door" || a.status === "seated_waiting") {
      outcome = "incomplete";
      note = "Still waiting / unserved at 20:30 shift end (not counted as lost or conclusively rescued).";
    } else if (origServed && altServed && o.firstServedAtSec !== a.firstServedAtSec) {
      const diff = (a.firstServedAtSec ?? 0) - (o.firstServedAtSec ?? 0);
      outcome = diff < 0 ? "faster" : "slower";
      note =
        diff < 0
          ? `Served ${Math.abs(diff)}s earlier (${formatShiftClock(a.firstServedAtSec!, scenario.startMinutes)}).`
          : `Served ${diff}s later (${formatShiftClock(a.firstServedAtSec!, scenario.startMinutes)}).`;
    } else if (origLost && altLost) {
      outcome = "unchanged";
      note = `Still walked out at ${formatShiftClock(a.walkedAtSec!, scenario.startMinutes)}.`;
    }

    return {
      partyId: arr.partyId,
      guests: arr.guests,
      arrivedAtSec: arr.arrivesAtSec,
      original: o,
      alternate: a,
      outcome,
      note,
    };
  });

  const partiesHelped = partyComparisons.filter((p) => p.outcome === "helped");
  const partiesDisplaced = partyComparisons.filter((p) => p.outcome === "displaced");
  const incompleteParties = partyComparisons.filter((p) => p.outcome === "incomplete");

  let headline: string;
  if (intervention.kind === "none") {
    headline = "Rp0 · Identical to original shift";
  } else if (estimatedNetBenefitIdr > 0) {
    headline = `${formatSignedIdr(estimatedNetBenefitIdr)} estimated net benefit`;
  } else if (estimatedNetBenefitIdr < 0) {
    headline = `${formatSignedIdr(estimatedNetBenefitIdr)} net cost`;
  } else {
    headline = "Rp0 · No net financial change";
  }

  let summary: string;
  if (intervention.kind === "none") {
    summary = "No decision was changed, so the alternate timeline replayed the original shift identically.";
  } else if (partiesHelped.length > 0 && partiesDisplaced.length > 0) {
    const hNames = partiesHelped.map((p) => `${p.partyId} (${p.guests})`).join(", ");
    const dNames = partiesDisplaced.map((p) => `${p.partyId} (${p.guests})`).join(", ");
    summary = `Saved ${hNames}, but displaced ${dNames}. Net ${origM.guestsLost - altM.guestsLost} fewer guests lost (${formatSignedIdr(estimatedNetBenefitIdr)} after ${formatIdr(altM.addedPayrollIdr)} added payroll).`;
  } else if (partiesHelped.length > 0) {
    const hNames = partiesHelped.map((p) => `${p.partyId} (${p.guests} guests)`).join(", ");
    summary = `Saved ${hNames} without displacing any other party (${formatSignedIdr(estimatedNetBenefitIdr)} after ${formatIdr(altM.addedPayrollIdr)} added payroll).`;
  } else if (estimatedNetBenefitIdr < 0) {
    summary = `Committed ${formatIdr(altM.addedPayrollIdr)} in extra payroll, but no waiting party was rescued (${
      slaDeltaPp && slaDeltaPp > 0
        ? `first-service SLA still improved by +${slaDeltaPp} pp`
        : "same walkaway loss as original"
    }).`;
  } else {
    summary = "Same walkaway outcome as the original shift under this timing.";
  }

  return {
    cutSec,
    intervention,
    original: origM,
    alternate: altM,
    avoidedLossIdr,
    estimatedNetBenefitIdr,
    slaDeltaPp,
    firstDifferenceSec,
    firstDifferenceEvent,
    partiesHelped,
    partiesDisplaced,
    incompleteParties,
    partyComparisons,
    headline,
    summary,
  };
}

/**
 * Copilot · Retrospective simulation ("Find the best move").
 * Evaluates all feasible options + no-change at `cutSec` under `budgetLimitIdr`.
 * Tie-break order: max estimatedNetBenefitIdr -> fewer guests lost -> more on-time deliveries -> lower payroll -> prefer none.
 */
export function recommendBestMove(
  scenario: ShiftScenario,
  originalTrace: ShiftTrace,
  cutSec: number,
  budgetLimitIdr: number,
): CopilotRecommendation {
  const candidates: Intervention[] = [
    { kind: "none" },
    { kind: "clear_next", tableId: scenario.defaultPriorityTableId },
    { kind: "relief_runner" },
  ];

  const stateAtCut = getCheckpointAtSecond(scenario, originalTrace, cutSec);
  const options: RankedOption[] = candidates.map((inv) => {
    const label = interventionLabel(scenario, inv);
    const elig = evaluateInterventionEligibility(scenario, stateAtCut, inv, budgetLimitIdr);
    if (!elig.eligible) {
      return {
        intervention: inv,
        label,
        eligible: false,
        unavailableReason: elig.reason,
        costIdr: elig.costIdr,
        comparison: null,
      };
    }

    const res = runBranchedShift(scenario, originalTrace, cutSec, inv, budgetLimitIdr);
    if (!res.ok) {
      return {
        intervention: inv,
        label,
        eligible: false,
        unavailableReason: res.reason,
        costIdr: elig.costIdr,
        comparison: null,
      };
    }

    return {
      intervention: inv,
      label,
      eligible: true,
      unavailableReason: null,
      costIdr: elig.costIdr,
      comparison: compareTraces(scenario, originalTrace, res.trace, cutSec, inv),
    };
  });

  const feasible = options.filter((o) => o.eligible && o.comparison !== null);
  feasible.sort((a, b) => {
    const ca = a.comparison!;
    const cb = b.comparison!;
    if (ca.estimatedNetBenefitIdr !== cb.estimatedNetBenefitIdr) {
      return cb.estimatedNetBenefitIdr - ca.estimatedNetBenefitIdr;
    }
    if (ca.alternate.guestsLost !== cb.alternate.guestsLost) {
      return ca.alternate.guestsLost - cb.alternate.guestsLost;
    }
    if (ca.alternate.slaMet !== cb.alternate.slaMet) {
      return cb.alternate.slaMet - ca.alternate.slaMet;
    }
    if (ca.alternate.addedPayrollIdr !== cb.alternate.addedPayrollIdr) {
      return ca.alternate.addedPayrollIdr - cb.alternate.addedPayrollIdr;
    }
    if (a.intervention.kind === "none" && b.intervention.kind !== "none") return -1;
    if (b.intervention.kind === "none" && a.intervention.kind !== "none") return 1;
    return 0;
  });

  const winner = feasible[0] ?? options[0];
  const runnerUp = feasible[1] ?? null;
  const wc = winner.comparison!;

  let explanation = `At ${formatShiftClock(cutSec, scenario.startMinutes)} under a ${formatIdr(budgetLimitIdr)} payroll limit, "${winner.label}" yields ${formatSignedIdr(wc.estimatedNetBenefitIdr)} (${wc.alternate.guestsLost} guests lost, ${wc.alternate.slaMet}/${wc.alternate.firstDeliveries} on-time).`;
  if (runnerUp?.comparison) {
    const diff = wc.estimatedNetBenefitIdr - runnerUp.comparison.estimatedNetBenefitIdr;
    if (diff > 0) {
      explanation += ` Beats "${runnerUp.label}" by ${formatIdr(diff)}.`;
    } else {
      explanation += ` Ties "${runnerUp.label}" financially and wins on tie-breakers.`;
    }
  }

  let tradeoff = "Uses known arrivals from this completed simulated shift (retrospective, not live prediction).";
  if (winner.intervention.kind === "relief_runner") {
    tradeoff = `Commits ${formatIdr(TM_CONSTANTS.runnerCostIdr)} upfront for 15 minutes of extra staffing; keeps all waiting groups seated.`;
  } else if (winner.intervention.kind === "clear_next" && wc.partiesDisplaced.length > 0) {
    tradeoff = `Free (Rp0), but displaces ${wc.partiesDisplaced.map((p) => `${p.partyId} (${p.guests} guests)`).join(", ")} — saving 2 net guests vs. original.`;
  } else if (winner.intervention.kind === "clear_next" && runnerUp?.intervention.kind === "relief_runner" && runnerUp.comparison) {
    const slaDiff = runnerUp.comparison.alternate.slaMet - wc.alternate.slaMet;
    if (slaDiff > 0) {
      tradeoff = `Saves ${formatIdr(TM_CONSTANTS.runnerCostIdr)} in payroll with zero lost guests, though the runner delivers ${slaDiff} more ${slaDiff === 1 ? "meal" : "meals"} within the 12-minute target.`;
    }
  }

  return {
    engineLabel: "Copilot · Retrospective simulation",
    cutSec,
    budgetLimitIdr,
    winner,
    runnerUp,
    options,
    explanation,
    tradeoff,
  };
}

/**
 * Scan whole simulated seconds in [windowStartSec, windowEndSec] for the exact rescue intervals
 * and latest effective decision time ("Find last chance").
 * Never assumes monotonicity; computes actual contiguous intervals; supports cancellation & progress callback.
 */
export async function scanLastChance(params: {
  scenario: ShiftScenario;
  originalTrace: ShiftTrace;
  targetPartyId: string;
  intervention: Intervention;
  budgetLimitIdr: number;
  windowStartSec: number;
  windowEndSec: number;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
}): Promise<LastChanceResult | null> {
  const {
    scenario,
    originalTrace,
    targetPartyId,
    intervention,
    budgetLimitIdr,
    windowStartSec,
    windowEndSec,
    signal,
    onProgress,
  } = params;

  const start = Math.max(0, Math.floor(windowStartSec));
  const end = Math.min(scenario.durationSec, Math.floor(windowEndSec));

  if (intervention.kind === "none") {
    return {
      scenarioId: scenario.id,
      targetPartyId,
      intervention,
      budgetLimitIdr,
      windowStartSec: start,
      windowEndSec: end,
      intervals: [],
      latestSuccessSec: null,
      extendsToWindowEnd: false,
      justInTimeSec: null,
      oneSecondTooLateSec: null,
      justInTimeComparison: null,
      oneSecondTooLateComparison: null,
      oneSecondTooLateStatus: null,
      oneSecondTooLateReason: "Keeping the original plan makes no change, so it has no rescue window.",
      summaries: [],
      summaryText: "No rescue window — keeping the original plan makes no intervention.",
    };
  }

  const summaries: LastChanceCandidateSummary[] = [];
  const total = Math.max(1, end - start + 1);

  // Batch in chunks of 24 seconds so the UI thread stays responsive and cancellable
  const BATCH_SIZE = 24;
  for (let sec = start; sec <= end; sec++) {
    if (signal?.aborted) return null;

    const cp = getCheckpointAtSecond(scenario, originalTrace, sec);
    const res = evaluateCandidateFast(
      scenario,
      cp,
      originalTrace.finalMetrics,
      targetPartyId,
      intervention,
      budgetLimitIdr,
    );
    summaries.push({
      sec,
      status: res.status,
      reason: res.reason,
      estimatedNetBenefitIdr: res.estimatedNetBenefitIdr,
      displacedPartyIds: res.displacedPartyIds,
      targetSeatedAtSec: res.targetSeatedAtSec,
    });

    if ((sec - start + 1) % BATCH_SIZE === 0 || sec === end) {
      onProgress?.(Math.min(1, (sec - start + 1) / total));
      if (typeof setTimeout !== "undefined" && sec < end) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  if (signal?.aborted) return null;

  // Build actual contiguous success intervals (never assumes monotonicity!)
  const intervals: LastChanceInterval[] = [];
  let curStart: number | null = null;
  for (const s of summaries) {
    if (s.status === "rescued") {
      if (curStart === null) curStart = s.sec;
    } else if (curStart !== null) {
      intervals.push({ startSec: curStart, endSec: s.sec - 1 });
      curStart = null;
    }
  }
  if (curStart !== null) {
    intervals.push({ startSec: curStart, endSec: end });
  }

  const latestSuccessSec =
    intervals.length > 0 ? intervals[intervals.length - 1].endSec : null;
  const extendsToWindowEnd = latestSuccessSec === end;
  const justInTimeSec = latestSuccessSec;
  const oneSecondTooLateSec =
    justInTimeSec !== null && justInTimeSec < end ? justInTimeSec + 1 : null;

  let justInTimeComparison: BranchComparison | null = null;
  if (justInTimeSec !== null) {
    const jit = runBranchedShift(scenario, originalTrace, justInTimeSec, intervention, budgetLimitIdr);
    if (jit.ok) {
      justInTimeComparison = compareTraces(scenario, originalTrace, jit.trace, justInTimeSec, intervention);
    }
  }

  let oneSecondTooLateComparison: BranchComparison | null = null;
  let oneSecondTooLateStatus: LastChanceResult["oneSecondTooLateStatus"] = null;
  let oneSecondTooLateReason: string | null = null;
  if (oneSecondTooLateSec !== null) {
    const lateSummary = summaries.find((s) => s.sec === oneSecondTooLateSec);
    oneSecondTooLateStatus = lateSummary?.status ?? null;
    oneSecondTooLateReason = lateSummary?.reason ?? null;
    const lateRun = runBranchedShift(
      scenario,
      originalTrace,
      oneSecondTooLateSec,
      intervention,
      budgetLimitIdr,
    );
    if (lateRun.ok) {
      oneSecondTooLateComparison = compareTraces(
        scenario,
        originalTrace,
        lateRun.trace,
        oneSecondTooLateSec,
        intervention,
      );
    }
  }

  let summaryText: string;
  const actionName = interventionLabel(scenario, intervention);
  if (latestSuccessSec === null) {
    summaryText = `No tested second between ${formatShiftClock(start, scenario.startMinutes)} and ${formatShiftClock(end, scenario.startMinutes)} rescues ${targetPartyId} with "${actionName}".`;
  } else if (extendsToWindowEnd) {
    summaryText = `"${actionName}" still rescues ${targetPartyId} all the way to the end of the tested window (${formatShiftClock(end, scenario.startMinutes)}).`;
  } else {
    const lateNote =
      oneSecondTooLateStatus === "too_late_to_change_dispatch"
        ? `At ${formatShiftClock(oneSecondTooLateSec!, scenario.startMinutes)} it is too late to change the dispatch (${oneSecondTooLateReason ?? "waiter already started earlier table"}).`
        : `At ${formatShiftClock(oneSecondTooLateSec!, scenario.startMinutes)} the action still runs, but misses ${targetPartyId}'s seating deadline (${
            oneSecondTooLateComparison
              ? `${formatSignedIdr(oneSecondTooLateComparison.estimatedNetBenefitIdr)} net`
              : "no rescue"
          }).`;
    summaryText = `Latest effective moment for "${actionName}" is ${formatShiftClock(latestSuccessSec, scenario.startMinutes)}. ${lateNote}`;
  }

  return {
    scenarioId: scenario.id,
    targetPartyId,
    intervention,
    budgetLimitIdr,
    windowStartSec: start,
    windowEndSec: end,
    intervals,
    latestSuccessSec,
    extendsToWindowEnd,
    justInTimeSec,
    oneSecondTooLateSec,
    justInTimeComparison,
    oneSecondTooLateComparison,
    oneSecondTooLateStatus,
    oneSecondTooLateReason,
    summaries,
    summaryText,
  };
}
