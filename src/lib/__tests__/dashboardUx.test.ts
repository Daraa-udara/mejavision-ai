import assert from "node:assert/strict";
import test from "node:test";
import {
  _resetWebglCoordinatorForTest,
  getActiveWebglSlot,
  notifyWebglResume,
  reportWebglVisibility,
  subscribeWebglActive,
} from "../../components/three/webglCoordinator";
import {
  buildPriorityQueue,
  deriveOperationalSummary,
  describeResetConsequence,
  describeSourceBadge,
  describeSourceTransition,
  formatTableDiagnosis,
  isAgentResponseStale,
  loadOnboardingPreference,
  saveOnboardingPreference,
  TABLE_ACTION_META,
} from "../dashboard/uxHelpers";
import { createTable } from "../stateMachine";
import { DEFAULT_SIM_SPEED, MINUTE } from "../timing";
import { RUSH_PRESETS } from "../simulation";
import type { Settings, TableState } from "../types";

const BASE_SETTINGS: Settings = {
  slaSeconds: 12 * 60,
  dwellSeconds: 3,
  graceSeconds: 6,
  avgCheckIdr: 185_000,
  tableCount: 8,
  demoSpeed: DEFAULT_SIM_SPEED,
  minSpendIdr: 50_000,
  maxDwellMins: 120,
  cashflowTimeScale: 1,
  rush: { ...RUSH_PRESETS.lunch },
};

function makeTable(id: string, name: string, zone: "A" | "B", patch: Partial<TableState>): TableState {
  const base = createTable(id, name, zone, { x: 0.1, y: 0.1, w: 0.15, h: 0.15 }, 0, 4);
  return { ...base, ...patch };
}

test("source badge honesty: simulation is never 'Live', CCTV says recorded, camera says 'Live' only with active stream + zones", () => {
  const simPaused = describeSourceBadge({ source: "sim", simRunning: false, tableCount: 8 });
  assert.equal(simPaused.sourceLabel, "Simulation");
  assert.equal(simPaused.stateLabel, "Paused");
  assert.equal(simPaused.isLiveStream, false);
  assert.ok(!/live/i.test(`${simPaused.sourceLabel} ${simPaused.stateLabel}`));

  const demo = describeSourceBadge({ source: "demo", simRunning: false, visionModelStatus: "ready", tableCount: 4 });
  assert.equal(demo.sourceLabel, "Recorded CCTV");
  assert.equal(demo.isLiveStream, false);
  assert.match(demo.detailText, /not live/i);

  const camDisconnected = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "disconnected", tableCount: 0 });
  assert.equal(camDisconnected.stateLabel, "Disconnected");
  assert.equal(camDisconnected.isLiveStream, false);

  const camDenied = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "denied", tableCount: 0 });
  assert.equal(camDenied.stateLabel, "Permission denied");
  assert.equal(camDenied.isLiveStream, false);

  const camNoZones = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "live", tableCount: 0 });
  assert.equal(camNoZones.stateLabel, "Configuring zones");
  assert.equal(camNoZones.isLiveStream, false);

  const camLive = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "live", tableCount: 4 });
  assert.equal(camLive.stateLabel, "Live");
  assert.equal(camLive.isLiveStream, true);
});

test("operational summary distinguishes unknown door queue (null) from zero and separates seated waiting guests", () => {
  const clock = 20 * MINUTE;
  const tables: TableState[] = [
    makeTable("T1", "Meja 1", "A", { status: "URGENT", guests: 3, waitStart: 6 * MINUTE }),
    makeTable("T2", "Meja 2", "A", { status: "WAITING", guests: 2, waitStart: 16 * MINUTE }),
    makeTable("T3", "Meja 3", "B", { status: "DIRTY", guests: 0, dirtySince: 14 * MINUTE }),
    makeTable("T4", "Meja 4", "B", { status: "AVAILABLE", guests: 0 }),
  ];

  const simSummary = deriveOperationalSummary({
    tables,
    clock,
    settings: BASE_SETTINGS,
    queueDepth: 4,
    source: "sim",
    pendingApprovals: 2,
  });
  assert.equal(simSummary.attentionCount, 2); // T1 urgent + T3 dirty
  assert.equal(simSummary.urgentCount, 1);
  assert.equal(simSummary.dirtyCount, 1);
  assert.equal(simSummary.seatedWaitingGuests, 5); // 3 + 2 seated waiting for food
  assert.equal(simSummary.seatedWaitingTables, 2);
  assert.equal(simSummary.doorQueueParties, 4);
  assert.equal(simSummary.pendingApprovals, 2);

  const cctvSummary = deriveOperationalSummary({
    tables,
    clock,
    settings: BASE_SETTINGS,
    queueDepth: 0,
    source: "demo",
    pendingApprovals: 0,
  });
  assert.equal(cctvSummary.doorQueueParties, null, "CCTV mode must report door queue as unknown (null), not 0");
});

