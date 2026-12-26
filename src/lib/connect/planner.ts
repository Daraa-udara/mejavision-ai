// MejaVision Copilot · Local demo rules
// Deterministic, explainable assignment, priority ranking, and voucher drafting.
// Uses only trusted room fixture data; never invents CV observations or provider output.

import { formatIdr } from "../economics";
import {
  CONNECT_CONSTANTS,
  type CompletionAction,
  type ConnectStaffMember,
  type ConnectTable,
  type RequestKind,
  type RoomState,
  type ServiceRequest,
  type VoucherPercent,
  type VoucherProposal,
} from "./types";

export const COPILOT_ENGINE_LABEL = "MejaVision Copilot · Local demo rules" as const;

export function isValidVoucherPercent(value: unknown): value is VoucherPercent {
  return value === 5 || value === 10 || value === 15;
}

/**
 * Exact integer Rupiah voucher calculation from trusted fixture data:
 * estimatedCheck = guests * Rp85.000
 * amount = min(25000, round(estimatedCheck * percentage / 100))
 */
export function computeVoucherAmountIdr(table: ConnectTable, pct: VoucherPercent): number {
  const estimatedCheck = Math.max(0, table.guests) * CONNECT_CONSTANTS.avgCheckPerGuestIdr;
  const raw = Math.round((estimatedCheck * pct) / 100);
  return Math.min(CONNECT_CONSTANTS.voucherCapIdr, raw);
}

export function getRequestKindMeta(kind: RequestKind): {
  label: string;
  priorityRank: number;
  completionAction: CompletionAction;
  completionLabel: string;
} {
  switch (kind) {
    case "late_order":
      return {
        label: "Where's my order?",
        priorityRank: 1,
        completionAction: "food_served",
        completionLabel: "Mark served",
      };
    case "missing_item":
      return {
        label: "Missing item",
        priorityRank: 2,
        completionAction: "food_served",
        completionLabel: "Mark served",
      };
    case "bill":
      return {
        label: "Request the bill",
        priorityRank: 3,
        completionAction: "bill_delivered",
        completionLabel: "Bill delivered",
      };
    case "assistance":
      return {
        label: "Call waiter",
        priorityRank: 3,
        completionAction: "assistance_provided",
        completionLabel: "Assistance provided",
      };
  }
}

export function formatCompletionVerb(action: CompletionAction): string {
  switch (action) {
    case "food_served":
      return "Food served";
    case "bill_delivered":
      return "Bill delivered";
    case "assistance_provided":
      return "Assistance provided";
  }
}

export function isOpenServiceStatus(status: ServiceRequest["serviceStatus"]): boolean {
  return (
    status === "needs_assignment" ||
    status === "assigned" ||
    status === "on_the_way" ||
    status === "awaiting_customer"
  );
}

/** Count active tasks assigned to each staff member (excluding resolved/cancelled). */
export function countOpenTasksForStaff(state: RoomState, staffId: string): number {
  let count = 0;
  for (const r of state.requests) {
    if (
      r.assignedStaffId === staffId &&
      (r.serviceStatus === "assigned" || r.serviceStatus === "on_the_way")
    ) {
      count++;
    }
  }
  return count;
}

export interface AssignmentDecision {
  staff: ConnectStaffMember | null;
  reason: string;
  urgency: "urgent" | "standard";
}

/**
 * Zone-first staff assignment with least-loaded eligible fallback and stable ID tie-break.
 * Produces an evidence-based explanation strictly from observed table & roster state.
 */
