// Shared, transport-neutral protocol and domain types for MejaVision Connect.
// Pure TypeScript with zero browser-only or Cloudflare-only imports so both
// Next.js clients and the Cloudflare Durable Object Worker execute identical rules.

export const CONNECT_PROTOCOL_VERSION = 1 as const;

export const CONNECT_CONSTANTS = {
  avgCheckPerGuestIdr: 85_000,
  voucherCapIdr: 25_000,
  voucherChoices: [5, 10, 15] as const,
  slaMinutes: 12,
  inviteTtlMs: 2 * 60_000, // 2-minute single-use invitation
  roomTtlMs: 30 * 60_000, // 30-minute maximum session
  presenceTimeoutMs: 35_000, // Stale presence timeout
  heartbeatIntervalMs: 12_000,
  maxEvents: 40,
  maxParticipants: 12,
  maxFollowUpReopens: 1,
} as const;

export type ConnectZone = "A" | "B";
export type ConnectRole = "host" | "customer" | "waiter" | "manager";
export type JoinableRole = "customer" | "waiter" | "manager";
export type JoinableTableId = "T1" | "T3" | "T6";
export type RequestKind = "late_order" | "missing_item" | "bill" | "assistance";
export type VoucherPercent = 5 | 10 | 15;

export type TableVisualStatus = "AVAILABLE" | "WAITING" | "URGENT" | "DINING" | "DIRTY";

export type ServiceStatus =
  | "needs_assignment"
  | "assigned"
  | "on_the_way"
  | "awaiting_customer"
  | "resolved"
  | "cancelled";

export type VoucherStatus = "none" | "pending" | "approved" | "rejected" | "void";

export type CompletionAction = "food_served" | "bill_delivered" | "assistance_provided";

export type ApprovalStatus = "approved" | "pending" | "denied" | "revoked";