test("priority queue ranks urgent first and builds plain-language diagnosis with real runtime figures", () => {
  const clock = 20 * MINUTE;
  const tables: TableState[] = [
    makeTable("T2", "Meja 2", "A", { status: "DIRTY", dirtySince: 13 * MINUTE }), // 7 min dirty (overdue > 5m)
    makeTable("T1", "Meja 1", "A", { status: "URGENT", guests: 2, waitStart: 6 * MINUTE }), // 14 min waiting (2m past 12m target)
    makeTable("T3", "Meja 3", "B", { status: "AVAILABLE" }),
  ];

  const queue = buildPriorityQueue({
    tables,
    clock,
    settings: BASE_SETTINGS,
    queueDepth: 2,
    source: "sim",
  });

  assert.equal(queue.length, 2);
  assert.equal(queue[0].tableId, "T1");
  assert.equal(queue[0].severity, "urgent");
  assert.match(queue[0].diagnosis, /Meja 1 · Waiting 14 min · 2 min past the 12 min service target/i);

  assert.equal(queue[1].tableId, "T2");
  assert.match(queue[1].diagnosis, /Meja 2 · Waiting for cleanup 7 min · past the 5 min reset target/i);

  const diag = formatTableDiagnosis(tables[1], clock, BASE_SETTINGS, 2, "sim");
  assert.match(diag.uncertaintyNote ?? "", /Simulated/i);
});

test("manual action labels are unambiguous and never masquerade as staff dispatch", () => {
  assert.equal(TABLE_ACTION_META.serve.label, "Mark as served");
  assert.equal(TABLE_ACTION_META.clean.label, "Mark as cleaned");
  assert.equal(TABLE_ACTION_META.seat.label, "Mark seated");
  assert.equal(TABLE_ACTION_META.leave.label, "Mark guests left");
  assert.match(TABLE_ACTION_META.serve.consequence, /does not dispatch/i);
});

test("source transition and reset require confirmation when session work or pending approvals would be cleared", () => {
  const noop = describeSourceTransition({
    from: "sim",
    to: "sim",
    simRunning: true,
    hasSessionData: true,
    pendingApprovalsCount: 2,
  });
  assert.equal(noop.requiresConfirmation, false);

  const cleanSwitch = describeSourceTransition({
    from: "sim",
    to: "demo",
    simRunning: false,
    hasSessionData: false,
    pendingApprovalsCount: 0,
  });
  assert.equal(cleanSwitch.requiresConfirmation, false);

  const destructiveSwitch = describeSourceTransition({
    from: "sim",
    to: "webcam",
    simRunning: true,
    hasSessionData: true,
    pendingApprovalsCount: 2,
  });
  assert.equal(destructiveSwitch.requiresConfirmation, true);
  assert.ok(destructiveSwitch.consequences.some((c) => /2 pending AI approvals/i.test(c)));
  assert.ok(destructiveSwitch.consequences.some((c) => /Does not start your camera automatically/i.test(c)));

  const reset = describeResetConsequence({
    simRunning: true,
    hasSessionData: true,
    pendingApprovalsCount: 1,
    scenarioLabel: "Lunch Rush",
  });
  assert.equal(reset.requiresConfirmation, true);
  assert.ok(reset.consequences.some((c) => /Lunch Rush/.test(c)));
  assert.ok(reset.consequences.some((c) => /1 pending AI approval/.test(c)));
});

test("stale agent response guard blocks cross-epoch and cross-source responses", () => {
  assert.equal(
    isAgentResponseStale({ requestEpoch: 2, currentEpoch: 2, requestSource: "sim", currentSource: "sim" }),
    false,
  );
  assert.equal(
    isAgentResponseStale({ requestEpoch: 1, currentEpoch: 2, requestSource: "sim", currentSource: "sim" }),
    true,
  );
  assert.equal(
    isAgentResponseStale({ requestEpoch: 2, currentEpoch: 2, requestSource: "sim", currentSource: "demo" }),
    true,
  );
});

