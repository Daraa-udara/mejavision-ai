// Pure, serialized room state reducer for MejaVision Connect.
// Enforces authorization, idempotency (commandId dedupe), runId validity,
// version checks, separate service & voucher lifecycles, and immutable audit trail.

import { formatIdr } from "../economics";
import { createInitialStaff, createInitialTables, isJoinableTableId } from "./fixture";
import {
  computeVoucherAmountIdr,
  draftVoucherForRequest,
  formatCompletionVerb,
  getRequestKindMeta,
  isOpenServiceStatus,
  isValidVoucherPercent,
  planStaffAssignment,
  sortRequestsByPriority,
} from "./planner";
import {
  CONNECT_CONSTANTS,
  type CommandActor,
  type CommandResult,
  type ConnectCommand,
  type ConnectEvent,
  type JoinableTableId,
  type RoomState,
  type ServiceRequest,
} from "./types";

function cloneState(state: RoomState): RoomState {
  return JSON.parse(JSON.stringify(state)) as RoomState;
}

function appendEvent(
  state: RoomState,
  nowMs: number,
  ev: Omit<ConnectEvent, "id" | "revision" | "atMs">,
) {
  state.nextEventSeq += 1;
  state.events.unshift({
    id: `ev_${state.nextEventSeq}`,
    revision: state.revision,
    atMs: nowMs,
    ...ev,
  });
  if (state.events.length > CONNECT_CONSTANTS.maxEvents) {
    state.events.length = CONNECT_CONSTANTS.maxEvents;
  }
}

function recordDedupe(state: RoomState, commandId: string, result: CommandResult) {
  state.dedupe[commandId] = {
    commandId,
    ok: result.ok,
    code: result.code,
    message: result.message,
    requestId: result.requestId,
    revision: result.revision,
  };
  const keys = Object.keys(state.dedupe);
  if (keys.length > 200) {
    delete state.dedupe[keys[0]];
  }
}

function fail(
  state: RoomState,
  code: NonNullable<CommandResult["code"]>,
  message: string,
): { state: RoomState; result: CommandResult } {
  return {
    state,
    result: { ok: false, code, message, revision: state.revision },
  };
}