export interface TableRoi {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ConnectTable {
  id: string;
  name: string;
  zone: ConnectZone;
  seats: number;
  roi: TableRoi;
  joinable: boolean;
  seededTag: string;
  guests: number;
  status: TableVisualStatus;
  /** Frozen seeded wait in restaurant minutes for opening fixture (never auto-drifts). */
  seededWaitMinutes: number | null;
  slaMinutes: number;
  foodServed: boolean;
  /** Simulated POS bill when already dining (e.g. Meja 3 Rp340.000). */
  billIdr: number | null;
  /** Trusted estimated check for voucher math = guests * Rp85.000. */
  estimatedCheckIdr: number;
  /** True once a voucher has been approved for this table visit (enforces one-time cap). */
  voucherApprovedForVisit: boolean;
  recommendedRequest: RequestKind | null;
  fixtureSummary: string;
}

export interface ConnectStaffMember {
  id: string;
  name: string;
  zone: ConnectZone;
  available: boolean;
  /** Non-null when an approved real phone waiter is bound to this demo staff seat. */
  connectedParticipantId: string | null;
  connectedLabel: string | null;
}

export interface VoucherProposal {
  status: VoucherStatus;
  version: number;
  proposedPct: VoucherPercent | null;
  /** Pending estimate before confirmation — kept strictly separate from committedAmountIdr. */
  proposedAmountIdr: number;
  approvedPct: VoucherPercent | null;
  /** Committed simulated cost in integer IDR (0 until explicitly approved). */
  committedAmountIdr: number;
  /** Internal copilot rationale — never projected to customers. */
  internalReason: string | null;
  /** Approved customer-facing summary — null unless status === "approved". */
  customerOfferText: string | null;
  decidedBy: string | null;
  decidedAtMs: number | null;
  voidReason: string | null;
}

export interface ServiceRequest {
  id: string;
  runId: string;
  tableId: JoinableTableId;
  tableName: string;
  zone: ConnectZone;
  kind: RequestKind;
  kindLabel: string;
  /** Lower is higher priority (1 = late_order, 2 = missing_item, 3 = bill/assistance). */
  priorityRank: number;
  urgency: "urgent" | "standard";
  source: "paired_phone" | "virtual_phone" | "sample_guest";
  createdByParticipantId: string;
  createdAtMs: number;
  acknowledgedAtMs: number | null;
  completedByStaffAtMs: number | null;
  resolvedAtMs: number | null;
  cancelledAtMs: number | null;
  serviceStatus: ServiceStatus;
  serviceVersion: number;
  assignedStaffId: string | null;
  assignedStaffName: string | null;
  assignmentReason: string;
  completionAction: CompletionAction;
  reopenCount: number;
  priorAttemptNote: string | null;
  customerFeedback: "none" | "confirmed" | "needs_help" | "cancelled";
  voucher: VoucherProposal;
}

export interface ParticipantRecord {
  id: string;
  role: ConnectRole;
  requestedRole: JoinableRole | null;
  tableId: JoinableTableId | null;
  staffId: string | null;
  label: string;
  connected: boolean;
  simulated: boolean;
  pairingPhrase: string | null;
  approvalStatus: ApprovalStatus;
  joinedAtMs: number;
  lastSeenAtMs: number;
}

export interface ConnectEvent {
  id: string;
  revision: number;
  atMs: number;
  requestId: string | null;
  tableId: string | null;
  actorLabel: string;
  summary: string;
  visibility: "all" | "staff_and_up" | "manager_and_up";
}

export interface DedupeEntry {
  commandId: string;
  ok: boolean;
  code?: CommandResult["code"];
  message?: string;
  requestId?: string;
  revision: number;
}

export interface RoomState {
  roomId: string;
  runId: string;
  revision: number;
  createdAtMs: number;
  expiresAtMs: number;
  ended: boolean;
  endedReason: string | null;
  mode: "local" | "relay";
  inviteTableId: JoinableTableId;
  tables: Record<string, ConnectTable>;
  staff: Record<string, ConnectStaffMember>;
  requests: ServiceRequest[];
  participants: Record<string, ParticipantRecord>;
  events: ConnectEvent[];
  dedupe: Record<string, DedupeEntry>;
  lastPulseTableId: string | null;
  lastPulseAtMs: number | null;
  nextRequestSeq: number;
  nextEventSeq: number;
}

export interface CommandActor {
  participantId: string;
  role: ConnectRole;
  approvalStatus: ApprovalStatus;
  tableId: JoinableTableId | null;
  staffId: string | null;
  label: string;
  source: "paired_phone" | "virtual_phone" | "host";
}

export type ConnectCommandPayload =
  | { type: "CREATE_REQUEST"; kind: RequestKind; tableId?: JoinableTableId; asSampleGuest?: boolean }
  | { type: "CANCEL_REQUEST"; requestId: string }
  | { type: "WAITER_ACCEPT"; requestId: string; actingStaffId?: string }
  | { type: "WAITER_COMPLETE"; requestId: string; actingStaffId?: string }
  | { type: "CUSTOMER_CONFIRM"; requestId: string }
  | { type: "CUSTOMER_NEEDS_HELP"; requestId: string }
  | { type: "MANAGER_DECIDE_VOUCHER"; requestId: string; decision: "approve" | "reject"; pct?: VoucherPercent }
  | { type: "HOST_ASSIGN_WAITER"; requestId: string; staffId: string }
  | { type: "HOST_TOGGLE_STAFF_AVAILABILITY"; staffId: string; available: boolean }
  | { type: "HOST_SET_INVITE_TABLE"; tableId: JoinableTableId }
  | { type: "HOST_RESOLVE_ROLE_REQUEST"; participantId: string; allow: boolean; staffId?: string }
  | { type: "HOST_REMOVE_PARTICIPANT"; participantId: string }
  | { type: "HOST_RESTART_SCENARIO" }
  | { type: "HOST_END_SESSION" };

export type ConnectCommand = ConnectCommandPayload & {
  v: typeof CONNECT_PROTOCOL_VERSION;
  commandId: string;
  runId: string;
  expectedVersion?: number;
};

export interface CommandResult {
  ok: boolean;
  code?:
    | "DUPLICATE"
    | "UNAUTHORIZED"
    | "STALE_RUN"
    | "VERSION_CONFLICT"
    | "INVALID_STATE"
    | "NOT_FOUND"
    | "ROOM_ENDED"
    | "ROOM_EXPIRED"
    | "INVALID_INPUT";
  message?: string;
  requestId?: string;
  revision: number;
}

// ---------------------------------------------------------------------------
// Strict Role-Filtered View Projections (never leak private fields to lower roles)
// ---------------------------------------------------------------------------

export interface CustomerTableView {
  id: JoinableTableId;
  name: string;
  zone: ConnectZone;
  guests: number;
  status: TableVisualStatus;
  seededWaitMinutes: number | null;
  slaMinutes: number;
  billIdr: number | null;
  recommendedRequest: RequestKind | null;
  seededTag: string;
}

export interface CustomerRequestView {
  id: string;
  tableId: JoinableTableId;
  tableName: string;
  kind: RequestKind;
  kindLabel: string;
  createdAtMs: number;
  acknowledgedAtMs: number | null;
  completedByStaffAtMs: number | null;
  resolvedAtMs: number | null;
  cancelledAtMs: number | null;
  serviceStatus: ServiceStatus;
  serviceVersion: number;
  assignedStaffName: string | null;
  completionAction: CompletionAction;
  reopenCount: number;
  customerFeedback: "none" | "confirmed" | "needs_help" | "cancelled";
  /** ONLY populated when manager explicitly approved an offer. Null if pending/rejected/void. */
  approvedOffer: {
    pct: VoucherPercent;
    amountIdr: number;
    text: string;
  } | null;
}

export interface WaiterTaskView {
  id: string;
  tableId: JoinableTableId;
  tableName: string;
  zone: ConnectZone;
  kind: RequestKind;
  kindLabel: string;
  urgency: "urgent" | "standard";
  createdAtMs: number;
  acknowledgedAtMs: number | null;
  completedByStaffAtMs: number | null;
  resolvedAtMs: number | null;
  serviceStatus: ServiceStatus;
  serviceVersion: number;
  assignedStaffId: string | null;
  assignedStaffName: string | null;
  assignmentReason: string;
  completionAction: CompletionAction;
  reopenCount: number;
  priorAttemptNote: string | null;
}

export interface ProjectedParticipant {
  id: string;
  role: ConnectRole;
  requestedRole: JoinableRole | null;
  tableId: JoinableTableId | null;
  staffId: string | null;
  label: string;
  connected: boolean;
  simulated: boolean;
  pairingPhrase: string | null;
  approvalStatus: ApprovalStatus;
}

export interface ConnectRoomView {
  v: typeof CONNECT_PROTOCOL_VERSION;
  serverNowMs: number;
  room: {
    roomId: string;
    runId: string;
    revision: number;
    createdAtMs: number;
    expiresAtMs: number;
    ended: boolean;
    endedReason: string | null;
    mode: "local" | "relay";
    inviteTableId: JoinableTableId;
    lastPulseTableId: string | null;
    lastPulseAtMs: number | null;
  };
  viewer: {
    participantId: string;
    role: ConnectRole;
    requestedRole: JoinableRole | null;
    approvalStatus: ApprovalStatus;
    tableId: JoinableTableId | null;
    staffId: string | null;
    label: string;
    pairingPhrase: string | null;
  };
  /** Populated for customer only (their own table). */
  customerTable: CustomerTableView | null;
  /** Populated for customer only (their own table's requests). */
  customerRequests: CustomerRequestView[];
  /** Populated for waiter only (their assigned tasks). */
  waiterTasks: WaiterTaskView[];
  /** Populated for waiter/manager/host (empty for customer). */
  tables: ConnectTable[];
  /** Populated for manager/host only (empty for customer & waiter). */
  requests: ServiceRequest[];
  /** Populated for waiter/manager/host (empty for customer). */
  staff: ConnectStaffMember[];
  /** Connected participant summary (full details for host; count/self for others). */
  connectedCount: number;
  participants: ProjectedParticipant[];
  /** Role-filtered event timeline. */
  events: ConnectEvent[];
}

export interface InviteInfo {
  inviteToken: string;
  roomId: string;
  tableId: JoinableTableId;
  tableName: string;
  zone: ConnectZone;
  expiresAtMs: number;
  active: boolean;
}

export type ConnectionState =
  | "idle"
  | "local_demo"
  | "connecting"
  | "waiting_for_phone"
  | "paired"
  | "reconnecting"
  | "offline"
  | "ended";

export interface ConnectTransport {
  readonly mode: "local" | "relay";
  getConnectionState(): ConnectionState;
  getView(): ConnectRoomView | null;
  subscribe(listener: () => void): () => void;
  sendCommand(cmd: ConnectCommandPayload, expectedVersion?: number, commandId?: string): Promise<CommandResult>;
  disconnect(): void;
}