test("onboarding preference storage round-trips and degrades safely on malformed or failing storage", () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  assert.equal(loadOnboardingPreference(mockStorage), null);
  assert.equal(
    saveOnboardingPreference({ dismissed: true, completedTask: false, preferredSource: "sim", updatedAt: 1234 }, mockStorage),
    true,
  );
  const loaded = loadOnboardingPreference(mockStorage);
  assert.equal(loaded?.dismissed, true);
  assert.equal(loaded?.preferredSource, "sim");

  // Malformed JSON
  map.set("mejavision.dashboard.onboarding.v1", "{bad-json");
  assert.equal(loadOnboardingPreference(mockStorage), null);

  // Throwing storage (private browsing / quota exceeded)
  const brokenStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.equal(loadOnboardingPreference(brokenStorage), null);
  assert.equal(saveOnboardingPreference({ dismissed: true, completedTask: true, updatedAt: 1 }, brokenStorage), false);
});

test("webglCoordinator: exact pixel overlap handoff and tab-return resume re-notification", () => {
  _resetWebglCoordinatorForTest();
  const seen: Array<string | null> = [];
  const unsub = subscribeWebglActive((slot) => seen.push(slot));
  assert.deepEqual(seen, [null]);

  // Tour occupies full viewport (768px), guide not visible
  reportWebglVisibility("tour", 768);
  assert.equal(getActiveWebglSlot(), "tour");

  // Boundary: tour shrinks to 240px, guide grows to 528px -> guide takes over
  reportWebglVisibility("tour", 240);
  reportWebglVisibility("guide", 528);
  assert.equal(getActiveWebglSlot(), "guide");

  // Tab hide -> return while active slot stays "guide": notifyWebglResume MUST re-notify subscribers
  const beforeResumeCount = seen.length;
  notifyWebglResume();
  assert.equal(seen.length, beforeResumeCount + 1);
  assert.equal(seen[seen.length - 1], "guide");

  // Scrolled completely past both sections -> null (zero active WebGL loops)
  reportWebglVisibility("tour", 0);
  reportWebglVisibility("guide", 0);
  assert.equal(getActiveWebglSlot(), null);

  unsub();
  _resetWebglCoordinatorForTest();
});

test("priority queue actionable count matches operational summary attentionCount (watch items separated)", () => {
  const clock = 20 * MINUTE;
  const tables: TableState[] = [
    makeTable("T1", "Meja 1", "A", { status: "URGENT", guests: 2, waitStart: 6 * MINUTE }), // urgent
    makeTable("T2", "Meja 2", "A", { status: "DIRTY", dirtySince: 14 * MINUTE }), // dirty
    makeTable("T6", "Meja 6", "B", { status: "WAITING", guests: 2, waitStart: 12 * MINUTE }), // 8m waiting (watch: 67% of 12m SLA)
    makeTable("T4", "Meja 4", "B", { status: "AVAILABLE" }),
  ];

  const summary = deriveOperationalSummary({
    tables,
    clock,
    settings: BASE_SETTINGS,
    queueDepth: 2,
    source: "sim",
    pendingApprovals: 0,
  });
  const queue = buildPriorityQueue({
    tables,
    clock,
    settings: BASE_SETTINGS,
    queueDepth: 2,
    source: "sim",
  });
  const actionable = queue.filter((q) => q.severity !== "watch");
  const watching = queue.filter((q) => q.severity === "watch");

  assert.equal(summary.attentionCount, 2);
  assert.equal(actionable.length, summary.attentionCount);
  assert.equal(watching.length, 1);
  assert.equal(watching[0].tableId, "T6");
});

test("footage report: a recording is never called 'Live', and the empty tab asks for a video", () => {
  const scanning = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "footage", tableCount: 0 });
  assert.equal(scanning.sourceLabel, "Footage report");
  assert.equal(scanning.stateLabel, "Looking for tables");
  assert.equal(scanning.isLiveStream, false);

  const watching = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "footage", tableCount: 4 });
  assert.equal(watching.stateLabel, "Analyzing recording");
  assert.equal(watching.tone, "recorded");
  assert.equal(watching.isLiveStream, false);
  assert.ok(!/live/i.test(`${watching.sourceLabel} ${watching.stateLabel}`));

  const empty = describeSourceBadge({ source: "webcam", simRunning: false, cameraStatus: "disconnected", tableCount: 0 });
  assert.equal(empty.sourceLabel, "Footage report");
  assert.match(empty.detailText, /recording/i);

  const sw = describeSourceTransition({ from: "demo", to: "webcam", simRunning: false, hasSessionData: false, pendingApprovalsCount: 0 });
  assert.match(sw.title, /Footage report/);
});
