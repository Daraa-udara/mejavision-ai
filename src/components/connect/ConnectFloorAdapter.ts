// Pure presentational adapter converting Connect room tables & staff into isolated
// FloorScene props without touching floorEngine or useFloorStore.

import type { SceneTable } from "@/components/FloorScene";
import { getStatusMeta } from "@/lib/status";
import type { DisplayStatus, SimScene, SimStage, TableState } from "@/lib/types";
import { isOpenServiceStatus } from "@/lib/connect/planner";
import type {
  ConnectStaffMember,
  ConnectTable,
  ServiceRequest,
} from "@/lib/connect/types";

export function formatElapsedCompact(startMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function adaptConnectFloor(
  tables: ConnectTable[],
  staff: ConnectStaffMember[],
  requests: ServiceRequest[],
  nowMs: number,
): { sceneTables: SceneTable[]; scene: SimScene; activeRequestByTable: Record<string, ServiceRequest> } {
  const activeRequestByTable: Record<string, ServiceRequest> = {};
  for (const r of requests) {
    if (isOpenServiceStatus(r.serviceStatus) && !activeRequestByTable[r.tableId]) {
      activeRequestByTable[r.tableId] = r;
    }
  }

  const sceneTables: SceneTable[] = tables.map((tb) => {
    const activeReq = activeRequestByTable[tb.id];
    const disp: DisplayStatus = tb.status;
    const meta = getStatusMeta(disp);

    let stage: SimStage = "empty";
    let timer = "Open";
    let stageText = "";
    let overdue = false;

    if (tb.status === "URGENT" || tb.status === "WAITING") {
      stage = "needs_waiter";
      timer = tb.seededWaitMinutes !== null ? `${tb.seededWaitMinutes}m` : "Waiting";
      overdue = tb.status === "URGENT";
      stageText = activeReq
        ? activeReq.serviceStatus === "on_the_way"
          ? `${activeReq.assignedStaffName ?? "Waiter"} on the way`
          : activeReq.serviceStatus === "awaiting_customer"
            ? "awaiting guest"
            : activeReq.serviceStatus === "needs_assignment"
              ? "needs assignment"
              : `phone req · ${formatElapsedCompact(activeReq.createdAtMs, nowMs)}`
        : overdue
          ? "seeded · past 12m"
          : "seeded wait";
    } else if (tb.status === "DINING") {
      stage = "eating";
      timer = tb.billIdr ? `Rp${Math.round(tb.billIdr / 1000)}k` : "Dining";
      stageText = activeReq
        ? activeReq.serviceStatus === "on_the_way"
          ? `${activeReq.assignedStaffName ?? "Waiter"} on the way`
          : activeReq.serviceStatus === "awaiting_customer"
            ? "awaiting guest"
            : `phone req · ${formatElapsedCompact(activeReq.createdAtMs, nowMs)}`
        : tb.joinable
          ? "sim bill"
          : "dining";
    } else if (tb.status === "DIRTY") {
      stage = "needs_clearing";
      timer = "Dirty";
      stageText = "simulated";
    }

    const tableState: TableState = {
      id: tb.id,
      name: tb.name,
      zone: tb.zone,
      roi: tb.roi,
      seats: tb.seats,
      status: tb.status,
      statusSince: nowMs,
      personSince: tb.guests > 0 ? nowMs : null,
      personLastSeen: tb.guests > 0 ? nowMs : null,
      tablewareSince: tb.foodServed || tb.status === "DIRTY" ? nowMs : null,
      tablewareLastSeen: tb.foodServed || tb.status === "DIRTY" ? nowMs : null,
      waitStart: tb.seededWaitMinutes !== null ? nowMs - tb.seededWaitMinutes * 60_000 : null,
      diningStart: tb.status === "DINING" ? nowMs : null,
      dirtySince: tb.status === "DIRTY" ? nowMs : null,
      guests: tb.guests,
      kitchenPriority: activeReq?.kind === "late_order" ? "high" : "normal",
      voucher: tb.voucherApprovedForVisit
        ? { pct: 10, maxIdr: 25_000 }
        : null,
      overrideUntil: null,
      lastObs: null,
      posItems: [],
      posBillIdr: tb.billIdr ?? tb.estimatedCheckIdr,
      baseDwellMins: 0,
      vipExempt: false,
      softUpsell: null,
      courtesyReminderSent: false,
      seatedAt: tb.guests > 0 ? nowMs : null,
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

  // Position staff markers onto tables when they are explicitly "on_the_way"
  const waiters = staff.map((s) => {
    const active = requests.find(
      (r) => r.assignedStaffId === s.id && r.serviceStatus === "on_the_way",
    );
    if (!active) return null;
    const kind =
      active.completionAction === "food_served"
        ? ("deliver" as const)
        : active.completionAction === "bill_delivered"
          ? ("order" as const)
          : ("order" as const);
    return { table: active.tableId, kind };
  });

  const scene: SimScene = {
    waiters,
    cooks: [requests.some((r) => r.kind === "late_order" && isOpenServiceStatus(r.serviceStatus)) ? "T1" : null, null],
    door: [],
  };

  return { sceneTables, scene, activeRequestByTable };
}
