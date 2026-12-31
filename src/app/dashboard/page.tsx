"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  Film,
  HelpCircle,
  LayoutGrid,
  ListChecks,
  ShieldCheck,
  Table2,
  Users,
} from "lucide-react";
import AgentCopilotPanel from "@/components/AgentCopilotPanel";
import AuditLedger from "@/components/AuditLedger";
import CashflowSupervisorPanel from "@/components/CashflowSupervisorPanel";
import FloorTelemetry from "@/components/FloorTelemetry";
import KpiStrip from "@/components/KpiStrip";
import SimulationBoard, { SimulationAnalytics } from "@/components/SimulationBoard";
import SlaAlerts from "@/components/SlaAlerts";
import ConfirmTransitionModal from "@/components/dashboard/ConfirmTransitionModal";
import {
  DashboardAgentProvider,
  useDashboardAgent,
} from "@/components/dashboard/DashboardAgentContext";
import GuidedTaskBanner from "@/components/dashboard/GuidedTaskBanner";
import OnboardingModal from "@/components/dashboard/OnboardingModal";
import TableDetailCard from "@/components/dashboard/TableDetailCard";
import {
  buildPriorityQueue,
  deriveOperationalSummary,
  describeResetConsequence,
  describeSourceBadge,
  describeSourceTransition,
  loadOnboardingPreference,
  saveOnboardingPreference,
  type CameraConnectionStatus,
  type TransitionConsequence,
} from "@/lib/dashboard/uxHelpers";
import { floorEngine } from "@/lib/floorEngine";
import { RUSH_PRESET_LABEL } from "@/lib/simulation";
import type { SourceMode, TableState } from "@/lib/types";
import { useFloorStore } from "@/store/useFloorStore";

const VisionMonitor = dynamic(() => import("@/components/VisionMonitor"), {
  ssr: false,
  loading: () => (
    <div className="grid aspect-video place-items-center rounded-xl border border-black/10 bg-[#18181B] text-sm text-zinc-300">
      Loading camera engine…
    </div>
  ),
});

const SOURCE_OPTIONS: { id: SourceMode; label: string; shortLabel: string; icon: typeof LayoutGrid }[] = [
  { id: "sim", label: "Simulation", shortLabel: "Simulation", icon: LayoutGrid },
  { id: "demo", label: "Recorded CCTV", shortLabel: "Recorded CCTV", icon: Film },
  { id: "webcam", label: "Camera", shortLabel: "Camera", icon: Camera },
];

type RightTab = "priorities" | "ai" | "tables";
type MobileView = "priorities" | "floor" | "ai" | "tables";
type SecondaryTab = "financials" | "policy" | "audit";

