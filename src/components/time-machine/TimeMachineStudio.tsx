"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Clock,
  Compass,
  History,
  Rewind,
  Users,
} from "lucide-react";
import FloorScene from "@/components/FloorScene";
import { formatIdr } from "@/lib/economics";
import { getStatusMeta } from "@/lib/status";
import {
  compareTraces,
  recommendBestMove,
  scanLastChance,
} from "@/lib/timeMachine/analysis";
import {
  getCheckpointAtSecond,
  runBranchedShift,
  runOriginalShift,
} from "@/lib/timeMachine/engine";
import {
  SCENARIO_LIST,
  TIME_MACHINE_SCENARIOS,
  formatShiftClock,
  formatShiftClockShort,
} from "@/lib/timeMachine/scenarios";
import {
  loadSavedComparisons,
  removeSavedComparison,
  saveComparisonRecipe,
} from "@/lib/timeMachine/storage";
import {
  TM_CONSTANTS,
  type BranchComparison,
  type CopilotRecommendation,
  type Intervention,
  type LastChanceResult,
  type SavedComparisonRecipe,
  type ShiftScenarioId,
  type ShiftTrace,
} from "@/lib/timeMachine/types";
import DecisionPanel from "./DecisionPanel";
import OutcomeComparisonCard from "./OutcomeComparisonCard";
import { adaptTimeMachineFloor } from "./TimeMachineFloorAdapter";
import TimelineScrubber from "./TimelineScrubber";

type StudioStage = "incident" | "rewinding" | "decision" | "compared";

const NUMBER_WORDS: Record<number, string> = {
  1: "One guest",
  2: "Two guests",
  3: "Three guests",
  4: "Four guests",
  5: "Five guests",
  6: "Six guests",
};

function formatGuestsLead(n: number): string {
  return NUMBER_WORDS[n] ?? `${n} guests`;
}

