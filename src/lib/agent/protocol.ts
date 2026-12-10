// Wire protocol between the Copilot panel and /api/agent. Shared by client and server.

import type { Kpis, PosItem, SourceMode, StaffMember, TableStatus, Zone } from "../types";

export interface FloorSnapshotTable {
  id: string;
  name: string;
  zone: Zone;
  status: TableStatus;
  seats: number;
  guests: number;
  waitSec: number;
  diningSec: number;
  dirtySec: number;
  kitchenPriority: string;
  hasVoucher: boolean;
  /** AI Cashflow Supervisor + POS fields (optional for backwards compatibility) */
  posBillIdr?: number;
  /** True when no till is connected and the bill is guests × average check. */
  posEstimated?: boolean;
  posItems?: PosItem[];
  dwellMins?: number;
  isLowYield?: boolean;
  opportunityCostIdr?: number;
  vipExempt?: boolean;
  softUpsellSent?: boolean;
  courtesyReminderSent?: boolean;
  tablewareLabels?: string[];
}

export interface FloorSnapshot {
  capturedAt: string;
  source: SourceMode;
  settings: {
    slaSeconds: number;
    avgCheckIdr: number;
    tableCount: number;
    minSpendIdr?: number;
    maxDwellMins?: number;
    cashflowTimeScale?: number;
  };
  tables: FloorSnapshotTable[];
  queueDepth: number;
  kitchenBacklog: number;
  staff: StaffMember[];
  kpis: Kpis;
  /** Payroll already committed by approved agent actions this session. */
  committedPayrollIdr: number;
}

export type ToolName =
  | "inspect_floor_telemetry"
  | "check_staff_roster_and_pos"
  | "check_table_pos_bills"
  | "calculate_opportunity_cost"
  | "trigger_kitchen_prep_priority"
  | "draft_staff_reassignment"
  | "draft_recovery_voucher"
  | "draft_soft_upsell_offer"
  | "draft_policy_courtesy_reminder"
  | "propose_floor_policy";

/** Tools that change state with financial / customer-facing / staffing impact: execution pauses for a human. */
export const GATED_TOOLS: ReadonlySet<ToolName> = new Set([
  "draft_staff_reassignment",
  "draft_recovery_voucher",
  "draft_soft_upsell_offer",
  "draft_policy_courtesy_reminder",
  "propose_floor_policy",
]);

export interface ReassignmentInput {
  staff_id: string;
  target_zone: Zone;
  shift_extension_mins: number;
  payroll_cost_idr: number;
  rationale: string;
}
export interface VoucherInput {
  table_id: string;
  discount_pct: number;
  max_value_idr: number;
  reason: string;
}
export interface SoftUpsellInput {
  table_id: string;
  offer_name: string;
  offer_price_idr: number;
  estimated_cost_idr: number;
  rationale: string;
}
export interface PolicyReminderInput {
  table_id: string;
  message: string;
  rationale: string;
}
export interface KitchenPriorityInput {
  table_id: string;
  priority_level: "high" | "critical";
}
export interface FloorPolicyInput {
  policy: "pause_walkins" | "prioritize_turnover" | "split_zone_coverage";
  scope: "A" | "B" | "ALL";
  duration_mins: number;
  rationale: string;
}

export type AgentAction =
  | { tool: "draft_staff_reassignment"; input: ReassignmentInput }
  | { tool: "draft_recovery_voucher"; input: VoucherInput }
  | { tool: "draft_soft_upsell_offer"; input: SoftUpsellInput }
  | { tool: "draft_policy_courtesy_reminder"; input: PolicyReminderInput }
  | { tool: "trigger_kitchen_prep_priority"; input: KitchenPriorityInput }
  | { tool: "propose_floor_policy"; input: FloorPolicyInput };

export type TraceKind =
  | "goal"
  | "plan"
  | "thought"
  | "tool_call"
  | "tool_result"
  | "hitl_request"
  | "hitl_decision"
  | "final"
  | "error";

export interface TraceStep {
  id: string;
  kind: TraceKind;
  title: string;
  detail?: string;
  tool?: ToolName;
  data?: unknown;
}

export interface PendingAction {
  toolUseId: string;
  action: AgentAction;
  title: string;
  target: string;
  reasoning: string;
  costIdr: number;
  protectedIdr: number;
  risk: "low" | "medium" | "high";
  warnings: string[];
  evidence?: string;
}

export interface Decision {
  toolUseId: string;
  approved: boolean;
  /** Manager-modified input (Modify path re-approves with changes). */
  modifiedInput?: AgentAction["input"];
  /** Mark table VIP exempt on reject */
  markVipExempt?: boolean;
  note?: string;
}

export interface AgentSession {
  engine: "claude" | "openai" | "local";
  goal: string;
  /** Full Messages transcript or local planner state. */
  messages: unknown[];
  /** Results of non-gated tools from the same turn, held until the human decides. */
  heldResults: { tool_use_id: string; content: string; is_error?: boolean }[];
  pending: PendingAction[];
  iterations: number;
}

export interface AgentRequest {
  goal?: string;
  snapshot: FloorSnapshot;
  session?: AgentSession;
  decisions?: Decision[];
}

export interface AgentResponse {
  status: "awaiting_approval" | "completed" | "error";
  engine: "claude" | "openai" | "local";
  model?: string;
  trace: TraceStep[];
  pending: PendingAction[];
  /** Low-stakes actions the agent executed autonomously; the client commits them. */
  autoActions: AgentAction[];
  session: AgentSession | null;
  summary?: string;
  error?: string;
}
