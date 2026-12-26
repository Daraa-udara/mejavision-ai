"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChefHat,
  Clock,
  Flame,
  Info,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import FloorScene from "@/components/FloorScene";
import { formatIdr } from "@/lib/economics";
import { getStatusMeta } from "@/lib/status";
import {
  ChaosSimulationController,
  type ChaosUiSnapshot,
  type ViewSide,
} from "@/lib/chaos/controller";
import type { ManagerDecisionChoice } from "@/lib/chaos/planner";
import {
  CHAOS_CONSTANTS,
  DEFAULT_SELECTION,
  buildChaosScenario,
  formatIncidentPreview,
  formatScenarioName,
  type ChaosSelection,
} from "@/lib/chaos/scenarios";
import ChaosControlsPanel from "./ChaosControlsPanel";
import CopilotDecisionPanel from "./CopilotDecisionPanel";
import RecoveryMetricsPanel from "./RecoveryMetricsPanel";
import ChaosResultsPanel from "./ChaosResultsPanel";

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

export default function ChaosArena() {
  const [selection, setSelection] = useState<ChaosSelection>(() => ({ ...DEFAULT_SELECTION }));
  const [budgetLimitIdr, setBudgetLimitIdr] = useState<number>(CHAOS_CONSTANTS.defaultBudgetIdr);
  const [seed, setSeed] = useState<number>(CHAOS_CONSTANTS.defaultSeed);
  const [activeSide, setActiveSide] = useState<ViewSide>("response");
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>("");

  // Mutable simulation controller lives strictly outside React state.
  const controllerRef = useRef<ChaosSimulationController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new ChaosSimulationController(
      buildChaosScenario(DEFAULT_SELECTION, CHAOS_CONSTANTS.defaultBudgetIdr, CHAOS_CONSTANTS.defaultSeed),
    );
  }

  const [snapshot, setSnapshot] = useState<ChaosUiSnapshot>(() =>
    controllerRef.current!.getSnapshot(),
  );

  // Sync Refs for rAF loop
  const autoPausedByHiddenRef = useRef(false);
  const announcedBoundaryRef = useRef<{ kitchen: boolean; staff: boolean }>({
    kitchen: false,
    staff: false,
  });

  // Reset boundary announcement tracker on new run
  const resetBoundaryFlags = useCallback(() => {
    announcedBoundaryRef.current = { kitchen: false, staff: false };
  }, []);

  // Configure Ready scenario immediately whenever user edits incidents, budget, or seed in Ready phase
  const applyReadyConfig = useCallback(
    (nextSel: ChaosSelection, nextBudget: number, nextSeed: number) => {
      const ctrl = controllerRef.current!;
      const scenario = buildChaosScenario(nextSel, nextBudget, nextSeed);
      const nextSnap = ctrl.configureReady(scenario);
      setSnapshot(nextSnap);
      setDecisionError(null);
      setActiveSide("response");
      resetBoundaryFlags();
    },
    [resetBoundaryFlags],
  );

  const handleChangeSelection = useCallback(
    (next: ChaosSelection) => {
      setSelection(next);
      applyReadyConfig(next, budgetLimitIdr, seed);
    },
    [applyReadyConfig, budgetLimitIdr, seed],
  );

  const handleChangeBudget = useCallback(
    (limitIdr: number) => {
      setBudgetLimitIdr(limitIdr);
      applyReadyConfig(selection, limitIdr, seed);
    },
    [applyReadyConfig, selection, seed],
  );

  const handleNewSeedInReady = useCallback(() => {
    const nextSeed = seed + 1;
    setSeed(nextSeed);
    applyReadyConfig(selection, budgetLimitIdr, nextSeed);
    setLiveAnnouncement(`Switched to simulation seed #${nextSeed}.`);
  }, [applyReadyConfig, budgetLimitIdr, seed, selection]);

  const handleInject = useCallback(() => {
    const ctrl = controllerRef.current!;
    const scenario = buildChaosScenario(selection, budgetLimitIdr, seed);
    const res = ctrl.injectChaos(scenario);
    if (!res.ok) {
      setDecisionError(res.error ?? "Unable to inject crisis.");
      return;
    }
    setDecisionError(null);
    setActiveSide("response");
    resetBoundaryFlags();
    const nextSnap = ctrl.getSnapshot();
    setSnapshot(nextSnap);
    setLiveAnnouncement(
      `${formatScenarioName(selection)} injected at 19:00. ${formatIncidentPreview(selection)}. Review MejaVision Copilot plan to continue.`,
    );
  }, [budgetLimitIdr, resetBoundaryFlags, seed, selection]);

  const submitDecision = useCallback(
    (kind: "approved" | "modified" | "rejected", customChoice?: ManagerDecisionChoice) => {
      const ctrl = controllerRef.current!;
      const token = ctrl.getSnapshot().plan?.decisionToken ?? "";
      const res = ctrl.submitDecision(token, kind, customChoice);
      if (!res.ok) {
        setDecisionError(res.error ?? "Unable to apply decision.");
        return;
      }
      setDecisionError(null);
      setActiveSide(kind === "rejected" ? "standard" : "response");
      resetBoundaryFlags();
      const nextSnap = ctrl.getSnapshot();
      setSnapshot(nextSnap);
      const label =
        kind === "approved"
          ? "Recommended recovery plan approved."
          : kind === "modified"
            ? "Modified recovery plan approved."
            : "Recovery plan rejected. Running standard manual service.";
      setLiveAnnouncement(`${label} Simulation running from 19:00 to 20:00.`);
    },
    [resetBoundaryFlags],
  );

  const handleApprove = useCallback(() => submitDecision("approved"), [submitDecision]);
  const handleModifyConfirm = useCallback(
    (choice: ManagerDecisionChoice) => submitDecision("modified", choice),
    [submitDecision],
  );
  const handleReject = useCallback(() => submitDecision("rejected"), [submitDecision]);

  const handleTogglePause = useCallback(() => {
    const ctrl = controllerRef.current!;
    const phase = ctrl.getPhase();
    if (phase === "running") {
      autoPausedByHiddenRef.current = false;
      setSnapshot(ctrl.pause());
      setLiveAnnouncement("Simulation paused.");
    } else if (phase === "paused") {
      autoPausedByHiddenRef.current = false;
      setSnapshot(ctrl.resume());
      setLiveAnnouncement("Simulation resumed.");
    }
  }, []);

  const handleSkip = useCallback(() => {
    const ctrl = controllerRef.current!;
    autoPausedByHiddenRef.current = false;
    const nextSnap = ctrl.skipToResults();
    setSnapshot(nextSnap);
    if (nextSnap.comparison) {
      setLiveAnnouncement(`Simulation finished at 20:00. ${nextSnap.comparison.headline}.`);
    }
  }, []);

  const handleRestartToReady = useCallback(() => {
    autoPausedByHiddenRef.current = false;
    applyReadyConfig(selection, budgetLimitIdr, seed);
    setLiveAnnouncement("Simulation reset to 19:00 setup.");
  }, [applyReadyConfig, budgetLimitIdr, seed, selection]);

  const handleRetrySameDecision = useCallback(() => {
    const ctrl = controllerRef.current!;
    autoPausedByHiddenRef.current = false;
    const res = ctrl.retrySameCrisis();
    if (res.ok) {
      setDecisionError(null);
      setActiveSide("response");
      resetBoundaryFlags();
      setSnapshot(ctrl.getSnapshot());
      setLiveAnnouncement("Restored exact same crisis at 19:00. Choose a different decision.");
    }
  }, [resetBoundaryFlags]);

  const handleNewSeedAfterRun = useCallback(() => {
    const nextSeed = seed + 1;
    setSeed(nextSeed);
    autoPausedByHiddenRef.current = false;
    applyReadyConfig(selection, budgetLimitIdr, nextSeed);
    setLiveAnnouncement(`New crisis ready with seed #${nextSeed}.`);
  }, [applyReadyConfig, budgetLimitIdr, seed, selection]);

  // Lockstep 120x fixed-timestep animation loop (3600 sim seconds in 30 real seconds)
  useEffect(() => {
    if (snapshot.phase !== "running") return;

    const ctrl = controllerRef.current!;
    let rafId = 0;
    let lastTs = performance.now();
    let lastRenderTs = lastTs;
    let simSecCarry = 0;
    let cancelled = false;

    const onVisibilityChange = () => {
      if (document.hidden && ctrl.getPhase() === "running") {
        autoPausedByHiddenRef.current = true;
        setSnapshot(ctrl.pause());
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const frame = (now: number) => {
      if (cancelled || ctrl.getPhase() !== "running") return;

      const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      simSecCarry += dtSec * CHAOS_CONSTANTS.defaultSpeed;

      const wholeSecs = Math.floor(simSecCarry);
      if (wholeSecs > 0) {
        simSecCarry -= wholeSecs;
        const prevElapsed = ctrl.getSnapshot().elapsedSec;
        const nextSnap = ctrl.advanceSeconds(wholeSecs);

        // Announce discrete scheduled milestones once
        if (
          !announcedBoundaryRef.current.kitchen &&
          nextSnap.scenario.selection.kitchen_overload &&
          prevElapsed < CHAOS_CONSTANTS.kitchenHoldEndSec &&
          nextSnap.elapsedSec >= CHAOS_CONSTANTS.kitchenHoldEndSec
        ) {
          announcedBoundaryRef.current.kitchen = true;
          setLiveAnnouncement("19:15: Kitchen resumed cooking queued tickets.");
        }
        if (
          !announcedBoundaryRef.current.staff &&
          prevElapsed < CHAOS_CONSTANTS.staffShortageEndSec &&
          nextSnap.elapsedSec >= CHAOS_CONSTANTS.staffShortageEndSec
        ) {
          announcedBoundaryRef.current.staff = true;
          if (nextSnap.scenario.selection.staff_shortage || nextSnap.decisionChoice?.useReliefRunner) {
            setLiveAnnouncement("19:30: Staffing returned to normal schedule.");
          }
        }

        const hitEnd = nextSnap.phase === "completed";
        if (hitEnd || now - lastRenderTs >= 90) {
          lastRenderTs = now;
          setSnapshot(nextSnap);
          if (hitEnd && nextSnap.comparison) {
            setLiveAnnouncement(`Simulation finished at 20:00. ${nextSnap.comparison.headline}.`);
            return;
          }
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [snapshot.phase]);

  // Resume cleanly if the browser tab was auto-paused by visibilitychange
  useEffect(() => {
    const onVisibilityReturn = () => {
      const ctrl = controllerRef.current;
      if (!document.hidden && autoPausedByHiddenRef.current && ctrl?.getPhase() === "paused") {
        autoPausedByHiddenRef.current = false;
        setSnapshot(ctrl.resume());
      }
    };
    document.addEventListener("visibilitychange", onVisibilityReturn);
    return () => document.removeEventListener("visibilitychange", onVisibilityReturn);
  }, []);

  const activeWorld = activeSide === "standard" ? snapshot.standard : snapshot.response;
  const inspectedTable = selectedTableId ? activeWorld.inspectById[selectedTableId] ?? null : null;

  const visibleHighlights = useMemo(() => {
    return snapshot.highlights
      .filter((h) => h.side === "both" || h.side === activeSide)
      .slice(0, 3);
  }, [snapshot.highlights, activeSide]);

  const activeIncidentPreview = formatIncidentPreview(snapshot.scenario.selection);

  return (
    <div className="mx-auto max-w-[1340px] px-4 py-4 sm:px-6 sm:py-5">
      {/* Screen-reader announcements (phase transitions, decisions, milestones, outcome ONLY) */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Compact Top Lead Header */}
      <header className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2 md:hidden">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulation · No live operations affected
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#18181B] sm:text-[28px]">
            Can you save the dinner rush?
          </h1>
          <p className="mt-0.5 text-sm text-[#4E4844]">
            Choose a crisis. Decide how to respond. Watch one hour of service in 30 seconds.
          </p>
        </div>

        {/* Phase Indicator Breadcrumb */}
        <ol
          className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold"
          aria-label="Simulation steps"
        >
          {(
            [
              { key: "ready", label: "1. Crisis" },
              { key: "decision", label: "2. Decision" },
              { key: "running", label: "3. Recovery" },
              { key: "completed", label: "4. Results" },
            ] as const
          ).map((step) => {
            const current =
              snapshot.phase === step.key ||
              (snapshot.phase === "paused" && step.key === "running");
            return (
              <li
                key={step.key}
                className={`rounded-full border px-2.5 py-1 ${
                  current
                    ? "border-[#18181B] bg-[#18181B] text-white"
                    : "border-[#DFDAD2] bg-white text-[#6E6761]"
                }`}
              >
                {step.label}
              </li>
            );
          })}
        </ol>
      </header>

      {/* Main Two-Column Arena (keeps floor + decision/CTA visible together at 1366x768) */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_395px] xl:grid-cols-[minmax(0,1fr)_415px]">
        {/* LEFT: Interactive Floor Scene + Status Strip + Table Inspector + Highlights */}
        <section className="flex min-w-0 flex-col gap-3" aria-label="Simulated restaurant floor">
          <div className="overflow-hidden rounded-2xl border border-[#DFDAD2] bg-white">
            {/* Floor Status Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE7] bg-[#FAF9F7] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-white">
                  <Clock className="h-3.5 w-3.5 text-[#EA580C]" />
                  {snapshot.clockLabel}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2 py-1 text-xs font-semibold text-[#262321]">
                  <Users className="h-3.5 w-3.5 text-[#6E6761]" />
                  <span>
                    {activeWorld.waiters.active}{" "}
                    {activeWorld.waiters.active === 1 ? "waiter" : "waiters"}
                    {activeWorld.waiters.relief > 0 ? " (+1 runner)" : ""}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2 py-1 font-mono text-xs font-semibold text-[#262321]">
                  Door queue: {activeWorld.metrics.partiesStillWaiting}
                </span>
              </div>

              {/* View Side Badge / Switcher (available in Recovery & Results) */}
              {snapshot.phase === "running" ||
              snapshot.phase === "paused" ||
              snapshot.phase === "completed" ? (
                <div className="inline-flex rounded-lg border border-[#DFDAD2] bg-white p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setActiveSide("response")}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      activeSide === "response"
                        ? "bg-[#18181B] text-white"
                        : "text-[#4E4844] hover:text-[#18181B]"
                    }`}
                  >
                    Your response
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSide("standard")}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      activeSide === "standard"
                        ? "bg-[#18181B] text-white"
                        : "text-[#4E4844] hover:text-[#18181B]"
                    }`}
                  >
                    Standard
                  </button>
                </div>
              ) : (
                <span className="text-[11px] font-medium text-[#6E6761]">
                  8-table dinner service · click any table to inspect
                </span>
              )}
            </div>

            {/* Active Incident / Timed Countdown Strip */}
            {(snapshot.phase === "decision" ||
              snapshot.kitchenHoldRemainingSec > 0 ||
              snapshot.staffShortageRemainingSec > 0 ||
              snapshot.reliefRunnerRemainingSec > 0) && (
              <div className="flex flex-wrap items-center gap-2 border-b border-[#EFECE7] bg-[#FFF4EC]/65 px-3.5 py-2 text-xs">
                {snapshot.phase === "decision" && (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412]">
                    <Flame className="h-3.5 w-3.5 text-[#EA580C]" />
                    <span>Injected at 19:00: {activeIncidentPreview}</span>
                  </span>
                )}

                {snapshot.kitchenHoldRemainingSec > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-red-900">
                    <ChefHat className="h-3 w-3" />
                    Kitchen hold {formatCountdown(snapshot.kitchenHoldRemainingSec)} ({activeWorld.kitchenOrders} queued)
                  </span>
                )}

                {snapshot.staffShortageRemainingSec > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900">
                    <AlertTriangle className="h-3 w-3" />
                    Staff shortage {formatCountdown(snapshot.staffShortageRemainingSec)}
                  </span>
                )}

                {snapshot.reliefRunnerRemainingSec > 0 && activeSide === "response" && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-900">
                    <ShieldCheck className="h-3 w-3" />
                    Relief runner {formatCountdown(snapshot.reliefRunnerRemainingSec)}
                  </span>
                )}
              </div>
            )}

            {/* Single Animated Illustrated Café Floor (scroll-safe on narrow mobile viewports) */}
            <div className="w-full overflow-x-auto bg-[#D9D4CC]/40">
              <FloorScene
                tables={activeWorld.tables}
                scene={activeWorld.scene}
                queueDepth={activeWorld.metrics.partiesStillWaiting}
                aiMode={activeWorld.aiMode}
                selected={selectedTableId}
                onTable={(id) => setSelectedTableId((cur) => (cur === id ? null : id))}
              />
            </div>

            {/* Compact Floor Legend + Mobile Scroll Hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE7] bg-[#FAF9F7] px-3.5 py-2 text-[11px] text-[#4E4844]">
              <div className="flex flex-wrap items-center gap-3">
                {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY", "LOW_YIELD"] as const).map(
                  (st) => {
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
                  },
                )}
              </div>
              <span className="text-[10.5px] text-[#6E6761] sm:hidden">
                Swipe floor horizontally · tap any table
              </span>
            </div>
          </div>

          {/* Inline Table Inspector (opens on click of any table) */}
          {inspectedTable && (
            <div className="rounded-2xl border border-[#18181B]/25 bg-white px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-bold text-[#18181B]">
                      {inspectedTable.name}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-0.5 text-[11px] font-semibold text-[#18181B]"
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: getStatusMeta(inspectedTable.status).hex }}
                      />
                      {inspectedTable.statusLabel}
                    </span>
                    <span className="font-mono text-xs text-[#4E4844]">
                      {inspectedTable.guests}/{inspectedTable.seats} seats · {inspectedTable.timerText}
                    </span>
                    {inspectedTable.billIdr !== null && (
                      <span className="font-mono text-xs font-semibold text-[#18181B]">
                        Bill: {formatIdr(inspectedTable.billIdr)}
                      </span>
                    )}
                    {inspectedTable.priorityActive && (
                      <span className="rounded-full bg-[#FFF4EC] px-2 py-0.5 text-[10.5px] font-bold text-[#EA580C]">
                        Priority kitchen ticket
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#4E4844]">
                    Stage: <strong className="text-[#18181B]">{inspectedTable.stageText}</strong>
                    {inspectedTable.actionNote ? ` — ${inspectedTable.actionNote}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTableId(null)}
                  aria-label="Close table details"
                  className="rounded-lg p-1 text-[#6E6761] hover:bg-[#F6F6F4] hover:text-[#18181B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Compact Latest Highlights Strip (max 3 items, never scrolls or pushes controls) */}
          {visibleHighlights.length > 0 && (
            <div className="rounded-2xl border border-[#DFDAD2] bg-white px-3.5 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6761]">
                  <Info className="h-3 w-3" />
                  Latest floor events ({activeSide === "response" ? "Your response" : "Standard service"})
                </span>
                <span className="font-mono text-[10.5px] text-[#6E6761]">
                  Modeled estimates · 1 simulated hour
                </span>
              </div>
              <ul className="space-y-1 text-xs">
                {visibleHighlights.map((ev) => (
                  <li key={ev.id} className="flex items-baseline justify-between gap-2">
                    <span
                      className={`truncate ${
                        ev.tone === "alert"
                          ? "font-semibold text-red-800"
                          : ev.tone === "good"
                            ? "font-medium text-emerald-800"
                            : ev.tone === "warn"
                              ? "font-medium text-amber-800"
                              : "text-[#262321]"
                      }`}
                    >
                      {ev.text}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[#6E6761]">{ev.clock}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* RIGHT: Phase-Specific Controls / Decision / Recovery / Results */}
        <aside className="min-w-0" aria-label="Chaos Mode controls and outcomes">
          {snapshot.phase === "ready" && (
            <ChaosControlsPanel
              selection={selection}
              budgetLimitIdr={budgetLimitIdr}
              seed={seed}
              onChangeSelection={handleChangeSelection}
              onChangeBudget={handleChangeBudget}
              onNewSeed={handleNewSeedInReady}
              onInject={handleInject}
            />
          )}

          {snapshot.phase === "decision" && snapshot.plan && (
            <CopilotDecisionPanel
              key={snapshot.plan.decisionToken}
              plan={snapshot.plan}
              decisionError={decisionError}
              onApprove={handleApprove}
              onModifyConfirm={handleModifyConfirm}
              onReject={handleReject}
            />
          )}

          {(snapshot.phase === "running" || snapshot.phase === "paused") && (
            <RecoveryMetricsPanel
              snapshot={snapshot}
              activeSide={activeSide}
              onSelectSide={setActiveSide}
              onTogglePause={handleTogglePause}
              onSkip={handleSkip}
              onRestart={handleRestartToReady}
            />
          )}

          {snapshot.phase === "completed" && (
            <ChaosResultsPanel
              snapshot={snapshot}
              onRetryDecision={handleRetrySameDecision}
              onNewCrisis={handleRestartToReady}
              onNewSeed={handleNewSeedAfterRun}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