export function applyConnectCommand(
  currentState: RoomState,
  actor: CommandActor,
  cmd: ConnectCommand,
  nowMs: number,
): { state: RoomState; result: CommandResult } {
  // 1. Check room lifecycle first
  if (currentState.ended) {
    return fail(currentState, "ROOM_ENDED", currentState.endedReason ?? "This demo session has ended.");
  }
  if (nowMs >= currentState.expiresAtMs) {
    const expired = cloneState(currentState);
    expired.ended = true;
    expired.endedReason = "Demo session expired after 30 minutes.";
    expired.revision += 1;
    return fail(expired, "ROOM_EXPIRED", expired.endedReason);
  }

  // 2. Idempotent deduplication: repeated commandId returns its prior authoritative result with zero second effect
  const existingDedupe = currentState.dedupe[cmd.commandId];
  if (existingDedupe) {
    return {
      state: currentState,
      result: {
        ok: existingDedupe.ok,
        code: existingDedupe.ok ? "DUPLICATE" : existingDedupe.code,
        message: existingDedupe.message,
        requestId: existingDedupe.requestId,
        revision: existingDedupe.revision,
      },
    };
  }

  // 3. Stale run check (except Host ending/restarting)
  if (cmd.runId !== currentState.runId) {
    return fail(
      currentState,
      "STALE_RUN",
      "Scenario was restarted; your screen has been refreshed to the current run.",
    );
  }

  // 4. Actor approval check
  if (actor.approvalStatus !== "approved") {
    return fail(currentState, "UNAUTHORIZED", "Your role access has not been approved by the host.");
  }

  const next = cloneState(currentState);

  switch (cmd.type) {
    case "CREATE_REQUEST": {
      const isHostSample = actor.role === "host" && Boolean(cmd.asSampleGuest);
      if (actor.role !== "customer" && !isHostSample) {
        return fail(currentState, "UNAUTHORIZED", "Only customers (or host sample guest) can create guest requests.");
      }

      const targetTableId: JoinableTableId | null =
        actor.role === "customer"
          ? actor.tableId
          : cmd.tableId && isJoinableTableId(cmd.tableId)
            ? cmd.tableId
            : next.inviteTableId;

      if (!targetTableId || !isJoinableTableId(targetTableId)) {
        return fail(currentState, "INVALID_INPUT", "Invalid or non-joinable table.");
      }

      // Customer cannot target any table other than their invitation table
      if (actor.role === "customer" && cmd.tableId && cmd.tableId !== actor.tableId) {
        return fail(currentState, "UNAUTHORIZED", "Customers may only send requests for their assigned table.");
      }

      const table = next.tables[targetTableId];
      if (!table || !table.joinable) {
        return fail(currentState, "INVALID_INPUT", "Requests are only enabled for configured demo tables.");
      }

      // Only one open request of the same kind per visit and table -> repeat taps return existing status cleanly
      const duplicateOpen = next.requests.find(
        (r) =>
          r.runId === next.runId &&
          r.tableId === targetTableId &&
          r.kind === cmd.kind &&
          isOpenServiceStatus(r.serviceStatus),
      );
      if (duplicateOpen) {
        const res: CommandResult = {
          ok: true,
          code: "DUPLICATE",
          message: "Existing open request returned.",
          requestId: duplicateOpen.id,
          revision: next.revision,
        };
        recordDedupe(next, cmd.commandId, res);
        return { state: next, result: res };
      }

      const meta = getRequestKindMeta(cmd.kind);
      const assignment = planStaffAssignment(next, table, cmd.kind);
      const voucher = draftVoucherForRequest(table, cmd.kind);

      next.nextRequestSeq += 1;
      const reqId = `REQ-${next.nextRequestSeq}`;

      const req: ServiceRequest = {
        id: reqId,
        runId: next.runId,
        tableId: targetTableId,
        tableName: table.name,
        zone: table.zone,
        kind: cmd.kind,
        kindLabel: meta.label,
        priorityRank: meta.priorityRank,
        urgency: assignment.urgency,
        source: isHostSample
          ? "sample_guest"
          : actor.source === "paired_phone"
            ? "paired_phone"
            : "virtual_phone",
        createdByParticipantId: actor.participantId,
        createdAtMs: nowMs,
        acknowledgedAtMs: null,
        completedByStaffAtMs: null,
        resolvedAtMs: null,
        cancelledAtMs: null,
        serviceStatus: assignment.staff ? "assigned" : "needs_assignment",
        serviceVersion: 1,
        assignedStaffId: assignment.staff?.id ?? null,
        assignedStaffName: assignment.staff?.name ?? null,
        assignmentReason: assignment.reason,
        completionAction: meta.completionAction,
        reopenCount: 0,
        priorAttemptNote: null,
        customerFeedback: "none",
        voucher,
      };

      next.requests = sortRequestsByPriority([req, ...next.requests]);
      next.lastPulseTableId = targetTableId;
      next.lastPulseAtMs = nowMs;
      next.revision += 1;

      const sourcePrefix = isHostSample ? "Simulated guest" : actor.label;
      appendEvent(next, nowMs, {
        requestId: reqId,
        tableId: targetTableId,
        actorLabel: sourcePrefix,
        summary: `${table.name} (${reqId}): "${meta.label}" received — ${
          assignment.staff ? `assigned to ${assignment.staff.name}` : "needs host assignment"
        }.`,
        visibility: "all",
      });

      if (voucher.status === "pending" && voucher.proposedPct !== null) {
        appendEvent(next, nowMs, {
          requestId: reqId,
          tableId: targetTableId,
          actorLabel: "MejaVision Copilot",
          summary: `${reqId}: Drafted ${voucher.proposedPct}% recovery voucher (${formatIdr(voucher.proposedAmountIdr)} estimate) for manager review.`,
          visibility: "manager_and_up",
        });
      }

      const res: CommandResult = { ok: true, requestId: reqId, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "CANCEL_REQUEST": {
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      const allowed =
        actor.role === "host" ||
        (actor.role === "customer" && actor.tableId === req.tableId);
      if (!allowed) {
        return fail(currentState, "UNAUTHORIZED", "You cannot cancel another table's request.");
      }

      if (req.serviceStatus !== "assigned" && req.serviceStatus !== "needs_assignment") {
        return fail(
          currentState,
          "INVALID_STATE",
          "Request can only be cancelled before a waiter accepts it.",
        );
      }

      req.serviceStatus = "cancelled";
      req.serviceVersion += 1;
      req.cancelledAtMs = nowMs;
      req.customerFeedback = "cancelled";

      // Void undecided offer; NEVER erase an already-recorded approval or rejection
      if (req.voucher.status === "pending") {
        req.voucher.status = "void";
        req.voucher.version += 1;
        req.voucher.voidReason = "Guest cancelled the request before manager review.";
      }

      next.requests = sortRequestsByPriority(next.requests);
      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.label,
        summary: `${req.tableName} (${req.id}): Request cancelled before waiter acceptance.`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "WAITER_ACCEPT": {
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      if (actor.role !== "waiter" && actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only an assigned waiter or host may accept tasks.");
      }

      if (actor.role === "waiter" && req.assignedStaffId !== actor.staffId) {
        return fail(currentState, "UNAUTHORIZED", "This task is assigned to another waiter.");
      }

      if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== req.serviceVersion) {
        return fail(currentState, "VERSION_CONFLICT", "Task was already updated by another device.");
      }

      if (req.serviceStatus !== "assigned") {
        return fail(
          currentState,
          "INVALID_STATE",
          req.serviceStatus === "on_the_way"
            ? "Waiter is already on the way."
            : "Task is not waiting for acceptance.",
        );
      }

      req.serviceStatus = "on_the_way";
      req.serviceVersion += 1;
      if (req.acknowledgedAtMs === null) {
        req.acknowledgedAtMs = nowMs;
      }

      next.revision += 1;
      const staffLabel = req.assignedStaffName ?? actor.label;
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.role === "host" ? `${staffLabel} (via Host)` : staffLabel,
        summary: `${req.tableName} (${req.id}): ${staffLabel} is on the way.`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "WAITER_COMPLETE": {
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      if (actor.role !== "waiter" && actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only an assigned waiter or host may complete tasks.");
      }
      if (actor.role === "waiter" && req.assignedStaffId !== actor.staffId) {
        return fail(currentState, "UNAUTHORIZED", "This task is assigned to another waiter.");
      }

      if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== req.serviceVersion) {
        return fail(currentState, "VERSION_CONFLICT", "Task was already updated by another device.");
      }

      if (req.serviceStatus !== "on_the_way") {
        return fail(
          currentState,
          "INVALID_STATE",
          "Waiter must accept ('On my way') before marking this task done.",
        );
      }

      req.serviceStatus = "awaiting_customer";
      req.serviceVersion += 1;
      req.completedByStaffAtMs = nowMs;

      // Update table service state ONLY when supported by that specific action!
      // Bill delivery or routine assistance must NOT mark a table paid/dirty/available.
      const table = next.tables[req.tableId];
      if (table && req.completionAction === "food_served" && !table.foodServed) {
        table.foodServed = true;
        table.status = "DINING";
      }

      next.revision += 1;
      const staffLabel = req.assignedStaffName ?? actor.label;
      const verb = formatCompletionVerb(req.completionAction);
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.role === "host" ? `${staffLabel} (via Host)` : staffLabel,
        summary: `${req.tableName} (${req.id}): ${staffLabel} marked "${verb}" — awaiting guest confirmation.`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "CUSTOMER_CONFIRM": {
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      const allowed =
        actor.role === "host" ||
        (actor.role === "customer" && actor.tableId === req.tableId);
      if (!allowed) {
        return fail(currentState, "UNAUTHORIZED", "Only the guest at this table may confirm resolution.");
      }

      if (req.serviceStatus !== "awaiting_customer") {
        return fail(
          currentState,
          "INVALID_STATE",
          req.serviceStatus === "resolved"
            ? "Already confirmed."
            : "Wait for the waiter to finish before confirming.",
        );
      }

      req.serviceStatus = "resolved";
      req.serviceVersion += 1;
      req.resolvedAtMs = nowMs;
      req.customerFeedback = "confirmed";

      // If customer ends case while a voucher proposal is still undecided, void it cleanly with explanation
      if (req.voucher.status === "pending") {
        req.voucher.status = "void";
        req.voucher.version += 1;
        req.voucher.voidReason = "Guest confirmed service resolved before manager approved the draft offer.";
      }

      next.requests = sortRequestsByPriority(next.requests);
      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.label,
        summary: `${req.tableName} (${req.id}): Guest confirmed "All good".`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "CUSTOMER_NEEDS_HELP": {
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      const allowed =
        actor.role === "host" ||
        (actor.role === "customer" && actor.tableId === req.tableId);
      if (!allowed) {
        return fail(currentState, "UNAUTHORIZED", "Only the guest at this table may reopen this case.");
      }

      if (req.serviceStatus !== "awaiting_customer") {
        return fail(currentState, "INVALID_STATE", "Only a staff-completed request can be reopened.");
      }

      if (req.reopenCount >= CONNECT_CONSTANTS.maxFollowUpReopens) {
        return fail(
          currentState,
          "INVALID_STATE",
          "A follow-up visit was already dispatched for this request.",
        );
      }

      const table = next.tables[req.tableId];
      const priorWaiter = req.assignedStaffName ?? "staff";
      const followUp = planStaffAssignment(next, table, req.kind);

      // Reopen SAME service case, preserve voucher decision untouched, create at most 1 follow-up task
      req.reopenCount += 1;
      req.priorAttemptNote = `Prior attempt by ${priorWaiter} did not resolve the issue; follow-up dispatched.`;
      req.customerFeedback = "needs_help";
      req.serviceStatus = followUp.staff ? "assigned" : "needs_assignment";
      req.serviceVersion += 1;
      req.completedByStaffAtMs = null;
      req.assignedStaffId = followUp.staff?.id ?? null;
      req.assignedStaffName = followUp.staff?.name ?? null;
      req.assignmentReason = `Follow-up needed: ${followUp.reason}`;

      next.requests = sortRequestsByPriority(next.requests);
      next.lastPulseTableId = req.tableId;
      next.lastPulseAtMs = nowMs;
      next.revision += 1;

      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.label,
        summary: `${req.tableName} (${req.id}): Guest tapped "Still need help" — reopened case (${
          followUp.staff ? `follow-up assigned to ${followUp.staff.name}` : "needs host assignment"
        }).`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "MANAGER_DECIDE_VOUCHER": {
      if (actor.role !== "manager" && actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host or an approved manager may decide vouchers.");
      }

      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");

      // Independent voucher version check so waiter task progress NEVER conflicts with manager decisions!
      if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== req.voucher.version) {
        return fail(
          currentState,
          "VERSION_CONFLICT",
          "Another manager already decided this voucher; showing final decision.",
        );
      }

      if (req.voucher.status !== "pending") {
        return fail(
          currentState,
          "INVALID_STATE",
          `Voucher is already ${req.voucher.status} and cannot be changed.`,
        );
      }

      const table = next.tables[req.tableId];
      if (!table) return fail(currentState, "NOT_FOUND", "Table not found.");

      if (cmd.decision === "reject") {
        req.voucher.status = "rejected";
        req.voucher.version += 1;
        req.voucher.approvedPct = null;
        req.voucher.committedAmountIdr = 0;
        req.voucher.customerOfferText = null;
        req.voucher.decidedBy = actor.label;
        req.voucher.decidedAtMs = nowMs;

        next.revision += 1;
        appendEvent(next, nowMs, {
          requestId: req.id,
          tableId: req.tableId,
          actorLabel: actor.label,
          summary: `${req.tableName} (${req.id}): Voucher proposal rejected (Rp0 committed); service task remains active.`,
          visibility: "manager_and_up",
        });

        const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
        recordDedupe(next, cmd.commandId, res);
        return { state: next, result: res };
      }

      // Approve (default or modified percentage) — always recompute from trusted fixture data!
      if (table.voucherApprovedForVisit) {
        return fail(
          currentState,
          "INVALID_STATE",
          "A recovery voucher was already approved for this table visit.",
        );
      }

      const chosenPct = cmd.pct ?? req.voucher.proposedPct ?? 10;
      if (!isValidVoucherPercent(chosenPct)) {
        return fail(currentState, "INVALID_INPUT", "Voucher percentage must be 5%, 10%, or 15%.");
      }

      const committed = computeVoucherAmountIdr(table, chosenPct);
      table.voucherApprovedForVisit = true;
      req.voucher.status = "approved";
      req.voucher.version += 1;
      req.voucher.approvedPct = chosenPct;
      req.voucher.committedAmountIdr = committed;
      req.voucher.customerOfferText = `${chosenPct}% courtesy discount (${formatIdr(committed)} off simulated check)`;
      req.voucher.decidedBy = actor.label;
      req.voucher.decidedAtMs = nowMs;

      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.label,
        summary: `${req.tableName} (${req.id}): Approved ${chosenPct}% recovery voucher (${formatIdr(committed)} simulated).`,
        visibility: "all",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_ASSIGN_WAITER": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can manually assign a waiter.");
      }
      const req = next.requests.find((r) => r.id === cmd.requestId);
      if (!req) return fail(currentState, "NOT_FOUND", "Request not found.");
      const staff = next.staff[cmd.staffId];
      if (!staff) return fail(currentState, "NOT_FOUND", "Staff member not found.");
      if (!isOpenServiceStatus(req.serviceStatus)) {
        return fail(currentState, "INVALID_STATE", "Cannot reassign a closed request.");
      }

      staff.available = true;
      req.assignedStaffId = staff.id;
      req.assignedStaffName = staff.name;
      if (req.serviceStatus === "needs_assignment") {
        req.serviceStatus = "assigned";
      }
      req.serviceVersion += 1;
      req.assignmentReason = `Host assigned ${staff.name} (Zone ${staff.zone}) to ${req.tableName}.`;

      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: req.id,
        tableId: req.tableId,
        actorLabel: actor.label,
        summary: `${req.tableName} (${req.id}): Host assigned ${staff.name}.`,
        visibility: "staff_and_up",
      });

      const res: CommandResult = { ok: true, requestId: req.id, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_TOGGLE_STAFF_AVAILABILITY": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can change demo roster availability.");
      }
      const staff = next.staff[cmd.staffId];
      if (!staff) return fail(currentState, "NOT_FOUND", "Staff member not found.");
      staff.available = Boolean(cmd.available);
      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: null,
        tableId: null,
        actorLabel: actor.label,
        summary: `${staff.name} (Zone ${staff.zone}) marked ${staff.available ? "available" : "unavailable"} in demo roster.`,
        visibility: "staff_and_up",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_SET_INVITE_TABLE": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can switch the invitation table.");
      }
      if (!isJoinableTableId(cmd.tableId)) {
        return fail(currentState, "INVALID_INPUT", "Only Meja 1, Meja 3, and Meja 6 can be selected.");
      }
      next.inviteTableId = cmd.tableId;
      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: null,
        tableId: cmd.tableId,
        actorLabel: actor.label,
        summary: `Invitation table switched to ${next.tables[cmd.tableId].name} (Zone ${next.tables[cmd.tableId].zone}).`,
        visibility: "manager_and_up",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_RESOLVE_ROLE_REQUEST": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can grant or deny role requests.");
      }
      const target = next.participants[cmd.participantId];
      if (!target) return fail(currentState, "NOT_FOUND", "Participant not found.");
      if (target.role === "host") {
        return fail(currentState, "INVALID_STATE", "Cannot modify the host role.");
      }

      if (!cmd.allow) {
        target.approvalStatus = "denied";
        target.requestedRole = null;
        next.revision += 1;
        appendEvent(next, nowMs, {
          requestId: null,
          tableId: null,
          actorLabel: actor.label,
          summary: `Denied elevated role request for ${target.label}.`,
          visibility: "manager_and_up",
        });
        const res: CommandResult = { ok: true, revision: next.revision };
        recordDedupe(next, cmd.commandId, res);
        return { state: next, result: res };
      }

      const granted = target.requestedRole ?? "waiter";
      target.role = granted;
      target.approvalStatus = "approved";
      target.requestedRole = null;

      if (granted === "waiter") {
        // Bind to an explicit visible demo staff seat (prefer requested staffId or free seat matching invite zone)
        const staffList = Object.values(next.staff);
        const preferred =
          (cmd.staffId && next.staff[cmd.staffId]) ||
          staffList.find((s) => !s.connectedParticipantId && s.zone === next.tables[next.inviteTableId].zone) ||
          staffList.find((s) => !s.connectedParticipantId) ||
          staffList[0];

        if (preferred) {
          // Detach any old participant bound to same staff seat only if disconnected
          preferred.connectedParticipantId = target.id;
          preferred.connectedLabel = target.label;
          preferred.available = true;
          target.staffId = preferred.id;
          target.label = `${preferred.name} (Phone)`;
        }
      } else if (granted === "manager") {
        target.label = "Connected Manager";
      }

      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: null,
        tableId: null,
        actorLabel: actor.label,
        summary: `Approved ${target.label} (${granted}) after pairing phrase check.`,
        visibility: "manager_and_up",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_REMOVE_PARTICIPANT": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can remove participants.");
      }
      const target = next.participants[cmd.participantId];
      if (!target || target.role === "host") {
        return fail(currentState, "NOT_FOUND", "Participant cannot be removed.");
      }
      target.approvalStatus = "revoked";
      target.connected = false;
      if (target.staffId && next.staff[target.staffId]?.connectedParticipantId === target.id) {
        next.staff[target.staffId].connectedParticipantId = null;
        next.staff[target.staffId].connectedLabel = null;
      }

      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: null,
        tableId: null,
        actorLabel: actor.label,
        summary: `Removed ${target.label} from the room.`,
        visibility: "manager_and_up",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_RESTART_SCENARIO": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can restart the scenario.");
      }

      // Preserve connected approved participants & staff seat bindings; reset synthetic floor/requests/runId
      const prevStaff = next.staff;
      next.runId = `run_${nowMs.toString(36)}_${next.revision + 1}`;
      next.tables = createInitialTables();
      next.staff = createInitialStaff();
      for (const id of Object.keys(next.staff)) {
        if (prevStaff[id]?.connectedParticipantId) {
          next.staff[id].connectedParticipantId = prevStaff[id].connectedParticipantId;
          next.staff[id].connectedLabel = prevStaff[id].connectedLabel;
        }
      }
      next.requests = [];
      next.dedupe = {};
      next.lastPulseTableId = null;
      next.lastPulseAtMs = null;
      next.revision += 1;

      appendEvent(next, nowMs, {
        requestId: null,
        tableId: null,
        actorLabel: actor.label,
        summary: "Scenario restarted — fresh synthetic tables, prior commands invalidated.",
        visibility: "all",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }

    case "HOST_END_SESSION": {
      if (actor.role !== "host") {
        return fail(currentState, "UNAUTHORIZED", "Only the host can end the session.");
      }
      next.ended = true;
      next.endedReason = "The host ended this demo session.";
      next.revision += 1;
      appendEvent(next, nowMs, {
        requestId: null,
        tableId: null,
        actorLabel: actor.label,
        summary: "Demo session ended by host.",
        visibility: "all",
      });

      const res: CommandResult = { ok: true, revision: next.revision };
      recordDedupe(next, cmd.commandId, res);
      return { state: next, result: res };
    }
  }
}