export function planStaffAssignment(
  state: RoomState,
  table: ConnectTable,
  kind: RequestKind,
  excludeStaffId?: string,
): AssignmentDecision {
  const wait = table.seededWaitMinutes;
  const overSla = wait !== null && wait > table.slaMinutes;
  const isLate = kind === "late_order";
  const urgency: "urgent" | "standard" =
    isLate && overSla ? "urgent" : isLate || kind === "missing_item" ? "urgent" : "standard";

  const contextSentence = (() => {
    if (kind === "late_order" && wait !== null && !table.foodServed) {
      if (overSla) {
        const over = wait - table.slaMinutes;
        return `${table.name} has waited ${wait} minutes, ${over} ${over === 1 ? "minute" : "minutes"} past the ${table.slaMinutes}-minute target.`;
      }
      return `${table.name} has waited ${wait} minutes (within the ${table.slaMinutes}-minute target) with no food served yet.`;
    }
    if (kind === "bill") {
      return table.billIdr !== null
        ? `${table.name} (${table.guests} guests dining) requested the simulated bill of ${formatIdr(table.billIdr)}.`
        : `${table.name} requested the bill.`;
    }
    if (kind === "missing_item") {
      return `${table.name} reported a missing item in Zone ${table.zone}.`;
    }
    if (wait !== null) {
      return `${table.name} requested routine assistance (${wait} minutes waiting, within the ${table.slaMinutes}-minute target).`;
    }
    return `${table.name} requested assistance in Zone ${table.zone}.`;
  })();

  const eligible = Object.values(state.staff).filter(
    (s) => s.available && s.id !== excludeStaffId,
  );

  if (eligible.length === 0) {
    return {
      staff: null,
      urgency,
      reason: `${contextSentence} No waiter is currently available — host assignment required.`,
    };
  }

  const withLoad = eligible.map((s) => ({
    staff: s,
    sameZone: s.zone === table.zone,
    openTasks: countOpenTasksForStaff(state, s.id),
  }));

  // 1) Available matching-zone staff first (preferring lowest open load)
  // 2) Otherwise least-loaded eligible fallback across zones
  // 3) Stable alphabetical ID tie-break
  withLoad.sort((a, b) => {
    if (a.sameZone !== b.sameZone) return a.sameZone ? -1 : 1;
    if (a.openTasks !== b.openTasks) return a.openTasks - b.openTasks;
    return a.staff.id.localeCompare(b.staff.id);
  });

  const chosen = withLoad[0];
  const loadText =
    chosen.openTasks === 0
      ? "has no open tasks"
      : `has ${chosen.openTasks} open ${chosen.openTasks === 1 ? "task" : "tasks"}`;
  const identitySuffix = chosen.staff.connectedParticipantId ? " (paired phone)" : "";

  const assignSentence = chosen.sameZone
    ? `${chosen.staff.name}${identitySuffix} covers Zone ${table.zone} and ${loadText}.`
    : `No Zone ${table.zone} waiter is available; assigned fallback ${chosen.staff.name}${identitySuffix} (Zone ${chosen.staff.zone}, ${loadText}).`;

  return {
    staff: chosen.staff,
    urgency,
    reason: `${contextSentence} ${assignSentence}`,
  };
}

/**
 * Drafts a one-time simulated recovery voucher ONLY for an eligible late-order
 * complaint past the service target when no voucher was already approved for this visit.
 * Bill requests and routine assistance NEVER trigger a voucher.
 */
export function draftVoucherForRequest(table: ConnectTable, kind: RequestKind): VoucherProposal {
  const baseNone: VoucherProposal = {
    status: "none",
    version: 1,
    proposedPct: null,
    proposedAmountIdr: 0,
    approvedPct: null,
    committedAmountIdr: 0,
    internalReason: null,
    customerOfferText: null,
    decidedBy: null,
    decidedAtMs: null,
    voidReason: null,
  };

  if (kind !== "late_order") return baseNone;
  if (table.foodServed) return baseNone;
  if (table.voucherApprovedForVisit) return baseNone;
  if (table.seededWaitMinutes === null || table.seededWaitMinutes <= table.slaMinutes) {
    return baseNone;
  }

  // Match localPlanner.ts policy: 10% normally, 15% when wait > 1.5x SLA
  const pct: VoucherPercent = table.seededWaitMinutes > table.slaMinutes * 1.5 ? 15 : 10;
  const amountIdr = computeVoucherAmountIdr(table, pct);
  const estimatedCheck = table.guests * CONNECT_CONSTANTS.avgCheckPerGuestIdr;
  const cappedNote =
    Math.round((estimatedCheck * pct) / 100) > CONNECT_CONSTANTS.voucherCapIdr
      ? ` (capped at ${formatIdr(CONNECT_CONSTANTS.voucherCapIdr)})`
      : "";

  return {
    status: "pending",
    version: 1,
    proposedPct: pct,
    proposedAmountIdr: amountIdr,
    approvedPct: null,
    committedAmountIdr: 0,
    internalReason: `${table.name} waited ${table.seededWaitMinutes}m vs ${table.slaMinutes}m target (${table.guests} guests · est. check ${formatIdr(estimatedCheck)}). Proposed ${pct}% recovery voucher = ${formatIdr(amountIdr)}${cappedNote}.`,
    customerOfferText: null,
    decidedBy: null,
    decidedAtMs: null,
    voidReason: null,
  };
}

/** Sort requests by priority (late orders first), then oldest first. */
export function sortRequestsByPriority(requests: ServiceRequest[]): ServiceRequest[] {
  return [...requests].sort((a, b) => {
    const aOpen = isOpenServiceStatus(a.serviceStatus) ? 0 : 1;
    const bOpen = isOpenServiceStatus(b.serviceStatus) ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id.localeCompare(b.id);
  });
}