function CommandCenterContent() {
  const source = useFloorStore((s) => s.source);
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const simRunning = useFloorStore((s) => s.sim.running);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const eventsCount = useFloorStore((s) => s.events.length);
  const turnsCount = useFloorStore((s) => s.turns.length);
  const revenueIdr = useFloorStore((s) => s.kpis.revenueIdr);
  const alerts = useFloorStore((s) => s.alerts);
  const visionModelStatus = useFloorStore((s) => s.vision.modelStatus);

  const {
    pending,
    decisions,
    hasRunAudit,
    hasCompletedDecision,
    invalidateForSessionChange,
    prefillTableReview,
  } = useDashboardAgent();

  const [rightTab, setRightTab] = useState<RightTab>("priorities");
  const [mobileView, setMobileView] = useState<MobileView>("priorities");
  const [secondaryTab, setSecondaryTab] = useState<SecondaryTab>("financials");
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraConnectionStatus>("disconnected");
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showGuidedTour, setShowGuidedTour] = useState(false);
  const [pendingTransition, setPendingTransition] = useState<{
    consequence: TransitionConsequence;
    onConfirm: () => void;
  } | null>(null);

  const startButtonRef = useRef<HTMLButtonElement | null>(null);
  const onboardingCheckedRef = useRef(false);

  const openPendingCount = useMemo(
    () => pending.filter((p) => !decisions[p.toolUseId]).length,
    [pending, decisions],
  );

  const hasSessionData =
    eventsCount > 0 ||
    turnsCount > 0 ||
    revenueIdr > 0 ||
    alerts.some((a) => a.status === "open" || a.status === "dispatched");

  // First-visit onboarding check: never interrupt an active running shift or session with existing work.
  useEffect(() => {
    if (onboardingCheckedRef.current) return;
    onboardingCheckedRef.current = true;
    const saved = loadOnboardingPreference();
    if (saved?.dismissed || saved?.completedTask) return;
    const st = useFloorStore.getState();
    const activeWork = st.sim.running || st.events.length > 0 || st.kpis.revenueIdr > 0;
    if (!activeWork) {
      setShowOnboarding(true);
    }
  }, []);

  // Keep selectedTableId valid if tables list changes (e.g. switching sources).
  useEffect(() => {
    if (selectedTableId && !tables.some((t) => t.id === selectedTableId)) {
      setSelectedTableId(null);
    }
  }, [tables, selectedTableId]);

  const sourceBadge = useMemo(
    () =>
      describeSourceBadge({
        source,
        simRunning,
        cameraStatus,
        visionModelStatus,
        tableCount: tables.length,
      }),
    [source, simRunning, cameraStatus, visionModelStatus, tables.length],
  );

  const summary = useMemo(
    () =>
      deriveOperationalSummary({
        tables,
        clock,
        settings,
        queueDepth,
        source,
        pendingApprovals: openPendingCount,
        alerts,
      }),
    [tables, clock, settings, queueDepth, source, openPendingCount, alerts],
  );

  const priorityQueue = useMemo(
    () =>
      buildPriorityQueue({
        tables,
        clock,
        settings,
        queueDepth,
        source,
        alerts,
      }),
    [tables, clock, settings, queueDepth, source, alerts],
  );

  const selectedTable = useMemo(
    () => (selectedTableId ? tables.find((t) => t.id === selectedTableId) ?? null : null),
    [tables, selectedTableId],
  );

  const requestSourceSwitch = useCallback(
    (nextSource: SourceMode) => {
      if (nextSource === source) return;
      const consequence = describeSourceTransition({
        from: source,
        to: nextSource,
        simRunning,
        hasSessionData,
        pendingApprovalsCount: openPendingCount,
      });

      const commit = () => {
        setSelectedTableId(null);
        invalidateForSessionChange(
          openPendingCount > 0
            ? "Switched source — previous AI approvals were cleared for the new session."
            : undefined,
        );
        floorEngine.setSource(nextSource);
        setPendingTransition(null);
      };

      if (consequence.requiresConfirmation) {
        setPendingTransition({ consequence, onConfirm: commit });
      } else {
        commit();
      }
    },
    [source, simRunning, hasSessionData, openPendingCount, invalidateForSessionChange],
  );

  const requestSimReset = useCallback(() => {
    const scenarioLabel = RUSH_PRESET_LABEL[settings.rush.preset];
    const consequence = describeResetConsequence({
      simRunning,
      hasSessionData,
      pendingApprovalsCount: openPendingCount,
      scenarioLabel,
    });

    const commit = () => {
      setSelectedTableId(null);
      invalidateForSessionChange(
        openPendingCount > 0
          ? "Shift reset — previous AI approvals were cleared for the fresh shift."
          : undefined,
      );
      floorEngine.resetSim();
      setPendingTransition(null);
    };

    if (consequence.requiresConfirmation) {
      setPendingTransition({ consequence, onConfirm: commit });
    } else {
      commit();
    }
  }, [settings.rush.preset, simRunning, hasSessionData, openPendingCount, invalidateForSessionChange]);

  const handleOnboardingSelect = useCallback(
    (choice: SourceMode, startGuide: boolean) => {
      saveOnboardingPreference({
        dismissed: true,
        completedTask: false,
        preferredSource: choice,
        updatedAt: Date.now(),
      });
      setShowOnboarding(false);
      if (choice !== source) {
        setSelectedTableId(null);
        floorEngine.setSource(choice);
      }
      if (startGuide && choice === "sim") {
        setShowGuidedTour(true);
      }
    },
    [source],
  );

  const handleOnboardingSkip = useCallback(() => {
    saveOnboardingPreference({
      dismissed: true,
      completedTask: false,
      updatedAt: Date.now(),
    });
    setShowOnboarding(false);
  }, []);

  const handleDismissGuide = useCallback(() => {
    saveOnboardingPreference({
      dismissed: true,
      completedTask: hasCompletedDecision,
      preferredSource: source,
      updatedAt: Date.now(),
    });
    setShowGuidedTour(false);
  }, [hasCompletedDecision, source]);

  const handleSelectTable = useCallback((id: string | null) => {
    setSelectedTableId(id);
    if (id) {
      setRightTab("priorities");
    }
  }, []);

  const handleAskAiForTable = useCallback(
    (table: TableState, diagnosis: string) => {
      prefillTableReview(table.name, diagnosis);
      setRightTab("ai");
      setMobileView("ai");
      // Close mobile sheet cleanly so user sees the AI Copilot input immediately.
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        setSelectedTableId(null);
      }
    },
    [prefillTableReview],
  );

  const openAiPanel = useCallback(() => {
    setRightTab("ai");
    setMobileView("ai");
  }, []);

  const toneBadgeClass =
    sourceBadge.tone === "live"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : sourceBadge.tone === "warning"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : sourceBadge.tone === "recorded"
          ? "border-sky-300 bg-sky-50 text-sky-900"
          : "border-zinc-300 bg-zinc-100 text-zinc-900";

  const toneDotClass =
    sourceBadge.tone === "live"
      ? "bg-emerald-600"
      : sourceBadge.tone === "warning"
        ? "bg-amber-600"
        : sourceBadge.tone === "recorded"
          ? "bg-sky-600"
          : "bg-zinc-600";

  return (
    <div className="mx-auto max-w-[1600px] space-y-3 px-3 py-3 sm:px-4 sm:py-4">
      {/* 1. Compact Operational Header: Source, Connection/Playback State, Switch Source, Help */}
      <header className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-black/[0.08] bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="font-display text-base font-bold tracking-tight text-[#18181B] sm:text-lg">
            Operations Command Center
          </h1>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${toneBadgeClass}`}
            title={sourceBadge.detailText}
          >
            <span className={`h-2 w-2 rounded-full ${toneDotClass}`} aria-hidden />
            <span>{sourceBadge.sourceLabel}</span>
            <span className="opacity-60">·</span>
            <span>{sourceBadge.stateLabel}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Data source"
            className="flex flex-wrap items-center gap-0.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-0.5"
          >
            {SOURCE_OPTIONS.map(({ id, label, icon: Icon }) => {
              const active = source === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => requestSourceSwitch(id)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#18181B] text-white shadow-xs"
                      : "text-zinc-600 hover:bg-white/70 hover:text-zinc-950"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowOnboarding(true)}
            className="btn-ghost min-h-[34px] !px-2.5 text-xs"
            aria-label="Open setup guide and help"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#EA580C]" />
            <span>Help</span>
          </button>
        </div>

        <p className="w-full text-[11px] text-zinc-500">{sourceBadge.detailText}</p>
      </header>

      {/* Optional single-task walkthrough (never auto-executes) */}
      {showGuidedTour && (
        <GuidedTaskBanner
          source={source}
          simRunning={simRunning}
          topIssue={priorityQueue[0] ?? null}
          pendingCount={openPendingCount}
          hasCompletedDecision={hasCompletedDecision}
          hasRunAudit={hasRunAudit}
          onSelectTable={(id) => {
            handleSelectTable(id);
            setMobileView("priorities");
          }}
          onOpenAiTab={openAiPanel}
          onFocusStart={() => {
            setMobileView("floor");
            startButtonRef.current?.focus();
          }}
          onDismiss={handleDismissGuide}
        />
      )}

      {/* 2. Focused Operational Summary Strip (4 calm scannable shift counts) */}
      <section aria-label="Operational summary" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setRightTab("priorities");
            setMobileView("priorities");
          }}
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
            summary.urgentCount > 0
              ? "border-red-300 bg-red-50/80 hover:border-red-400"
              : summary.attentionCount > 0
                ? "border-amber-300 bg-amber-50/75 hover:border-amber-400"
                : "border-black/[0.08] bg-white hover:border-black/20"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-zinc-600">Needs attention</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span
                className={`font-mono text-xl font-bold tabular-nums ${
                  summary.urgentCount > 0
                    ? "text-red-700"
                    : summary.attentionCount > 0
                      ? "text-amber-800"
                      : "text-zinc-900"
                }`}
              >
                {summary.attentionCount}
              </span>
              <span className="truncate text-[11px] text-zinc-600">
                {summary.urgentCount > 0
                  ? `${summary.urgentCount} urgent`
                  : summary.dirtyCount > 0
                    ? `${summary.dirtyCount} dirty`
                    : summary.lowYieldCount > 0
                      ? `${summary.lowYieldCount} low spend`
                      : "all on track"}
              </span>
            </div>
          </div>
          <AlertTriangle
            className={`h-4.5 w-4.5 shrink-0 ${
              summary.urgentCount > 0
                ? "text-red-600"
                : summary.attentionCount > 0
                  ? "text-amber-600"
                  : "text-zinc-400"
            }`}
          />
        </button>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-zinc-600">Seated waiting</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="font-mono text-xl font-bold tabular-nums text-zinc-900">
                {summary.seatedWaitingGuests}
              </span>
              <span className="truncate text-[11px] text-zinc-600">
                {summary.seatedWaitingTables === 0
                  ? "guests for food"
                  : `guests · ${summary.seatedWaitingTables} table${summary.seatedWaitingTables === 1 ? "" : "s"}`}
              </span>
            </div>
          </div>
          <Clock className="h-4.5 w-4.5 shrink-0 text-zinc-400" />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-zinc-600">Door queue</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              {summary.doorQueueParties === null ? (
                <span className="text-xs font-semibold text-zinc-600">Unknown · no door camera</span>
              ) : (
                <>
                  <span className="font-mono text-xl font-bold tabular-nums text-zinc-900">
                    {summary.doorQueueParties}
                  </span>
                  <span className="truncate text-[11px] text-zinc-600">
                    {summary.doorQueueParties === 1 ? "party waiting" : "parties waiting"}
                  </span>
                </>
              )}
            </div>
          </div>
          <Users className="h-4.5 w-4.5 shrink-0 text-zinc-400" />
        </div>

        <button
          type="button"
          onClick={openAiPanel}
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
            openPendingCount > 0
              ? "border-amber-400 bg-amber-50 hover:border-amber-500"
              : "border-black/[0.08] bg-white hover:border-[#EA580C]/60"
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-zinc-600">AI approvals</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span
                className={`font-mono text-xl font-bold tabular-nums ${
                  openPendingCount > 0 ? "text-amber-900" : "text-zinc-900"
                }`}
              >
                {openPendingCount}
              </span>
              <span className="truncate text-[11px] text-zinc-600">
                {openPendingCount > 0 ? "waiting for review" : "open AI Copilot"}
              </span>
            </div>
          </div>
          <Bot className={`h-4.5 w-4.5 shrink-0 ${openPendingCount > 0 ? "text-amber-700" : "text-[#EA580C]"}`} />
        </button>
      </section>

      {/* Mobile & Tablet Segmented View Switcher (< lg) */}
      <nav
        aria-label="Dashboard views"
        className="grid grid-cols-[1.28fr_0.82fr_0.75fr_1.15fr] gap-1 rounded-xl border border-black/[0.08] bg-white p-1 lg:hidden"
      >
        {(
          [
            { id: "priorities", label: "Priorities", badge: summary.attentionCount },
            { id: "floor", label: "Floor", badge: 0 },
            { id: "ai", label: "AI", badge: openPendingCount },
            { id: "tables", label: "All tables", badge: 0 },
          ] as const
        ).map((tab) => {
          const active = mobileView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMobileView(tab.id);
                if (tab.id !== "floor") setRightTab(tab.id);
              }}
              aria-pressed={active}
              className={`flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[11.5px] font-semibold transition sm:px-2 sm:text-xs ${
                active ? "bg-[#18181B] text-white" : "text-zinc-600 hover:bg-[#F6F6F4]"
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${
                    active ? "bg-[#EA580C] text-white" : "bg-amber-200 text-amber-950"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* 3. Main Split Workspace: Floor Plan / Camera (Left) + Priorities & AI Rail (Right) */}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.92fr)]">
        {/* Left column stays mounted across mobile tab switches so streams/simulations never restart */}
        <section
          aria-label={source === "sim" ? "Restaurant floor plan" : "Camera monitoring feed"}
          className={`panel p-3.5 sm:p-4 ${mobileView === "floor" ? "block" : "hidden lg:block"}`}
        >
          {source === "sim" ? (
            <SimulationBoard
              selectedTableId={selectedTableId}
              onSelectTable={handleSelectTable}
              onRequestReset={requestSimReset}
              startButtonRef={startButtonRef}
            />
          ) : (
            <VisionMonitor
              mode={source}
              onCameraStatusChange={setCameraStatus}
              hideEmbeddedAlerts={true}
            />
          )}
        </section>

        {/* Right Operations & AI Rail */}
        <section
          aria-label="Priorities, AI approvals, and table list"
          className={`panel flex flex-col p-3.5 sm:p-4 ${mobileView === "floor" ? "hidden lg:flex" : "flex"}`}
        >
          {/* Desktop rail tabs */}
          <div
            role="tablist"
            aria-label="Operations panel views"
            className="mb-3 hidden grid-cols-3 gap-1 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-1 lg:grid"
          >
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "priorities"}
              onClick={() => setRightTab("priorities")}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                rightTab === "priorities"
                  ? "bg-[#18181B] text-white shadow-xs"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>Priorities</span>
              {priorityQueue.length > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${
                    rightTab === "priorities" ? "bg-[#EA580C] text-white" : "bg-red-100 text-red-800"
                  }`}
                >
                  {priorityQueue.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "ai"}
              onClick={() => setRightTab("ai")}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                rightTab === "ai"
                  ? "bg-[#18181B] text-white shadow-xs"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>AI Copilot</span>
              {openPendingCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${
                    rightTab === "ai" ? "bg-[#EA580C] text-white" : "bg-amber-300 text-amber-950"
                  }`}
                >
                  {openPendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "tables"}
              onClick={() => setRightTab("tables")}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                rightTab === "tables"
                  ? "bg-[#18181B] text-white shadow-xs"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>All tables</span>
            </button>
          </div>

          {/* Tab 1: Priorities + Selected Table Detail (desktop inline) */}
          <div className={rightTab === "priorities" ? "space-y-3" : "hidden"}>
            {source !== "sim" && (
              <SlaAlerts
                compact
                selectedTableId={selectedTableId}
                onSelectTable={(id) => handleSelectTable(id)}
              />
            )}

            {/* Desktop inline table detail card when any table is selected */}
            {selectedTable && (
              <div className="hidden lg:block">
                <TableDetailCard
                  table={selectedTable}
                  onClose={() => setSelectedTableId(null)}
                  onAskAi={handleAskAiForTable}
                />
              </div>
            )}

            {/* Ranked priority queue */}
            {priorityQueue.length === 0 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-emerald-600" />
                  <div className="space-y-1.5">
                    <div className="font-semibold text-emerald-950">No urgent tables right now</div>
                    <p className="leading-relaxed text-emerald-900/90">
                      {source === "sim"
                        ? simRunning
                          ? "All tables are within service targets. New priority items appear automatically if waits or cleanups run long."
                          : "The simulated shift is paused. Press Start shift on the floor plan to see a busy service rush, or tap any table to test actions."
                        : "No service or cleanup targets have been exceeded on the active feed."}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {source === "sim" && !simRunning && (
                        <button
                          type="button"
                          onClick={() => floorEngine.setSimRunning(true)}
                          className="btn-primary min-h-[36px] px-3 text-xs"
                        >
                          Start shift
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={openAiPanel}
                        className="btn-ghost min-h-[36px] !bg-white px-3 text-xs"
                      >
                        <Bot className="h-3.5 w-3.5 text-[#EA580C]" />
                        Open AI Copilot
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span className="font-semibold uppercase tracking-wide text-zinc-700">
                    Ranked by urgency · tap a table for actions
                  </span>
                  <span>{priorityQueue.length} item{priorityQueue.length === 1 ? "" : "s"}</span>
                </div>

                <ul className="space-y-2 lg:max-h-[460px] lg:overflow-y-auto lg:pr-0.5">
                  {priorityQueue.map((item) => {
                    const isSelected = selectedTableId === item.tableId;
                    const borderTone =
                      item.severity === "urgent"
                        ? "border-red-300 bg-red-50/75"
                        : item.severity === "attention"
                          ? "border-amber-300 bg-amber-50/65"
                          : "border-zinc-200 bg-[#F6F6F4]/70";
                    return (
                      <li key={item.tableId}>
                        <button
                          type="button"
                          onClick={() => handleSelectTable(item.tableId)}
                          aria-pressed={isSelected}
                          className={`w-full rounded-xl border p-3 text-left transition ${borderTone} ${
                            isSelected ? "ring-2 ring-[#18181B]" : "hover:border-zinc-400"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  item.severity === "urgent"
                                    ? "bg-red-600"
                                    : item.severity === "attention"
                                      ? "bg-amber-600"
                                      : "bg-zinc-500"
                                }`}
                                aria-hidden
                              />
                              <span className="font-display text-xs font-bold text-zinc-950">
                                {item.tableName}
                              </span>
                              <span className="text-[11px] font-medium text-zinc-600">
                                · Zone {item.zone}
                              </span>
                            </div>
                            <span className="inline-flex items-center gap-1 font-mono text-xs font-bold tabular-nums text-zinc-900">
                              {item.timerText}
                              <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                            </span>
                          </div>
                          <p className="mt-1 text-xs font-medium leading-snug text-zinc-900">
                            {item.diagnosis}
                          </p>
                          <p className="mt-1 text-[11px] text-zinc-600">{item.suggestedNextStep}</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Quick AI callout inside Priorities so AI assistance is always visible on the first screen */}
            <div className="rounded-xl border border-zinc-200 bg-[#F6F6F4] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                    <Bot className="h-3.5 w-3.5 text-[#EA580C]" />
                    <span>
                      {openPendingCount > 0
                        ? `${openPendingCount} AI approval${openPendingCount === 1 ? "" : "s"} waiting for your review`
                        : "Need a recovery or upsell plan?"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-600">
                    {openPendingCount > 0
                      ? "Review proposed cost and effect before approving or rejecting."
                      : "AI Copilot inspects timers, bills, and staff capacity, then pauses before vouchers or staff moves."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openAiPanel}
                  className="btn-primary min-h-[36px] shrink-0 px-3 text-xs"
                >
                  {openPendingCount > 0 ? "Review approvals" : "Open AI Copilot"}
                </button>
              </div>
            </div>
          </div>

          {/* Tab 2: AI Copilot (kept mounted inside provider so nothing is lost on tab switch) */}
          <div className={rightTab === "ai" ? "block" : "hidden"}>
            <AgentCopilotPanel embedded />
          </div>

          {/* Tab 3: All Tables (stable fixed order) */}
          <div className={rightTab === "tables" ? "block" : "hidden"}>
            <FloorTelemetry
              layout="side"
              embedded
              selectedTableId={selectedTableId}
              onSelectTable={(id) => handleSelectTable(id)}
            />
          </div>
        </section>
      </div>

      {/* 4. Secondary On-Demand Details (Financial KPIs, A/B Comparison, Policy, Audit Ledger) */}
      <section
        aria-label="Financials, policy, and audit history"
        className="rounded-2xl border border-black/[0.08] bg-white p-3.5 sm:p-4"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3">
          <div role="tablist" aria-label="Secondary operational details" className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "financials", label: "Financials & Comparison" },
                { id: "policy", label: "Cashflow Policy" },
                { id: "audit", label: "Audit & Ledger" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={secondaryTab === t.id}
                onClick={() => setSecondaryTab(t.id)}
                className={`min-h-[34px] rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  secondaryTab === t.id
                    ? "bg-[#18181B] text-white"
                    : "bg-[#F6F6F4] text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            {source === "sim"
              ? "Figures below are simulated estimates (not recorded till revenue)."
              : "Amounts shown are estimates unless linked to a live POS."}
          </span>
        </div>

        {secondaryTab === "financials" && (
          <div className="space-y-3">
            <KpiStrip />
            {source === "sim" && <SimulationAnalytics />}
          </div>
        )}

        {secondaryTab === "policy" && <CashflowSupervisorPanel />}

        {secondaryTab === "audit" && <AuditLedger />}
      </section>

      {/* Mobile & Tablet Accessible Table Detail Sheet (< lg) */}
      {selectedTable && (
        <div className="lg:hidden">
          <TableDetailCard
            table={selectedTable}
            asSheet
            onClose={() => setSelectedTableId(null)}
            onAskAi={handleAskAiForTable}
          />
        </div>
      )}

      {/* First-visit / Help Onboarding Choice */}
      {showOnboarding && (
        <OnboardingModal onSelect={handleOnboardingSelect} onSkip={handleOnboardingSkip} />
      )}

      {/* Destructive Source Switch / Reset Confirmation */}
      {pendingTransition && (
        <ConfirmTransitionModal
          transition={pendingTransition.consequence}
          onCancel={() => setPendingTransition(null)}
          onConfirm={pendingTransition.onConfirm}
        />
      )}
    </div>
  );
}

export default function CommandCenterPage() {
  return (
    <DashboardAgentProvider>
      <CommandCenterContent />
    </DashboardAgentProvider>
  );
}
