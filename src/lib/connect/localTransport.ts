// Single-device in-page transport for MejaVision Connect ("Try on this screen").
// Runs the exact same domain reducer, planner, and role-filtered projections as the
// Cloudflare Worker relay — with zero network, zero BroadcastChannel, zero localStorage.

import { createInitialRoomState } from "./fixture";
import { projectRoomForParticipant } from "./projections";
import { applyConnectCommand } from "./reducer";
import {
  CONNECT_PROTOCOL_VERSION,
  type CommandActor,
  type CommandResult,
  type ConnectCommand,
  type ConnectCommandPayload,
  type ConnectRoomView,
  type ConnectTransport,
  type ConnectionState,
  type JoinableRole,
  type JoinableTableId,
  type RoomState,
} from "./types";

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

export class LocalConnectSession {
  private state: RoomState;
  private listeners = new Set<() => void>();
  private readonly hostId = "local_host";
  private readonly virtualCustomerId = "local_customer";
  private readonly virtualWaiterId = "local_waiter";
  private readonly virtualManagerId = "local_manager";

  constructor(inviteTableId: JoinableTableId = "T1", nowMs = Date.now()) {
    this.state = createInitialRoomState({
      roomId: "local-demo",
      runId: `run_${nowMs.toString(36)}_1`,
      nowMs,
      mode: "local",
      hostParticipantId: this.hostId,
      inviteTableId,
    });

    // Register simulated virtual phone identities (all marked simulated: true!)
    this.state.participants[this.virtualCustomerId] = {
      id: this.virtualCustomerId,
      role: "customer",
      requestedRole: null,
      tableId: inviteTableId,
      staffId: null,
      label: `Virtual Guest (${this.state.tables[inviteTableId].name})`,
      connected: true,
      simulated: true,
      pairingPhrase: null,
      approvalStatus: "approved",
      joinedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };

    // Virtual waiter defaults to Zone A (Budi) or matching invite zone
    const waiterStaffId = this.state.tables[inviteTableId].zone === "B" ? "S_SARI" : "S_BUDI";
    this.state.participants[this.virtualWaiterId] = {
      id: this.virtualWaiterId,
      role: "waiter",
      requestedRole: null,
      tableId: null,
      staffId: waiterStaffId,
      label: `Virtual Waiter (${this.state.staff[waiterStaffId].name})`,
      connected: true,
      simulated: true,
      pairingPhrase: null,
      approvalStatus: "approved",
      joinedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };

    this.state.participants[this.virtualManagerId] = {
      id: this.virtualManagerId,
      role: "manager",
      requestedRole: null,
      tableId: null,
      staffId: null,
      label: "Virtual Manager",
      connected: true,
      simulated: true,
      pairingPhrase: null,
      approvalStatus: "approved",
      joinedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };
  }

  getState(): RoomState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  getHostView(nowMs = Date.now()): ConnectRoomView {
    return projectRoomForParticipant(this.state, this.hostId, nowMs);
  }

  getPhoneView(role: JoinableRole, nowMs = Date.now()): ConnectRoomView {
    // Sync virtual waiter's viewed staff identity to the active open task if any so one-screen demo stays fluid
    const pid =
      role === "customer"
        ? this.virtualCustomerId
        : role === "waiter"
          ? this.virtualWaiterId
          : this.virtualManagerId;
    return projectRoomForParticipant(this.state, pid, nowMs);
  }

  /** Switch which staff member the virtual Waiter preview represents without resetting the room. */
  setVirtualWaiterStaff(staffId: string) {
    const staff = this.state.staff[staffId];
    if (!staff) return;
    const p = this.state.participants[this.virtualWaiterId];
    if (p) {
      p.staffId = staff.id;
      p.label = `Virtual Waiter (${staff.name})`;
      this.emit();
    }
  }

