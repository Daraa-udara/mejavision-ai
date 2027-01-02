import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock, formatIdr } from "@/lib/economics";
import { LIMITS } from "@/lib/timing";
import {
  isTableLowYield,
  STATUS_META,
  tableDwellMinutes,
  tableOpportunityCostIdr,
} from "@/lib/status";
import type {
  ManualEvent,
  Settings,
  SlaAlert,
  SourceMode,
  TableState,
  VisionStats,
} from "@/lib/types";

export type CameraConnectionStatus =
  | "disconnected"
  | "starting"
  | "denied"
  | "no_zones"
  | "live"
  | "lost"
  /** Footage Report: a recorded video file is playing (never "Live"). */
  | "footage";

export type SourceStatusTone = "simulation" | "recorded" | "live" | "warning" | "neutral";

export interface SourceBadgeInfo {
  sourceLabel: string;
  stateLabel: string;
  detailText: string;
  tone: SourceStatusTone;
  isLiveStream: boolean;
}

export function describeSourceBadge(params: {
  source: SourceMode;
  simRunning: boolean;
  cameraStatus?: CameraConnectionStatus;
  visionModelStatus?: VisionStats["modelStatus"];
  tableCount: number;
}): SourceBadgeInfo {
  const { source, simRunning, cameraStatus = "disconnected", visionModelStatus, tableCount } = params;

  if (source === "sim") {
    return {
      sourceLabel: "Simulation",
      stateLabel: simRunning ? "Running" : "Paused",
      detailText: "Simulated tables, timers, and rupiah estimates. No live camera or real staff dispatch.",
      tone: "simulation",
      isLiveStream: false,
    };
  }

  if (source === "demo") {
    const modelLabel =
      visionModelStatus === "loading"
        ? "Loading detector"
        : visionModelStatus === "error"
          ? "Detector error"
          : "Analyzing clip";
    return {
      sourceLabel: "Recorded CCTV",
      stateLabel: modelLabel,
      detailText: "Recorded café video analyzed in real time on this device. Footage is not live.",
      tone: visionModelStatus === "error" ? "warning" : "recorded",
      isLiveStream: false,
    };
  }

  // Footage Report: a recording from the owner's CCTV, analysed on this device. Not live.
  if (cameraStatus === "footage") {
    return {
      sourceLabel: "Footage report",
      stateLabel: tableCount === 0 ? "Looking for tables" : "Analyzing recording",
      detailText:
        tableCount === 0
          ? "Your recording is playing. Tables are found automatically; add one by hand if none appear."
          : "Your recording is analyzed on this device. The report appears when the clip ends. Footage is not live.",
      tone: tableCount === 0 ? "warning" : "recorded",
      isLiveStream: false,
    };
  }

  // Webcam / connected camera: ONLY say "Live" when stream is genuinely active.
  if (cameraStatus === "live") {
    if (tableCount === 0) {
      return {
        sourceLabel: "Camera",
        stateLabel: "Configuring zones",
        detailText: "Camera stream active. Add or snap table zones to start monitoring.",
        tone: "warning",
        isLiveStream: false,
      };
    }
    return {
      sourceLabel: "Camera",
      stateLabel: "Live",
      detailText: "Active local camera stream analyzed on this device. Video frames stay in your browser.",
      tone: "live",
      isLiveStream: true,
    };
  }

  if (cameraStatus === "starting") {
    return {
      sourceLabel: "Camera",
      stateLabel: "Requesting permission",
      detailText: "Waiting for browser camera permission or stream connection.",
      tone: "warning",
      isLiveStream: false,
    };
  }

  if (cameraStatus === "denied") {
    return {
      sourceLabel: "Camera",
      stateLabel: "Permission denied",
      detailText: "Camera access was blocked. Allow permission in your browser, or switch to Simulation or Recorded CCTV.",
      tone: "warning",
      isLiveStream: false,
    };
  }

  if (cameraStatus === "lost") {
    return {
      sourceLabel: "Camera",
      stateLabel: "Connection lost",
      detailText: "Camera feed stopped. Reconnect or switch to another source.",
      tone: "warning",
      isLiveStream: false,
    };
  }

  if (cameraStatus === "no_zones") {
    return {
      sourceLabel: "Camera",
      stateLabel: "Needs table zones",
      detailText: "Camera connected, but no table zones are mapped yet.",
      tone: "warning",
      isLiveStream: false,
    };
  }

  return {
    sourceLabel: "Footage report",
    stateLabel: "Disconnected",
    detailText: "No video yet. Drop in a CCTV recording for a footage report, or change Input to a live camera.",
    tone: "neutral",
    isLiveStream: false,
  };
}