export default function TimeMachineStudio() {
  // Cache immutable original traces by scenario ID
  const originalCacheRef = useRef<Partial<Record<ShiftScenarioId, ShiftTrace>>>({});
  const getOriginalTrace = useCallback((id: ShiftScenarioId): ShiftTrace => {
    if (!originalCacheRef.current[id]) {
      originalCacheRef.current[id] = runOriginalShift(TIME_MACHINE_SCENARIOS[id]);
    }
    return originalCacheRef.current[id]!;
  }, []);

  const [scenarioId, setScenarioId] = useState<ShiftScenarioId>("friday-missed-four-top");
  const scenario = TIME_MACHINE_SCENARIOS[scenarioId];
  const originalTrace = useMemo(() => getOriginalTrace(scenarioId), [getOriginalTrace, scenarioId]);

  // First relevant walkaway in the completed original trace (19:32:01 on Friday/Saturday)
  const featuredIncident = useMemo(() => {
    return (
      originalTrace.events.find(
        (e) =>
          (e.kind === "DOOR_WALKAWAY" || e.kind === "SEATED_WALKAWAY") &&
          e.partyId === scenario.featuredTargetPartyId,
      ) ??
      originalTrace.events.find(
        (e) => e.kind === "DOOR_WALKAWAY" || e.kind === "SEATED_WALKAWAY",
      ) ??
      null
    );
  }, [originalTrace, scenario.featuredTargetPartyId]);

  const incidentSec = featuredIncident?.sec ?? 32 * 60 + 1;
  const incidentParty = featuredIncident?.partyId
    ? originalTrace.parties[featuredIncident.partyId]
    : originalTrace.parties[scenario.featuredTargetPartyId];

  const [stage, setStage] = useState<StudioStage>("incident");
  const [cursorSec, setCursorSec] = useState<number>(incidentSec);
  const [cutSec, setCutSec] = useState<number>(scenario.defaultCutSec);
  const [budgetLimitIdr, setBudgetLimitIdr] = useState<number>(TM_CONSTANTS.defaultBudgetIdr);
  const [selectedIntervention, setSelectedIntervention] = useState<Intervention>({
    kind: "clear_next",
    tableId: scenario.defaultPriorityTableId,
  });
  const [recommendation, setRecommendation] = useState<CopilotRecommendation | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const [alternateTrace, setAlternateTrace] = useState<ShiftTrace | null>(null);
  const [comparison, setComparison] = useState<BranchComparison | null>(null);
  const [mobileTimelineView, setMobileTimelineView] = useState<"alternate" | "original">("alternate");
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(scenario.featuredTargetPartyId);
  const [exploreExpanded, setExploreExpanded] = useState(false);

  // Playback state
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<30 | 60 | 120>(60);
  const autoPauseAtRef = useRef<number | null>(null);

  // Last-chance scan state & cache
  const [lastChance, setLastChance] = useState<LastChanceResult | null>(null);
  const [scanningLastChance, setScanningLastChance] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanCacheRef = useRef<Map<string, LastChanceResult>>(new Map());

  // Saved local comparison recipes (client-only after mount for zero SSR hydration mismatch)
  const [savedRecipes, setSavedRecipes] = useState<SavedComparisonRecipe[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  useEffect(() => {
    setSavedRecipes(loadSavedComparisons());
  }, []);

  const cancelActiveScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanningLastChance(false);
  }, []);

  // Switch scenario cleanly
  const loadScenario = useCallback(
    (nextId: ShiftScenarioId, targetStage: StudioStage = "incident") => {
      cancelActiveScan();
      setPlaying(false);
      autoPauseAtRef.current = null;

      const nextScenario = TIME_MACHINE_SCENARIOS[nextId];
      const nextOrig = getOriginalTrace(nextId);
      const nextInc =
        nextOrig.events.find(
          (e) =>
            (e.kind === "DOOR_WALKAWAY" || e.kind === "SEATED_WALKAWAY") &&
            e.partyId === nextScenario.featuredTargetPartyId,
        ) ?? null;

      setScenarioId(nextId);
      setStage(targetStage);
      setCursorSec(targetStage === "decision" ? nextScenario.defaultCutSec : nextInc?.sec ?? nextScenario.defaultCutSec);
      setCutSec(nextScenario.defaultCutSec);
      setSelectedIntervention({
        kind: "clear_next",
        tableId: nextScenario.defaultPriorityTableId,
      });
      setRecommendation(null);
      setDecisionError(null);
      setAlternateTrace(null);
      setComparison(null);
      setLastChance(null);
      setSelectedPartyId(nextScenario.featuredTargetPartyId);
      setLiveAnnouncement(`Loaded ${nextScenario.title}.`);
    },
    [cancelActiveScan, getOriginalTrace],
  );

  // Smooth ~1s animated reverse rewind through stored states (instant on prefers-reduced-motion)
  const handleRewindToDecision = useCallback(() => {
    cancelActiveScan();
    setPlaying(false);
    autoPauseAtRef.current = null;
    const target = scenario.defaultCutSec;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || cursorSec <= target) {
      setCursorSec(target);
      setCutSec(target);
      setStage("decision");
      setRecommendation(null);
      setDecisionError(null);
      setLiveAnnouncement(
        `Rewound to ${formatShiftClock(target, scenario.startMinutes)}. Choose one decision to rewrite history.`,
      );
      return;
    }

    setStage("rewinding");
    const fromSec = cursorSec;
    const startTs = performance.now();
    const durationMs = 1000;
    let rafId = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      const nextSec = Math.round(fromSec - (fromSec - target) * eased);
      setCursorSec(nextSec);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setCursorSec(target);
        setCutSec(target);
        setStage("decision");
        setRecommendation(null);
        setDecisionError(null);
        setLiveAnnouncement(
          `Rewound to ${formatShiftClock(target, scenario.startMinutes)}. Choose one decision to rewrite history.`,
        );
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [cancelActiveScan, cursorSec, scenario.defaultCutSec, scenario.startMinutes]);

  // Move cursor (and update decision cut second when in decision stage)
  const handleSeek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(scenario.durationSec, Math.floor(sec)));
      setPlaying(false);
      autoPauseAtRef.current = null;
      setCursorSec(clamped);
      if (stage === "decision") {
        setCutSec(clamped);
        setRecommendation(null);
        setDecisionError(null);
      }
    },
    [scenario.durationSec, stage],
  );

  // Copilot · Retrospective simulation ("Find the best move")
  const handleFindBestMove = useCallback(() => {
    const rec = recommendBestMove(scenario, originalTrace, cutSec, budgetLimitIdr);
    setRecommendation(rec);
    setSelectedIntervention(rec.winner.intervention);
    setDecisionError(null);
    setLiveAnnouncement(
      `Copilot recommends ${rec.winner.label}: ${rec.explanation}`,
    );
  }, [budgetLimitIdr, cutSec, originalTrace, scenario]);

  // Confirm decision ("Rewrite history")
  const executeBranch = useCallback(
    (
      branchCutSec: number,
      intervention: Intervention,
      budget: number,
      autoReplay: boolean,
    ) => {
      cancelActiveScan();
      const res = runBranchedShift(scenario, originalTrace, branchCutSec, intervention, budget);
      if (!res.ok) {
        setDecisionError(res.reason);
        return;
      }

      const cmp = compareTraces(scenario, originalTrace, res.trace, branchCutSec, intervention);
      setDecisionError(null);
      setCutSec(branchCutSec);
      setSelectedIntervention(intervention);
      setAlternateTrace(res.trace);
      setComparison(cmp);
      setStage("compared");
      setMobileTimelineView("alternate");
      setExploreExpanded(true);

      // Keep cached last-chance scan if same scenario/party/intervention/budget, else clear
      const cacheKey = `${scenario.id}|${selectedPartyId ?? scenario.featuredTargetPartyId}|${intervention.kind}|${intervention.tableId ?? ""}|${budget}`;
      setLastChance(scanCacheRef.current.get(cacheKey) ?? null);

      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (autoReplay && !reducedMotion) {
        setCursorSec(branchCutSec);
        setSpeed(60);
        // Replay decisive 4–5 minutes (e.g. 19:28 -> 19:33:15) then pause cleanly
        autoPauseAtRef.current = Math.min(scenario.durationSec, Math.max(branchCutSec + 315, incidentSec + 75));
        setPlaying(true);
      } else {
        autoPauseAtRef.current = null;
        setPlaying(false);
        setCursorSec(Math.min(scenario.durationSec, Math.max(branchCutSec + 315, incidentSec + 75)));
      }

      setLiveAnnouncement(`History rewritten at ${formatShiftClock(branchCutSec, scenario.startMinutes)}. ${cmp.headline}.`);
    },
    [cancelActiveScan, incidentSec, originalTrace, scenario, selectedPartyId],
  );

  // Playhead loop (fixed integer second stepping, pauses when tab hidden)
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;

    const onVisibility = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", onVisibility);

    const frame = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      carry += dtSec * speed;
      const whole = Math.floor(carry);
      if (whole > 0) {
        carry -= whole;
        setCursorSec((cur) => {
          const stopAt = autoPauseAtRef.current ?? scenario.durationSec;
          const next = Math.min(stopAt, cur + whole);
          if (next >= stopAt) {
            autoPauseAtRef.current = null;
            setPlaying(false);
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [playing, scenario.durationSec, speed]);

  // Run Find Last Chance scan (cancellable + cached)
  const handleRunLastChance = useCallback(async () => {
    if (!comparison) return;
    const targetParty = selectedPartyId ?? scenario.featuredTargetPartyId;
    const cacheKey = `${scenario.id}|${targetParty}|${comparison.intervention.kind}|${comparison.intervention.tableId ?? ""}|${budgetLimitIdr}`;
    const cached = scanCacheRef.current.get(cacheKey);
    if (cached) {
      setLastChance(cached);
      return;
    }

    cancelActiveScan();
    const ac = new AbortController();
    scanAbortRef.current = ac;
    setScanningLastChance(true);
    setScanProgress(0);

    const targetOrigWalk = originalTrace.parties[targetParty]?.walkedAtSec;
    const windowStartSec =
      targetParty === scenario.featuredTargetPartyId
        ? TM_CONSTANTS.featuredScanStartSec
        : Math.max(0, (targetOrigWalk ?? 32 * 60) - 240);
    const windowEndSec =
      targetParty === scenario.featuredTargetPartyId
        ? TM_CONSTANTS.featuredScanEndSec
        : Math.max(windowStartSec, (targetOrigWalk ?? 32 * 60) - 1);

    const result = await scanLastChance({
      scenario,
      originalTrace,
      targetPartyId: targetParty,
      intervention: comparison.intervention,
      budgetLimitIdr,
      windowStartSec,
      windowEndSec,
      signal: ac.signal,
      onProgress: (p) => setScanProgress(p),
    });

    if (ac.signal.aborted || !result) return;
    scanCacheRef.current.set(cacheKey, result);
    setLastChance(result);
    setScanningLastChance(false);
    setLiveAnnouncement(result.summaryText);
  }, [budgetLimitIdr, cancelActiveScan, comparison, originalTrace, scenario, selectedPartyId]);

  useEffect(() => {
    return () => scanAbortRef.current?.abort();
  }, []);

  // Reconstruct checkpoints at current playhead second
  const origCheckpoint = useMemo(
    () => getCheckpointAtSecond(scenario, originalTrace, cursorSec),
    [cursorSec, originalTrace, scenario],
  );
  const altCheckpoint = useMemo(
    () => (alternateTrace ? getCheckpointAtSecond(scenario, alternateTrace, cursorSec) : null),
    [alternateTrace, cursorSec, scenario],
  );

  const origFloor = useMemo(
    () => adaptTimeMachineFloor(origCheckpoint, selectedPartyId),
    [origCheckpoint, selectedPartyId],
  );
  const altFloor = useMemo(
    () => (altCheckpoint ? adaptTimeMachineFloor(altCheckpoint, selectedPartyId) : null),
    [altCheckpoint, selectedPartyId],
  );

  // Recent events up to cursorSec
  const recentEvents = useMemo(() => {
    const src = alternateTrace ?? originalTrace;
    return src.events.filter((e) => e.sec <= cursorSec).slice(-4).reverse();
  }, [alternateTrace, cursorSec, originalTrace]);

  const handleSaveRecipe = (name: string) => {
    if (!comparison) return;
    const saved = saveComparisonRecipe({
      name,
      scenarioId: scenario.id,
      cutSec: comparison.cutSec,
      intervention: comparison.intervention,
      budgetLimitIdr,
    });
    if (saved) {
      setSavedRecipes(loadSavedComparisons());
      setLiveAnnouncement(`Saved local comparison "${saved.name}".`);
    }
  };

  const handleLoadRecipe = (recipe: SavedComparisonRecipe) => {
    const sc = TIME_MACHINE_SCENARIOS[recipe.scenarioId];
    const orig = getOriginalTrace(recipe.scenarioId);
    setScenarioId(recipe.scenarioId);
    setBudgetLimitIdr(recipe.budgetLimitIdr);
    const res = runBranchedShift(sc, orig, recipe.cutSec, recipe.intervention, recipe.budgetLimitIdr);
    if (!res.ok) return;
    const cmp = compareTraces(sc, orig, res.trace, recipe.cutSec, recipe.intervention);
    setCutSec(recipe.cutSec);
    setSelectedIntervention(recipe.intervention);
    setAlternateTrace(res.trace);
    setComparison(cmp);
    setStage("compared");
    setCursorSec(sc.durationSec);
    setExploreExpanded(true);
    setLiveAnnouncement(`Reopened saved comparison "${recipe.name}".`);
  };

  const handleDeleteRecipe = (id: string) => {
    setSavedRecipes(removeSavedComparison(id));
  };

  const cutMinutesBack = Math.max(1, Math.round((incidentSec - scenario.defaultCutSec) / 60));

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6 sm:py-5">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Header Row + Compact Shift Picker */}
      <header className="mb-4 flex flex-col gap-2.5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2 md:hidden">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulated shift · Original vs. What if
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#18181B] sm:text-[28px]">
            {incidentParty
              ? `${formatGuestsLead(incidentParty.guests)} walked out. Could you have kept them?`
              : "Rewind a shift. Change one decision."}
          </h1>
          <p className="mt-0.5 text-sm text-[#4E4844]">
            Go back {cutMinutesBack === 4 ? "four" : cutMinutesBack} minutes, change one decision
            and see who gets a table.
          </p>
        </div>

        {/* Compact Shift Picker */}
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#DFDAD2] bg-white p-1"
          role="group"
          aria-label="Choose simulated shift"
        >
          {SCENARIO_LIST.map((sc) => {
            const active = sc.id === scenarioId;
            return (
              <button
                key={sc.id}
                type="button"
                aria-pressed={active}
                onClick={() => loadScenario(sc.id, "incident")}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  active ? "bg-[#18181B] text-white" : "text-[#4E4844] hover:text-[#18181B]"
                }`}
              >
                {sc.id === "friday-missed-four-top"
                  ? "Friday · Missed four-top"
                  : "Saturday · More time"}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Arena: Floor(s) + Timeline Left, Stage Action/Decision/Outcome Right */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_395px] xl:grid-cols-[minmax(0,1fr)_415px]">
        {/* LEFT COLUMN: Café Floor(s) + Door Queue Inspector + Synchronized Timeline */}
        <section className="flex min-w-0 flex-col gap-3" aria-label="Simulated shift floor and timeline">
          {/* Narrow-screen Original / Your decision switch when compared */}
          {stage === "compared" && altCheckpoint && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DFDAD2] bg-white px-3 py-2 xl:hidden">
              <div className="inline-flex rounded-lg border border-[#DFDAD2] bg-[#F6F6F4] p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setMobileTimelineView("alternate")}
                  className={`min-h-[34px] rounded-md px-2.5 py-1 ${
                    mobileTimelineView === "alternate"
                      ? "bg-[#EA580C] text-white"
                      : "text-[#4E4844]"
                  }`}
                >
                  Your decision
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTimelineView("original")}
                  className={`min-h-[34px] rounded-md px-2.5 py-1 ${
                    mobileTimelineView === "original"
                      ? "bg-[#18181B] text-white"
                      : "text-[#4E4844]"
                  }`}
                >
                  Original shift
                </button>
              </div>
              <span className="font-mono text-xs font-bold text-[#18181B]">
                {formatShiftClock(cursorSec, scenario.startMinutes)}
              </span>
            </div>
          )}

          {/* Synchronized Dual Café on xl when compared; Single Café otherwise */}
          <div
            className={`grid grid-cols-1 gap-3 ${
              stage === "compared" && altCheckpoint ? "xl:grid-cols-2" : ""
            }`}
          >
            {/* ORIGINAL SHIFT FLOOR */}
            <div
              className={`overflow-hidden rounded-2xl border border-[#DFDAD2] bg-white ${
                stage === "compared" && altCheckpoint && mobileTimelineView !== "original"
                  ? "hidden xl:block"
                  : "block"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE7] bg-[#FAF9F7] px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-white">
                    <Clock className="h-3 w-3 text-[#EA580C]" />
                    {formatShiftClock(cursorSec, scenario.startMinutes)}
                  </span>
                  <span className="font-display text-xs font-bold text-[#18181B]">
                    Original shift
                  </span>
                </div>
                <span className="font-mono text-[11px] font-semibold text-[#4E4844]">
                  {origCheckpoint.waiters.length}w · Lost {formatIdr(origCheckpoint.metrics.lostSalesIdr)}
                </span>
              </div>

              <div className="w-full overflow-x-auto bg-[#D9D4CC]/40">
                <FloorScene
                  tables={origFloor.sceneTables}
                  scene={origFloor.scene}
                  queueDepth={origCheckpoint.queue.length}
                  aiMode={false}
                  selected={origFloor.highlightedTableId}
                  onTable={(tid) => {
                    const tb = origCheckpoint.tables.find((t) => t.id === tid);
                    if (tb?.partyId) setSelectedPartyId(tb.partyId);
                  }}
                />
              </div>

              {/* Door Queue Strip (shows size, wait, and compatible table sizes) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE7] bg-[#FAF9F7] px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#4E4844]">
                    <Users className="h-3 w-3" />
                    Door ({origCheckpoint.queue.length}):
                  </span>
                  {origCheckpoint.queue.length === 0 ? (
                    <span className="text-[#6E6761]">No parties waiting</span>
                  ) : (
                    origCheckpoint.queue.map((q) => {
                      const waitedSec = Math.max(0, cursorSec - q.arrivedAtSec);
                      const minSeats = q.guests <= 2 ? "2+" : q.guests <= 4 ? "4+" : "6";
                      return (
                        <button
                          key={q.partyId}
                          type="button"
                          onClick={() => setSelectedPartyId(q.partyId)}
                          className={`rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                            selectedPartyId === q.partyId
                              ? "border-[#18181B] bg-[#18181B] text-white"
                              : "border-[#DFDAD2] bg-white text-[#262321]"
                          }`}
                        >
                          {q.partyId}: {q.guests}g · {Math.floor(waitedSec / 60)}m{waitedSec % 60}s (needs {minSeats} seats)
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* YOUR DECISION FLOOR (What-if branch) */}
            {stage === "compared" && altCheckpoint && altFloor && (
              <div
                className={`overflow-hidden rounded-2xl border-2 border-[#EA580C]/45 bg-white ${
                  mobileTimelineView !== "alternate" ? "hidden xl:block" : "block"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE7] bg-[#FFF4EC]/70 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#EA580C] px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-white">
                      <Clock className="h-3 w-3" />
                      {formatShiftClock(cursorSec, scenario.startMinutes)}
                    </span>
                    <span className="font-display text-xs font-bold text-[#9A3412]">
                      Your decision (What if)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[#9A3412]">
                    {altCheckpoint.waiters.length}w · Lost {formatIdr(altCheckpoint.metrics.lostSalesIdr)}
                    {altCheckpoint.metrics.addedPayrollIdr > 0
                      ? ` · +${formatIdr(altCheckpoint.metrics.addedPayrollIdr)}`
                      : ""}
                  </span>
                </div>

                <div className="w-full overflow-x-auto bg-[#D9D4CC]/40">
                  <FloorScene
                    tables={altFloor.sceneTables}
                    scene={altFloor.scene}
                    queueDepth={altCheckpoint.queue.length}
                    aiMode={false}
                    selected={altFloor.highlightedTableId}
                    onTable={(tid) => {
                      const tb = altCheckpoint.tables.find((t) => t.id === tid);
                      if (tb?.partyId) setSelectedPartyId(tb.partyId);
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE7] bg-[#FAF9F7] px-3 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#4E4844]">
                      <Users className="h-3 w-3" />
                      Door ({altCheckpoint.queue.length}):
                    </span>
                    {altCheckpoint.queue.length === 0 ? (
                      <span className="text-[#6E6761]">No parties waiting</span>
                    ) : (
                      altCheckpoint.queue.map((q) => {
                        const waitedSec = Math.max(0, cursorSec - q.arrivedAtSec);
                        return (
                          <button
                            key={q.partyId}
                            type="button"
                            onClick={() => setSelectedPartyId(q.partyId)}
                            className={`rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                              selectedPartyId === q.partyId
                                ? "border-[#EA580C] bg-[#EA580C] text-white"
                                : "border-[#DFDAD2] bg-white text-[#262321]"
                            }`}
                          >
                            {q.partyId}: {q.guests}g · {Math.floor(waitedSec / 60)}m{waitedSec % 60}s
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Synchronized Timeline Scrubber (visible when exploring, deciding, or comparing) */}
          {(exploreExpanded || stage !== "incident") && (
            <TimelineScrubber
              scenario={scenario}
              originalTrace={originalTrace}
              alternateTrace={alternateTrace}
              comparison={comparison}
              lastChance={lastChance}
              cursorSec={cursorSec}
              playing={playing}
              speed={speed}
              onSeek={handleSeek}
              onTogglePlay={() => {
                autoPauseAtRef.current = null;
                setPlaying((p) => !p);
              }}
              onChangeSpeed={setSpeed}
              onJumpFirstDiff={() => {
                if (comparison?.firstDifferenceSec !== null && comparison?.firstDifferenceSec !== undefined) {
                  handleSeek(comparison.firstDifferenceSec);
                }
              }}
              onJumpEnd={() => handleSeek(scenario.durationSec)}
            />
          )}

          {/* Compact Floor Legend + Active Events at Cursor */}
          <div className="rounded-2xl border border-[#DFDAD2] bg-white px-3.5 py-2.5 text-xs">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#4E4844]">
                {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY"] as const).map((st) => {
                  const meta = getStatusMeta(st);
                  return (
                    <span key={st} className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: meta.hex }}
                        aria-hidden
                      />
                      <span>{meta.label}</span>
                    </span>
                  );
                })}
              </div>
              <span className="font-mono text-[10.5px] text-[#6E6761]">
                Events through {formatShiftClock(cursorSec, scenario.startMinutes)}
              </span>
            </div>
            <ul className="space-y-1 text-[11.5px]">
              {recentEvents.map((ev) => (
                <li key={ev.seq} className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[#262321]">{ev.summary}</span>
                  <span className="shrink-0 font-mono text-[10.5px] text-[#6E6761]">
                    {formatShiftClock(ev.sec, scenario.startMinutes)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* RIGHT COLUMN: Stage-Specific Incident / Decision / Outcome Panel */}
        <aside className="min-w-0" aria-label="Time Machine incident and decision controls">
          {/* STAGE 1: INCIDENT (Opening Screen) */}
          {(stage === "incident" || stage === "rewinding") && (
            <div className="flex flex-col gap-3 rounded-2xl border-2 border-red-200 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.08em] text-red-700">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Recorded Incident · {formatShiftClock(incidentSec, scenario.startMinutes)}
                  </span>
                  <h2 className="mt-1 font-display text-lg font-bold text-[#18181B]">
                    {scenario.title}
                  </h2>
                </div>
                {incidentParty && (
                  <div className="shrink-0 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5 text-right">
                    <div className="text-[9.5px] font-bold uppercase text-red-800">Est. lost</div>
                    <div className="font-mono text-sm font-bold text-red-900">
                      {formatIdr(incidentParty.lostIdr)}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3 text-xs leading-relaxed text-[#262321]">
                <p>
                  At{" "}
                  <strong className="font-mono">
                    {formatShiftClock(incidentSec, scenario.startMinutes)}
                  </strong>
                  , party <strong className="font-mono">{incidentParty?.partyId ?? "P04"}</strong> (
                  {incidentParty?.guests ?? 4} guests) gave up after waiting 20 minutes at the door.
                </p>
                <p className="text-[#4E4844]">
                  Earlier tables <strong>Meja 2</strong> and <strong>Meja 4</strong> only have{" "}
                  <strong>2 seats</strong> each — they could not fit a party of four.{" "}
                  <strong>Meja 5</strong> (4 seats) is still being cleared by W1 and won’t be clean
                  until <strong className="font-mono">19:33:00</strong>.
                </p>
              </div>

              {/* Primary Rewind CTA */}
              <button
                type="button"
                disabled={stage === "rewinding"}
                onClick={handleRewindToDecision}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#C2410C] disabled:opacity-70"
              >
                <Rewind className="h-4 w-4" />
                <span>
                  {stage === "rewinding"
                    ? `Rewinding to ${formatShiftClockShort(scenario.defaultCutSec, scenario.startMinutes)}…`
                    : `Rewind to ${formatShiftClockShort(scenario.defaultCutSec, scenario.startMinutes)}`}
                </span>
              </button>

              {/* Secondary unobtrusive Explore Full Shift button */}
              <button
                type="button"
                onClick={() => setExploreExpanded((v) => !v)}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs font-semibold text-[#262321] hover:border-[#6E6761]"
              >
                <Compass className="h-3.5 w-3.5 text-[#6E6761]" />
                <span>{exploreExpanded ? "Hide 90-min timeline" : "Explore full shift"}</span>
              </button>

              {/* Reopen saved local comparisons if any exist */}
              {savedRecipes.length > 0 && (
                <div className="border-t border-[#EFECE7] pt-2.5 text-xs">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6761]">
                    <History className="h-3 w-3" />
                    Reopen saved local comparison
                  </div>
                  <div className="space-y-1">
                    {savedRecipes.slice(0, 3).map((rec) => (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => handleLoadRecipe(rec)}
                        className="flex w-full items-center justify-between rounded-lg border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#18181B] hover:border-[#EA580C]"
                      >
                        <span className="truncate">{rec.name}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-[#6E6761]">
                          {formatShiftClock(rec.cutSec)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 2: DECISION AT EVIDENCE POINT (e.g. 19:28:00) */}
          {stage === "decision" && (
            <DecisionPanel
              scenario={scenario}
              checkpointAtCut={origCheckpoint}
              budgetLimitIdr={budgetLimitIdr}
              selectedIntervention={selectedIntervention}
              recommendation={recommendation}
              errorMessage={decisionError}
              onChangeBudget={(limit) => {
                setBudgetLimitIdr(limit);
                setRecommendation(null);
                setDecisionError(null);
              }}
              onSelectIntervention={(inv) => {
                setSelectedIntervention(inv);
                setDecisionError(null);
              }}
              onFindBestMove={handleFindBestMove}
              onRewriteHistory={() =>
                executeBranch(cutSec, selectedIntervention, budgetLimitIdr, true)
              }
            />
          )}

          {/* STAGE 3: COMPARED OUTCOME & FIND LAST CHANCE */}
          {stage === "compared" && comparison && (
            <OutcomeComparisonCard
              scenario={scenario}
              comparison={comparison}
              cursorSec={cursorSec}
              selectedPartyId={selectedPartyId}
              lastChance={lastChance}
              scanningLastChance={scanningLastChance}
              scanProgress={scanProgress}
              savedRecipes={savedRecipes}
              onSelectParty={(pid) => setSelectedPartyId(pid)}
              onSeek={handleSeek}
              onRunLastChance={() => void handleRunLastChance()}
              onCancelLastChance={cancelActiveScan}
              onPreviewLastChanceAt={(sec) =>
                executeBranch(sec, comparison.intervention, budgetLimitIdr, false)
              }
              onTryAnotherDecision={() => {
                cancelActiveScan();
                setPlaying(false);
                autoPauseAtRef.current = null;
                setCursorSec(cutSec);
                setAlternateTrace(null);
                setComparison(null);
                setLastChance(null);
                setStage("decision");
              }}
              onSwitchShift={() => {
                const nextId: ShiftScenarioId =
                  scenarioId === "friday-missed-four-top"
                    ? "saturday-more-time"
                    : "friday-missed-four-top";
                loadScenario(nextId, "incident");
              }}
              onSaveRecipe={handleSaveRecipe}
              onLoadRecipe={handleLoadRecipe}
              onDeleteRecipe={handleDeleteRecipe}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