  sendAsHost(
    payload: ConnectCommandPayload,
    expectedVersion?: number,
    commandId?: string,
    nowMs = Date.now(),
  ): CommandResult {
    const actor: CommandActor = {
      participantId: this.hostId,
      role: "host",
      approvalStatus: "approved",
      tableId: null,
      staffId: null,
      label: "Host (Demo Manager)",
      source: "host",
    };
    const res = this.dispatch(actor, payload, expectedVersion, commandId, nowMs);
    // Keep virtual customer seated at the host's selected invitation table when switching tables
    if (res.ok && payload.type === "HOST_SET_INVITE_TABLE") {
      const cust = this.state.participants[this.virtualCustomerId];
      if (cust) {
        cust.tableId = payload.tableId;
        cust.label = `Virtual Guest (${this.state.tables[payload.tableId].name})`;
      }
      const nextStaffId = this.state.tables[payload.tableId].zone === "B" ? "S_SARI" : "S_BUDI";
      const waiter = this.state.participants[this.virtualWaiterId];
      if (waiter) {
        waiter.staffId = nextStaffId;
        waiter.label = `Virtual Waiter (${this.state.staff[nextStaffId].name})`;
      }
      this.emit();
    }
    return res;
  }

  sendAsPhone(
    role: JoinableRole,
    payload: ConnectCommandPayload,
    expectedVersion?: number,
    commandId?: string,
    nowMs = Date.now(),
  ): CommandResult {
    const pid =
      role === "customer"
        ? this.virtualCustomerId
        : role === "waiter"
          ? this.virtualWaiterId
          : this.virtualManagerId;
    const p = this.state.participants[pid];
    const actor: CommandActor = {
      participantId: pid,
      role,
      approvalStatus: p?.approvalStatus ?? "approved",
      tableId: p?.tableId ?? null,
      staffId: p?.staffId ?? null,
      label: p?.label ?? "Virtual Phone",
      source: "virtual_phone",
    };
    const res = this.dispatch(actor, payload, expectedVersion, commandId, nowMs);
    // If a customer request was assigned to a specific staff member, align virtual waiter preview to that staff member
    if (res.ok && payload.type === "CREATE_REQUEST" && res.requestId) {
      const created = this.state.requests.find((r) => r.id === res.requestId);
      if (created?.assignedStaffId) {
        const waiter = this.state.participants[this.virtualWaiterId];
        if (waiter) {
          waiter.staffId = created.assignedStaffId;
          waiter.label = `Virtual Waiter (${created.assignedStaffName ?? created.assignedStaffId})`;
          this.emit();
        }
      }
    }
    return res;
  }

  private dispatch(
    actor: CommandActor,
    payload: ConnectCommandPayload,
    expectedVersion?: number,
    commandId?: string,
    nowMs = Date.now(),
  ): CommandResult {
    const cmd: ConnectCommand = {
      ...payload,
      v: CONNECT_PROTOCOL_VERSION,
      commandId: commandId ?? makeId("cmd"),
      runId: this.state.runId,
      expectedVersion,
    };
    const { state: next, result } = applyConnectCommand(this.state, actor, cmd, nowMs);
    if (next !== this.state) {
      this.state = next;
      this.emit();
    }
    return result;
  }

  createHostTransport(): ConnectTransport {
    return {
      mode: "local",
      getConnectionState: (): ConnectionState => (this.state.ended ? "ended" : "local_demo"),
      getView: () => this.getHostView(),
      subscribe: (l) => this.subscribe(l),
      sendCommand: async (payload, expectedVersion, commandId) =>
        this.sendAsHost(payload, expectedVersion, commandId),
      disconnect: () => {},
    };
  }

  createPhoneTransport(getRole: () => JoinableRole): ConnectTransport {
    return {
      mode: "local",
      getConnectionState: (): ConnectionState => (this.state.ended ? "ended" : "local_demo"),
      getView: () => this.getPhoneView(getRole()),
      subscribe: (l) => this.subscribe(l),
      sendCommand: async (payload, expectedVersion, commandId) =>
        this.sendAsPhone(getRole(), payload, expectedVersion, commandId),
      disconnect: () => {},
    };
  }
}