export interface TableActionMeta {
  event: ManualEvent;
  label: string;
  shortLabel: string;
  consequence: string;
  completedFeedback: (tableName: string) => string;
  isOverride: boolean;
}

export const TABLE_ACTION_META: Record<ManualEvent, TableActionMeta> = {
  seat: {
    event: "seat",
    label: "Mark seated",
    shortLabel: "Mark seated",
    consequence: "Records guests as seated and starts the wait timer immediately.",
    completedFeedback: (name) => `${name} marked as seated.`,
    isOverride: true,
  },
  serve: {
    event: "serve",
    label: "Mark as served",
    shortLabel: "Mark as served",
    consequence: "Records food as delivered now (manual status override — does not dispatch a waiter).",
    completedFeedback: (name) => `${name} marked as served.`,
    isOverride: true,
  },
  leave: {
    event: "leave",
    label: "Mark guests left",
    shortLabel: "Mark guests left",
    consequence: "Records the party as departed and flags the table as needing cleanup.",
    completedFeedback: (name) => `${name} marked as needing cleanup.`,
    isOverride: true,
  },
  clean: {
    event: "clean",
    label: "Mark as cleaned",
    shortLabel: "Mark as cleaned",
    consequence: "Records cleanup as complete and sets the table available (manual status override).",
    completedFeedback: (name) => `${name} marked as cleaned and available.`,
    isOverride: true,
  },
};

export function getPrimaryManualEvent(status: TableState["status"]): ManualEvent {
  if (status === "AVAILABLE") return "seat";
  if (status === "WAITING" || status === "URGENT") return "serve";
  if (status === "DINING") return "leave";
  return "clean";
}

export interface PriorityItem {
  tableId: string;
  tableName: string;
  zone: "A" | "B";
  status: TableState["status"];
  severity: "urgent" | "attention" | "watch";
  severityScore: number;
  headline: string;
  diagnosis: string;
  suggestedNextStep: string;
  uncertaintyNote: string | null;
  timerText: string;
  openAlertId: string | null;
  alertDispatched: boolean;
  isLowYield: boolean;
  oppCostIdr: number;
}

export interface OperationalSummary {
  attentionCount: number;
  urgentCount: number;
  dirtyCount: number;
  lowYieldCount: number;
  seatedWaitingGuests: number;
  seatedWaitingTables: number;
  /** `null` when the active source has no door camera (Recorded CCTV / Camera). Never conflate unknown with 0. */
  doorQueueParties: number | null;
  pendingApprovals: number;
  occupiedTables: number;
  totalTables: number;
}

