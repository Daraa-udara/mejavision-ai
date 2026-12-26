// Role-filtered state projections for MejaVision Connect.
// Enforces data minimization at the source: never send privileged fields and hide them with CSS.

import {
  CONNECT_PROTOCOL_VERSION,
  type ConnectRoomView,
  type CustomerRequestView,
  type CustomerTableView,
  type JoinableTableId,
  type ParticipantRecord,
  type ProjectedParticipant,
  type RoomState,
  type WaiterTaskView,
} from "./types";

function projectParticipant(p: ParticipantRecord, includePhrase: boolean): ProjectedParticipant {
  return {
    id: p.id,
    role: p.role,
    requestedRole: p.requestedRole,
    tableId: p.tableId,
    staffId: p.staffId,
    label: p.label,
    connected: p.connected,
    simulated: p.simulated,
    pairingPhrase: includePhrase ? p.pairingPhrase : null,
    approvalStatus: p.approvalStatus,
  };
}

export function projectRoomForParticipant(
  state: RoomState,
  participantId: string,
  serverNowMs: number,
): ConnectRoomView {
  const viewer = state.participants[participantId];
  const role = viewer?.role ?? "customer";
  const approvalStatus = viewer?.approvalStatus ?? "denied";
  const tableId = viewer?.tableId ?? null;
  const staffId = viewer?.staffId ?? null;

  const connectedCount = Object.values(state.participants).filter(
    (p) => p.connected && p.approvalStatus !== "revoked" && p.approvalStatus !== "denied",
  ).length;

  const baseRoom: ConnectRoomView["room"] = {
    roomId: state.roomId,
    runId: state.runId,
    revision: state.revision,
    createdAtMs: state.createdAtMs,
    expiresAtMs: state.expiresAtMs,
    ended: state.ended,
    endedReason: state.endedReason,
    mode: state.mode,
    inviteTableId: state.inviteTableId,
    lastPulseTableId: role === "customer" ? (state.lastPulseTableId === tableId ? tableId : null) : state.lastPulseTableId,
    lastPulseAtMs: role === "customer" ? (state.lastPulseTableId === tableId ? state.lastPulseAtMs : null) : state.lastPulseAtMs,
  };

  const baseViewer: ConnectRoomView["viewer"] = {
    participantId,
    role,
    requestedRole: viewer?.requestedRole ?? null,
    approvalStatus,
    tableId,
    staffId,
    label: viewer?.label ?? "Guest",
    pairingPhrase: viewer?.pairingPhrase ?? null,
  };

  // Pending/denied/revoked participants receive NO room operational data
  if (approvalStatus !== "approved") {
    return {
      v: CONNECT_PROTOCOL_VERSION,
      serverNowMs,
      room: baseRoom,
      viewer: baseViewer,
      customerTable: null,
      customerRequests: [],
      waiterTasks: [],
      tables: [],
      requests: [],
      staff: [],
      connectedCount,
      participants: viewer ? [projectParticipant(viewer, true)] : [],
      events: [],
    };
  }

  // CUSTOMER: strictly own table, own requests, approved offers ONLY, zero internal notes/costs/other tables
  if (role === "customer") {
    const tbl = tableId ? state.tables[tableId] : null;
    const customerTable: CustomerTableView | null = tbl
      ? {
          id: tbl.id as JoinableTableId,
          name: tbl.name,
          zone: tbl.zone,
          guests: tbl.guests,
          status: tbl.status,
          seededWaitMinutes: tbl.seededWaitMinutes,
          slaMinutes: tbl.slaMinutes,
          billIdr: tbl.billIdr,
          recommendedRequest: tbl.recommendedRequest,
          seededTag: tbl.seededTag,
        }
      : null;

    const customerRequests: CustomerRequestView[] = state.requests
      .filter((r) => r.tableId === tableId)
      .map((r) => ({
        id: r.id,
        tableId: r.tableId,
        tableName: r.tableName,
        kind: r.kind,
        kindLabel: r.kindLabel,
        createdAtMs: r.createdAtMs,
        acknowledgedAtMs: r.acknowledgedAtMs,
        completedByStaffAtMs: r.completedByStaffAtMs,
        resolvedAtMs: r.resolvedAtMs,
        cancelledAtMs: r.cancelledAtMs,
        serviceStatus: r.serviceStatus,
        serviceVersion: r.serviceVersion,
        assignedStaffName: r.assignedStaffName,
        completionAction: r.completionAction,
        reopenCount: r.reopenCount,
        customerFeedback: r.customerFeedback,
        approvedOffer:
          r.voucher.status === "approved" &&
          r.voucher.approvedPct !== null &&
          r.voucher.customerOfferText !== null
            ? {
                pct: r.voucher.approvedPct,
                amountIdr: r.voucher.committedAmountIdr,
                text: r.voucher.customerOfferText,
              }
            : null,
      }));

    const customerEvents = state.events.filter(
      (ev) => ev.visibility === "all" && (ev.tableId === null || ev.tableId === tableId),
    );

    return {
      v: CONNECT_PROTOCOL_VERSION,
      serverNowMs,
      room: baseRoom,
      viewer: baseViewer,
      customerTable,
      customerRequests,
      waiterTasks: [],
      tables: [],
      requests: [],
      staff: [],
      connectedCount,
      participants: viewer ? [projectParticipant(viewer, false)] : [],
      events: customerEvents,
    };
  }

  // WAITER: strictly assigned tasks + basic table context; NO manager voucher drafts/costs/decisions
  if (role === "waiter") {
    const waiterTasks: WaiterTaskView[] = state.requests
      .filter((r) => r.assignedStaffId === staffId)
      .map((r) => ({
        id: r.id,
        tableId: r.tableId,
        tableName: r.tableName,
        zone: r.zone,
        kind: r.kind,
        kindLabel: r.kindLabel,
        urgency: r.urgency,
        createdAtMs: r.createdAtMs,
        acknowledgedAtMs: r.acknowledgedAtMs,
        completedByStaffAtMs: r.completedByStaffAtMs,
        resolvedAtMs: r.resolvedAtMs,
        serviceStatus: r.serviceStatus,
        serviceVersion: r.serviceVersion,
        assignedStaffId: r.assignedStaffId,
        assignedStaffName: r.assignedStaffName,
        assignmentReason: r.assignmentReason,
        completionAction: r.completionAction,
        reopenCount: r.reopenCount,
        priorAttemptNote: r.priorAttemptNote,
      }));

    const assignedTableIds = new Set(waiterTasks.map((t) => t.tableId));
    const waiterEvents = state.events.filter(
      (ev) =>
        (ev.visibility === "all" || ev.visibility === "staff_and_up") &&
        (ev.tableId === null || assignedTableIds.has(ev.tableId as JoinableTableId)),
    );

    return {
      v: CONNECT_PROTOCOL_VERSION,
      serverNowMs,
      room: baseRoom,
      viewer: baseViewer,
      customerTable: null,
      customerRequests: [],
      waiterTasks,
      tables: Object.values(state.tables),
      requests: [],
      staff: Object.values(state.staff),
      connectedCount,
      participants: viewer ? [projectParticipant(viewer, false)] : [],
      events: waiterEvents,
    };
  }

  // MANAGER & HOST: full floor, full requests (including voucher proposals/costs)
  // Only Host receives pairing phrases and full participant management list
  const isHost = role === "host";
  const projectedParticipants = Object.values(state.participants)
    .filter((p) => p.approvalStatus !== "revoked" && p.approvalStatus !== "denied")
    .map((p) => projectParticipant(p, isHost));

  return {
    v: CONNECT_PROTOCOL_VERSION,
    serverNowMs,
    room: baseRoom,
    viewer: baseViewer,
    customerTable: null,
    customerRequests: [],
    waiterTasks: [],
    tables: Object.values(state.tables),
    requests: state.requests,
    staff: Object.values(state.staff),
    connectedCount,
    participants: projectedParticipants,
    events: state.events,
  };
}
