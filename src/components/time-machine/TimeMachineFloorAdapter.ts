// Pure adapter converting any Time Machine SimWorldCheckpoint into isolated FloorScene props.

import type { SceneTable } from "@/components/FloorScene";
import { getStatusMeta } from "@/lib/status";
import type { DisplayStatus, SimScene, SimStage, TableState, TableStatus } from "@/lib/types";
import { TM_CONSTANTS, type SimWorldCheckpoint } from "@/lib/timeMachine/types";

function formatMinsCompact(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

export function adaptTimeMachineFloor(
  cp: SimWorldCheckpoint,
  highlightedPartyId: string | null,
): {
  sceneTables: SceneTable[];
  scene: SimScene;
  highlightedTableId: string | null;
} {
  let highlightedTableId: string | null = null;

  const sceneTables: SceneTable[] = cp.tables.map((tb) => {
    if (highlightedPartyId && tb.partyId === highlightedPartyId) {
      highlightedTableId = tb.id;
    }

    const activeWaiter = cp.waiters.find((w) => w.task?.tableId === tb.id);
    const activeCook = cp.cooks.find((c) => c.ticket?.tableId === tb.id);
    const pendingTask = cp.pendingTasks.find((pt) => pt.tableId === tb.id);

    let status: TableStatus = "AVAILABLE";
    let stage: SimStage = "empty";
    let timer = "Open";
    let stageText = `${tb.seats} seats`;
    let overdue = false;

    if (tb.phase === "seated" && tb.seatedAtSec !== null) {
      const waitSec = Math.max(0, cp.sec - tb.seatedAtSec);
      status = waitSec > TM_CONSTANTS.slaSec ? "URGENT" : "WAITING";
      overdue = waitSec > TM_CONSTANTS.slaSec;
      timer = formatMinsCompact(waitSec);
      if (activeWaiter?.task?.kind === "order") {
        stage = "ordering";
        stageText = `${tb.partyId} · ordering`;
      } else if (activeWaiter?.task?.kind === "deliver") {
        stage = "serving";
        stageText = `${tb.partyId} · serving`;
      } else if (tb.foodReadyAtSec !== null) {
        stage = "food_ready";
        stageText = `${tb.partyId} · at pass`;
      } else if (activeCook || tb.orderTaken) {
        stage = "in_kitchen";
        stageText = `${tb.partyId} · cooking`;
      } else {
        stage = "needs_waiter";
        stageText = `${tb.partyId} · waiting`;
      }
    } else if (tb.phase === "eating") {
      status = "DINING";
      stage = "eating";
      const remain = tb.leavesAtSec !== null ? Math.max(0, tb.leavesAtSec - cp.sec) : 0;
      timer = `${Math.ceil(remain / 60)}m left`;
      stageText = tb.partyId ? `${tb.partyId} · dining` : "dining";
    } else if (tb.phase === "dirty" && tb.dirtyAtSec !== null) {
      status = "DIRTY";
      const dirtySec = Math.max(0, cp.sec - tb.dirtyAtSec);
      timer = formatMinsCompact(dirtySec);
      overdue = dirtySec > 300;
      if (activeWaiter?.task?.kind === "clear") {
        stage = "clearing";
        stageText = `clearing (${activeWaiter.workerId})`;
      } else {
        stage = "needs_clearing";
        stageText = pendingTask?.priorityHead ? "next to clear" : "needs reset";
      }
    }

    const disp: DisplayStatus = status;
    const meta = getStatusMeta(disp);

    const tableState: TableState = {
      id: tb.id,
      name: tb.name,
      zone: tb.zone,
      roi: tb.roi,
      seats: tb.seats,
      status,
      statusSince: cp.sec * 1000,
      personSince: tb.guests > 0 ? (tb.seatedAtSec ?? 0) * 1000 : null,
      personLastSeen: tb.guests > 0 ? cp.sec * 1000 : null,
      tablewareSince: tb.phase === "eating" || tb.phase === "dirty" ? cp.sec * 1000 : null,
      tablewareLastSeen: tb.phase === "eating" || tb.phase === "dirty" ? cp.sec * 1000 : null,
      waitStart: tb.phase === "seated" ? (tb.seatedAtSec ?? 0) * 1000 : null,
      diningStart: tb.phase === "eating" ? (tb.servedAtSec ?? 0) * 1000 : null,
      dirtySince: tb.phase === "dirty" ? (tb.dirtyAtSec ?? 0) * 1000 : null,
      guests: tb.guests,
      kitchenPriority: pendingTask?.priorityHead ? "high" : "normal",
      voucher: null,
      overrideUntil: null,
      lastObs: null,
      posItems: [],
      posBillIdr: tb.guests * TM_CONSTANTS.avgCheckPerGuestIdr,
      baseDwellMins: 0,
      vipExempt: false,
      softUpsell: null,
      courtesyReminderSent: false,
      seatedAt: tb.seatedAtSec !== null ? tb.seatedAtSec * 1000 : null,
      visionSource: "simulation",
    };

    return {
      t: tableState,
      disp,
      hex: meta.hex,
      label: meta.label,
      timer,
      stage,
      stageText,
      overdue,
    };
  });

  const scene: SimScene = {
    waiters: cp.waiters.map((w) =>
      w.task ? { table: w.task.tableId, kind: w.task.kind } : null,
    ),
    cooks: cp.cooks.map((c) => (c.ticket ? c.ticket.tableId : null)),
    door: cp.queue.map((q) => q.guests),
  };

  return { sceneTables, scene, highlightedTableId };
}