function formatDurationMinutes(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec} s`;
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return rem >= 30 ? `${mins + 1} min` : `${mins} min`;
}

export function deriveOperationalSummary(params: {
  tables: TableState[];
  clock: number;
  settings: Settings;
  queueDepth: number;
  source: SourceMode;
  pendingApprovals: number;
  alerts?: SlaAlert[];
}): OperationalSummary {
  const { tables, clock, settings, queueDepth, source, pendingApprovals, alerts = [] } = params;
  const openAlertTables = new Set(
    alerts.filter((a) => a.status === "open" || a.status === "dispatched").map((a) => a.tableId),
  );

  let urgentCount = 0;
  let dirtyCount = 0;
  let lowYieldCount = 0;
  let seatedWaitingGuests = 0;
  let seatedWaitingTables = 0;
  let occupiedTables = 0;
  const attentionIds = new Set<string>();

  for (const t of tables) {
    if (t.status !== "AVAILABLE") occupiedTables++;
    if (t.status === "URGENT") {
      urgentCount++;
      attentionIds.add(t.id);
    }
    if (t.status === "DIRTY") {
      dirtyCount++;
      attentionIds.add(t.id);
    }
    if (t.status === "WAITING" || t.status === "URGENT") {
      seatedWaitingTables++;
      seatedWaitingGuests += Math.max(0, t.guests);
    }
    if (isTableLowYield(t, clock, settings, queueDepth)) {
      lowYieldCount++;
      attentionIds.add(t.id);
    }
    if (openAlertTables.has(t.id)) {
      attentionIds.add(t.id);
    }
  }

  return {
    attentionCount: attentionIds.size,
    urgentCount,
    dirtyCount,
    lowYieldCount,
    seatedWaitingGuests,
    seatedWaitingTables,
    doorQueueParties: source === "sim" ? queueDepth : null,
    pendingApprovals,
    occupiedTables,
    totalTables: tables.length,
  };
}

export function formatTableDiagnosis(
  t: TableState,
  clock: number,
  settings: Settings,
  queueDepth: number,
  source: SourceMode,
): {
  headline: string;
  diagnosis: string;
  suggestedNextStep: string;
  uncertaintyNote: string | null;
} {
  const slaMs = settings.slaSeconds * 1000;
  const slaMins = Math.max(1, Math.round(settings.slaSeconds / 60));
  const resetTargetMins = LIMITS.resetTargetMinutes;
  const timerMs = activeTimerMs(t, clock);
  const lowYield = isTableLowYield(t, clock, settings, queueDepth);
  const dwellMins = tableDwellMinutes(t, clock, settings);

  const uncertaintyNote =
    source === "sim"
      ? "Simulated floor state and rupiah figures."
      : t.posEstimated
        ? "Bill estimated from average check (no live POS connection)."
        : source === "demo"
          ? "Detected from recorded café clip."
          : null;

  if (t.status === "URGENT") {
    const overMs = Math.max(0, timerMs - slaMs);
    return {
      headline: `Waiting ${formatDurationMinutes(timerMs)}`,
      diagnosis: `${t.name} · Waiting ${formatDurationMinutes(timerMs)} · ${formatDurationMinutes(overMs)} past the ${slaMins} min service target.`,
      suggestedNextStep:
        source === "sim"
          ? "Ask AI Copilot to review kitchen priority or a recovery offer, or mark as served once food arrives."
          : "Send staff to check the order, or mark as served once food is on the table.",
      uncertaintyNote,
    };
  }

  if (t.status === "DIRTY") {
    const dirtyMins = Math.floor(timerMs / 60_000);
    const over = dirtyMins >= resetTargetMins;
    return {
      headline: over ? `Dirty ${formatDurationMinutes(timerMs)} (overdue)` : `Needs cleaning · ${formatDurationMinutes(timerMs)}`,
      diagnosis: over
        ? `${t.name} · Waiting for cleanup ${formatDurationMinutes(timerMs)} · past the ${resetTargetMins} min reset target.`
        : `${t.name} · Guests left ${formatDurationMinutes(timerMs)} ago · target reset is ${resetTargetMins} min.`,
      suggestedNextStep:
        source === "sim"
          ? "Mark as cleaned once reset, or ask AI Copilot to rebalance a runner."
          : "Send staff to reset the table, or mark as cleaned when clear.",
      uncertaintyNote,
    };
  }

  if (lowYield) {
    const oppCost = tableOpportunityCostIdr(t, clock, settings, queueDepth);
    return {
      headline: `Low spend · ${dwellMins} min seated`,
      diagnosis: `${t.name} · Seated ${dwellMins} min with ${formatIdr(t.posBillIdr)} bill (below ${formatIdr(settings.minSpendIdr)} / ${settings.maxDwellMins} min policy; est. ${formatIdr(oppCost)} opportunity cost).`,
      suggestedNextStep: "Review in AI Copilot to draft a soft upsell or friendly check-in.",
      uncertaintyNote:
        source === "sim"
          ? "Simulated POS bill and opportunity-cost estimate (not lost cash sales)."
          : "Estimated opportunity cost (not recorded lost sales).",
    };
  }

  if (t.status === "WAITING") {
    const remainingMs = Math.max(0, slaMs - timerMs);
    return {
      headline: `Waiting ${formatDurationMinutes(timerMs)}`,
      diagnosis: `${t.name} · ${t.guests} ${t.guests === 1 ? "guest" : "guests"} waiting for food · ${formatDurationMinutes(remainingMs)} left before the ${slaMins} min target.`,
      suggestedNextStep: "Monitor kitchen delivery or mark as served once food reaches the table.",
      uncertaintyNote,
    };
  }

  if (t.status === "DINING") {
    return {
      headline: `Dining · ${formatDurationMinutes(timerMs)}`,
      diagnosis: `${t.name} · ${t.guests} ${t.guests === 1 ? "guest" : "guests"} dining · current check ${formatIdr(t.posBillIdr)}.`,
      suggestedNextStep: "No action needed right now.",
      uncertaintyNote,
    };
  }

  return {
    headline: "Available",
    diagnosis: `${t.name} · Open ${t.seats}-seat table in Zone ${t.zone}.`,
    suggestedNextStep: "Ready for the next party.",
    uncertaintyNote,
  };
}

export function buildPriorityQueue(params: {
  tables: TableState[];
  clock: number;
  settings: Settings;
  queueDepth: number;
  source: SourceMode;
  alerts?: SlaAlert[];
}): PriorityItem[] {
  const { tables, clock, settings, queueDepth, source, alerts = [] } = params;
  const slaMs = settings.slaSeconds * 1000;
  const resetMs = LIMITS.resetTargetMinutes * 60_000;

  const activeAlertsByTable = new Map<string, SlaAlert>();
  for (const a of alerts) {
    if (a.status === "open" || a.status === "dispatched") {
      if (!activeAlertsByTable.has(a.tableId)) activeAlertsByTable.set(a.tableId, a);
    }
  }

  const items: PriorityItem[] = [];

  for (const t of tables) {
    const timerMs = activeTimerMs(t, clock);
    const lowYield = isTableLowYield(t, clock, settings, queueDepth);
    const oppCostIdr = lowYield ? tableOpportunityCostIdr(t, clock, settings, queueDepth) : 0;
    const alert = activeAlertsByTable.get(t.id) ?? null;

    let severity: PriorityItem["severity"] | null = null;
    let severityScore = 0;

    if (t.status === "URGENT") {
      severity = "urgent";
      severityScore = 4000 + Math.round(timerMs / 1000);
    } else if (t.status === "DIRTY" && timerMs >= resetMs) {
      severity = "urgent";
      severityScore = 3000 + Math.round(timerMs / 1000);
    } else if (t.status === "DIRTY") {
      severity = "attention";
      severityScore = 2000 + Math.round(timerMs / 1000);
    } else if (lowYield) {
      severity = "attention";
      severityScore = 1500 + Math.round(oppCostIdr / 1000);
    } else if (t.status === "WAITING" && timerMs >= slaMs * 0.55) {
      severity = "watch";
      severityScore = 1000 + Math.round(timerMs / 1000);
    } else if (alert) {
      severity = "attention";
      severityScore = 1800;
    }

    if (!severity) continue;

    const diag = formatTableDiagnosis(t, clock, settings, queueDepth, source);
    items.push({
      tableId: t.id,
      tableName: t.name,
      zone: t.zone,
      status: t.status,
      severity,
      severityScore,
      headline: diag.headline,
      diagnosis: diag.diagnosis,
      suggestedNextStep: diag.suggestedNextStep,
      uncertaintyNote: diag.uncertaintyNote,
      timerText: formatClock(timerMs),
      openAlertId: alert?.id ?? null,
      alertDispatched: alert?.status === "dispatched",
      isLowYield: lowYield,
      oppCostIdr,
    });
  }

  items.sort((a, b) => b.severityScore - a.severityScore || a.tableName.localeCompare(b.tableName));
  return items;
}

export interface TransitionConsequence {
  requiresConfirmation: boolean;
  title: string;
  consequences: string[];
  confirmLabel: string;
}

const SOURCE_NAMES: Record<SourceMode, string> = {
  sim: "Simulation",
  demo: "Recorded CCTV",
  webcam: "Footage report",
};

export function describeSourceTransition(params: {
  from: SourceMode;
  to: SourceMode;
  simRunning: boolean;
  hasSessionData: boolean;
  pendingApprovalsCount: number;
}): TransitionConsequence {
  const { from, to, simRunning, hasSessionData, pendingApprovalsCount } = params;
  if (from === to) {
    return {
      requiresConfirmation: false,
      title: "",
      consequences: [],
      confirmLabel: "Continue",
    };
  }

  const consequences: string[] = [];
  if (from === "sim" && simRunning) {
    consequences.push("Stops the running simulated shift.");
  }
  if (hasSessionData) {
    consequences.push("Resets current session KPIs, table timers, and active alerts for the new source.");
  }
  if (pendingApprovalsCount > 0) {
    consequences.push(
      `Clears ${pendingApprovalsCount} pending AI approval${pendingApprovalsCount === 1 ? "" : "s"} from the current ${SOURCE_NAMES[from]} session.`,
    );
  }
  if (to === "webcam") {
    consequences.push("Does not start your camera automatically — you choose a recording for the footage report, or start a live camera yourself.");
  }
  if (to === "demo") {
    consequences.push("Loads the recorded café CCTV clip analyzed locally on your device.");
  }

  const needsConfirm = (from === "sim" && simRunning) || hasSessionData || pendingApprovalsCount > 0;
  return {
    requiresConfirmation: needsConfirm,
    title: `Switch from ${SOURCE_NAMES[from]} to ${SOURCE_NAMES[to]}?`,
    consequences,
    confirmLabel: `Switch to ${SOURCE_NAMES[to]}`,
  };
}

export function describeResetConsequence(params: {
  simRunning: boolean;
  hasSessionData: boolean;
  pendingApprovalsCount: number;
  scenarioLabel: string;
}): TransitionConsequence {
  const { simRunning, hasSessionData, pendingApprovalsCount, scenarioLabel } = params;
  const consequences: string[] = [
    `Restarts the "${scenarioLabel}" simulation from the beginning.`,
    "Clears current session KPIs, recent events, and active table states.",
  ];
  if (pendingApprovalsCount > 0) {
    consequences.push(
      `Discards ${pendingApprovalsCount} pending AI approval${pendingApprovalsCount === 1 ? "" : "s"} tied to the current floor state.`,
    );
  }
  return {
    requiresConfirmation: simRunning || hasSessionData || pendingApprovalsCount > 0,
    title: "Reset this simulated shift?",
    consequences,
    confirmLabel: "Reset shift",
  };
}

export function isAgentResponseStale(params: {
  requestEpoch: number;
  currentEpoch: number;
  requestSource: SourceMode;
  currentSource: SourceMode;
}): boolean {
  return params.requestEpoch !== params.currentEpoch || params.requestSource !== params.currentSource;
}

export interface OnboardingPreference {
  dismissed: boolean;
  completedTask: boolean;
  preferredSource?: SourceMode;
  updatedAt: number;
}

const ONBOARDING_STORAGE_KEY = "mejavision.dashboard.onboarding.v1";

export function loadOnboardingPreference(storage?: Pick<Storage, "getItem"> | null): OnboardingPreference | null {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingPreference>;
    if (typeof parsed !== "object" || parsed === null) return null;
    return {
      dismissed: Boolean(parsed.dismissed),
      completedTask: Boolean(parsed.completedTask),
      preferredSource:
        parsed.preferredSource === "sim" || parsed.preferredSource === "demo" || parsed.preferredSource === "webcam"
          ? parsed.preferredSource
          : undefined,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveOnboardingPreference(
  pref: OnboardingPreference,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return false;
    store.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(pref));
    return true;
  } catch {
    return false;
  }
}

export function formatStatusPlain(status: TableState["status"]): string {
  return STATUS_META[status]?.label ?? status;
}
