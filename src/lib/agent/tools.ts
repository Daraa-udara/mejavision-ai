// Tool definitions (Anthropic/OpenAI JSON Schema), read-only tool executors,
// input validation, and the deterministic impact assessor that fills every HITL card.

import type {
  AgentAction,
  FloorPolicyInput,
  FloorSnapshot,
  KitchenPriorityInput,
  PendingAction,
  PolicyReminderInput,
  ReassignmentInput,
  SoftUpsellInput,
  ToolName,
  VoucherInput,
} from "./protocol";

export interface ToolDef {
  name: ToolName;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

export const READ_TOOLS: ReadonlySet<ToolName> = new Set([
  "inspect_floor_telemetry",
  "check_staff_roster_and_pos",
  "check_table_pos_bills",
  "calculate_opportunity_cost",
]);

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "inspect_floor_telemetry",
    description:
      "Read live edge-CV floor telemetry: every table's state (AVAILABLE/WAITING/URGENT/DINING/DIRTY), wait/dining/dirty timers, ROI-Zoom tableware labels, guest counts, door queue depth, and session KPIs. Read-only.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "check_table_pos_bills",
    description:
      "Read live POS bills, ordered items, dwell minutes, minimum-spend policy (Rp/dwell window), and LOW_YIELD/OVERTIME table flags. Read-only.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "calculate_opportunity_cost",
    description:
      "Compute dynamic IDR opportunity cost for overtime low-yield tables blocking waiting queue parties, plus SLA walk-away risk. Read-only.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "check_staff_roster_and_pos",
    description:
      "Read the staff roster (who is on shift, zone, role, hourly payroll rate in IDR, minutes until shift ends) and POS/kitchen backlog. Read-only.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "trigger_kitchen_prep_priority",
    description:
      "Bump a waiting table's ticket in the POS kitchen queue. Low-stakes and reversible: executes immediately without human approval.",
    input_schema: {
      type: "object",
      properties: {
        table_id: { type: "string", description: "Table id, e.g. T1" },
        priority_level: { type: "string", enum: ["high", "critical"] },
      },
      required: ["table_id", "priority_level"],
      additionalProperties: false,
    },
  },
  {
    name: "draft_soft_upsell_offer",
    description:
      "Draft a hospitality-first soft upsell offer (e.g., dessert & coffee pairing) for a LOW_YIELD / OVERTIME table to increase spend gracefully without confronting the guest. REQUIRES manager HITL approval.",
    input_schema: {
      type: "object",
      properties: {
        table_id: { type: "string", description: "Table id, e.g. T2" },
        offer_name: { type: "string", description: "Friendly menu bundle offer" },
        offer_price_idr: { type: "integer", description: "Revenue gained in IDR" },
        estimated_cost_idr: { type: "integer", description: "COGS/promo cost in IDR" },
        rationale: { type: "string", description: "CV + POS evidence supporting this upsell" },
      },
      required: ["table_id", "offer_name", "offer_price_idr", "estimated_cost_idr", "rationale"],
      additionalProperties: false,
    },
  },
  {
    name: "draft_policy_courtesy_reminder",
    description:
      "Draft a polite peak-hour minimum-spend policy courtesy check-in delivered by a floor runner to an overtime low-yield table while guests wait at the door. REQUIRES manager HITL approval.",
    input_schema: {
      type: "object",
      properties: {
        table_id: { type: "string", description: "Table id, e.g. T2" },
        message: { type: "string", description: "Polite hospitality phrasing for runner" },
        rationale: { type: "string", description: "CV + POS + queue justification" },
      },
      required: ["table_id", "message", "rationale"],
      additionalProperties: false,
    },
  },
  {
    name: "draft_staff_reassignment",
    description:
      "Draft moving a staff member to a zone and/or extending their shift. Affects payroll, so it REQUIRES manager HITL approval.",
    input_schema: {
      type: "object",
      properties: {
        staff_id: { type: "string", description: "Roster id, e.g. S1" },
        target_zone: { type: "string", enum: ["A", "B"] },
        shift_extension_mins: { type: "integer", description: "0-120" },
        payroll_cost_idr: { type: "integer", description: "Extra payroll in IDR" },
        rationale: { type: "string", description: "Which live CV metrics triggered this" },
      },
      required: ["staff_id", "target_zone", "shift_extension_mins", "payroll_cost_idr", "rationale"],
      additionalProperties: false,
    },
  },
  {
    name: "draft_recovery_voucher",
    description:
      "Draft a digital apology voucher sent via POS/WhatsApp to a table that exceeded the wait SLA, to prevent a walk-away. REQUIRES manager HITL approval.",
    input_schema: {
      type: "object",
      properties: {
        table_id: { type: "string" },
        discount_pct: { type: "integer", description: "5-25" },
        max_value_idr: { type: "integer", description: "Cap on the voucher value in IDR" },
        reason: { type: "string" },
      },
      required: ["table_id", "discount_pct", "max_value_idr", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_floor_policy",
    description:
      "Propose a bulk floor policy change (pause walk-in seating, prioritize turnover over upsell, split zone coverage). REQUIRES manager HITL approval.",
    input_schema: {
      type: "object",
      properties: {
        policy: { type: "string", enum: ["pause_walkins", "prioritize_turnover", "split_zone_coverage"] },
        scope: { type: "string", enum: ["A", "B", "ALL"] },
        duration_mins: { type: "integer", description: "5-60" },
        rationale: { type: "string" },
      },
      required: ["policy", "scope", "duration_mins", "rationale"],
      additionalProperties: false,
    },
  },
];

const clamp = (n: unknown, lo: number, hi: number, dflt: number): number => {
  const v = typeof n === "number" && Number.isFinite(n) ? n : Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
};
const str = (v: unknown, max = 400): string => (typeof v === "string" ? v.slice(0, max) : "");

/** Validate + clamp a tool input. Returns null if the call is unusable. */
export function normalizeAction(tool: string, raw: unknown, snap: FloorSnapshot): AgentAction | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const tableOk = (id: string) => snap.tables.some((t) => t.id === id);
  switch (tool) {
    case "trigger_kitchen_prep_priority": {
      const table_id = str(r.table_id, 8);
      if (!tableOk(table_id)) return null;
      const input: KitchenPriorityInput = {
        table_id,
        priority_level: r.priority_level === "critical" ? "critical" : "high",
      };
      return { tool, input };
    }
    case "draft_soft_upsell_offer": {
      const table_id = str(r.table_id, 8);
      if (!tableOk(table_id)) return null;
      const price = clamp(r.offer_price_idr, 15_000, 300_000, 65_000);
      const input: SoftUpsellInput = {
        table_id,
        offer_name: str(r.offer_name, 120) || "Artisan Dessert & Signature Coffee Pairing",
        offer_price_idr: price,
        estimated_cost_idr: clamp(r.estimated_cost_idr, 0, Math.round(price * 0.5), Math.round(price * 0.25)),
        rationale: str(r.rationale),
      };
      return { tool, input };
    }
    case "draft_policy_courtesy_reminder": {
      const table_id = str(r.table_id, 8);
      if (!tableOk(table_id)) return null;
      const input: PolicyReminderInput = {
        table_id,
        message:
          str(r.message, 260) ||
          "Polite peak-hour check-in: offer a refill or share our peak minimum-spend seating policy.",
        rationale: str(r.rationale),
      };
      return { tool, input };
    }
    case "draft_staff_reassignment": {
      const staff = snap.staff.find((s) => s.id === str(r.staff_id, 8));
      if (!staff) return null;
      const ext = clamp(r.shift_extension_mins, 0, 120, 0);
      const input: ReassignmentInput = {
        staff_id: staff.id,
        target_zone: r.target_zone === "B" ? "B" : "A",
        shift_extension_mins: ext,
        // Never trust the model's arithmetic for money: recompute from the roster.
        payroll_cost_idr: Math.round((staff.hourlyIdr * ext) / 60),
        rationale: str(r.rationale),
      };
      return { tool, input };
    }
    case "draft_recovery_voucher": {
      const table_id = str(r.table_id, 8);
      if (!tableOk(table_id)) return null;
      const input: VoucherInput = {
        table_id,
        discount_pct: clamp(r.discount_pct, 5, 25, 10),
        max_value_idr: clamp(r.max_value_idr, 5_000, 150_000, 25_000),
        reason: str(r.reason),
      };
      return { tool, input };
    }
    case "propose_floor_policy": {
      const policies = ["pause_walkins", "prioritize_turnover", "split_zone_coverage"] as const;
      const policy = policies.find((p) => p === r.policy) ?? "prioritize_turnover";
      const scope = r.scope === "A" || r.scope === "B" ? r.scope : "ALL";
      const input: FloorPolicyInput = {
        policy,
        scope,
        duration_mins: clamp(r.duration_mins, 5, 60, 15),
        rationale: str(r.rationale),
      };
      return { tool, input };
    }
  }
  return null;
}

export function runReadTool(tool: ToolName, snap: FloorSnapshot): unknown {
  if (tool === "inspect_floor_telemetry") {
    const count = (s: string) => snap.tables.filter((t) => t.status === s).length;
    return {
      captured_at: snap.capturedAt,
      input_mode: snap.source,
      sla_threshold_sec: snap.settings.slaSeconds,
      counts: {
        available: count("AVAILABLE"),
        waiting: count("WAITING"),
        urgent: count("URGENT"),
        dining: count("DINING"),
        dirty: count("DIRTY"),
        low_yield_overtime: snap.tables.filter((t) => t.isLowYield).length,
      },
      door_queue_parties: snap.queueDepth,
      tables: snap.tables.map((t) => ({
        id: t.id,
        name: t.name,
        zone: t.zone,
        status: t.status,
        low_yield_overtime: Boolean(t.isLowYield),
        guests: t.guests,
        seats: t.seats,
        wait_sec: t.waitSec,
        dining_sec: t.diningSec,
        dwell_mins: t.dwellMins ?? 0,
        dirty_idle_sec: t.dirtySec,
        tableware_roi_zoom: t.tablewareLabels ?? [],
        kitchen_priority: t.kitchenPriority,
        voucher_already_sent: t.hasVoucher,
      })),
      session_kpis: {
        sla_compliance_pct: snap.kpis.slaTotal
          ? Math.round((snap.kpis.slaMet / snap.kpis.slaTotal) * 100)
          : null,
        walkaways: snap.kpis.walkaways,
        lost_revenue_idr: snap.kpis.lostRevenueIdr,
        revenue_idr: snap.kpis.revenueIdr,
      },
    };
  }
  if (tool === "check_table_pos_bills") {
    const minSpend = snap.settings.minSpendIdr ?? 50_000;
    const maxDwell = snap.settings.maxDwellMins ?? 120;
    return {
      policy: {
        min_spend_idr: minSpend,
        max_dwell_mins: maxDwell,
      },
      tables: snap.tables
        .filter((t) => t.status === "DINING" || (t.posBillIdr ?? 0) > 0)
        .map((t) => ({
          id: t.id,
          name: t.name,
          zone: t.zone,
          guests: t.guests,
          dwell_mins: t.dwellMins ?? 0,
          pos_bill_idr: t.posBillIdr ?? 0,
          pos_bill_is_estimate: Boolean(t.posEstimated),
          items: (t.posItems ?? []).map((i) => `${i.qty}x ${i.name} (Rp${i.priceIdr.toLocaleString("id-ID")})`),
          vip_exempt: Boolean(t.vipExempt),
          low_yield_flagged: Boolean(t.isLowYield),
          tableware_roi_zoom: t.tablewareLabels ?? [],
        })),
    };
  }
  if (tool === "calculate_opportunity_cost") {
    const avg = snap.settings.avgCheckIdr;
    const lowYield = snap.tables
      .filter((t) => t.isLowYield)
      .map((t) => ({
        table_id: t.id,
        table_name: t.name,
        dwell_mins: t.dwellMins ?? 0,
        pos_bill_idr: t.posBillIdr ?? 0,
        opportunity_cost_idr: t.opportunityCostIdr ?? Math.max(0, Math.max(2, t.guests) * avg - (t.posBillIdr ?? 0)),
      }));
    const slaRisk = snap.tables
      .filter((t) => t.status === "URGENT")
      .map((t) => ({
        table_id: t.id,
        table_name: t.name,
        wait_sec: t.waitSec,
        at_risk_check_idr: Math.max(1, t.guests) * avg,
      }));
    return {
      door_queue_parties: snap.queueDepth,
      total_low_yield_opportunity_cost_idr: lowYield.reduce((a, x) => a + x.opportunity_cost_idr, 0),
      total_sla_walkaway_risk_idr: slaRisk.reduce((a, x) => a + x.at_risk_check_idr, 0),
      low_yield_tables: lowYield,
      sla_risk_tables: slaRisk,
    };
  }
  if (tool === "check_staff_roster_and_pos") {
    return {
      roster: snap.staff.map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        zone: s.zone,
        on_shift: s.onShift,
        hourly_rate_idr: s.hourlyIdr,
        shift_ends_in_mins: s.shiftEndsInMins,
      })),
      pos: {
        avg_check_per_guest_idr: snap.settings.avgCheckIdr,
        min_spend_policy_idr: snap.settings.minSpendIdr ?? 50_000,
        max_dwell_policy_mins: snap.settings.maxDwellMins ?? 120,
        kitchen_backlog_tickets: snap.kitchenBacklog,
        payroll_already_committed_idr: snap.committedPayrollIdr,
      },
    };
  }
  return { error: `unknown read tool ${tool}` };
}

/** Deterministic financial + risk assessment for a gated action (shown on the HITL card). */
export function assessAction(
  toolUseId: string,
  action: AgentAction,
  snap: FloorSnapshot,
  agentReasoning: string,
  payrollBudgetIdr: number | null,
): PendingAction {
  const avg = snap.settings.avgCheckIdr;
  const warnings: string[] = [];
  switch (action.tool) {
    case "draft_soft_upsell_offer": {
      const t = snap.tables.find((x) => x.id === action.input.table_id)!;
      const opp =
        t.opportunityCostIdr ?? Math.max(action.input.offer_price_idr, Math.max(2, t.guests) * avg - (t.posBillIdr ?? 0));
      const cvLabels = (t.tablewareLabels ?? []).join(", ") || "empty cup only";
      if (t.vipExempt) warnings.push(`${t.name} is currently marked VIP Exempt.`);
      if (t.softUpsellSent) warnings.push(`${t.name} already received a soft upsell this visit.`);
      return {
        toolUseId,
        action,
        title: `Soft upsell for ${t.name}: ${action.input.offer_name}`,
        target: `${t.name} · Zone ${t.zone} · ${t.dwellMins ?? 0}m dwell · POS Rp${(t.posBillIdr ?? 0).toLocaleString("id-ID")}`,
        evidence: `CV ROI-Zoom: ${cvLabels} · POS bill Rp${(t.posBillIdr ?? 0).toLocaleString("id-ID")} vs min Rp${(snap.settings.minSpendIdr ?? 50_000).toLocaleString("id-ID")} · Queue: ${snap.queueDepth} parties`,
        reasoning: agentReasoning || action.input.rationale,
        costIdr: action.input.estimated_cost_idr,
        protectedIdr: opp,
        risk: "low",
        warnings,
      };
    }
    case "draft_policy_courtesy_reminder": {
      const t = snap.tables.find((x) => x.id === action.input.table_id)!;
      const opp =
        t.opportunityCostIdr ?? Math.max(avg * 2, Math.max(2, t.guests) * avg - (t.posBillIdr ?? 0));
      const cvLabels = (t.tablewareLabels ?? []).join(", ") || "minimal tableware";
      if (t.vipExempt) warnings.push(`${t.name} is marked VIP Exempt.`);
      if (t.courtesyReminderSent) warnings.push(`A courtesy reminder was already delivered to ${t.name}.`);
      warnings.push("Guest-facing policy touchpoint: requires manager tone review before runner dispatch.");
      return {
        toolUseId,
        action,
        title: `Polite peak-hour policy check-in · ${t.name}`,
        target: `${t.name} · Zone ${t.zone} · ${t.dwellMins ?? 0}m dwell · Queue ${snap.queueDepth} parties`,
        evidence: `CV ROI-Zoom: ${cvLabels} · POS bill Rp${(t.posBillIdr ?? 0).toLocaleString("id-ID")} < Rp${(snap.settings.minSpendIdr ?? 50_000).toLocaleString("id-ID")} policy`,
        reasoning: agentReasoning || action.input.rationale,
        costIdr: 0,
        protectedIdr: opp,
        risk: "medium",
        warnings,
      };
    }
    case "draft_recovery_voucher": {
      const t = snap.tables.find((x) => x.id === action.input.table_id)!;
      const guests = Math.max(1, t.guests);
      const tableRevenue = guests * avg;
      const cost = Math.min(action.input.max_value_idr, Math.round((tableRevenue * action.input.discount_pct) / 100));
      if (t.hasVoucher) warnings.push("This table already received a voucher this visit.");
      if (t.status !== "URGENT" && t.status !== "WAITING") warnings.push(`Table is ${t.status}, not waiting.`);
      return {
        toolUseId,
        action,
        title: `Issue ${action.input.discount_pct}% recovery voucher to ${t.name}`,
        target: `${t.name} · Zone ${t.zone} · ${guests} guests · waited ${Math.round(t.waitSec / 60)} min`,
        evidence: `CV: ${guests} seated, 0 plates detected after ${Math.round(t.waitSec / 60)} min (SLA ${Math.round(snap.settings.slaSeconds / 60)} min)`,
        reasoning: agentReasoning || action.input.reason,
        costIdr: cost,
        protectedIdr: tableRevenue,
        risk: t.status === "URGENT" ? "high" : cost > tableRevenue * 0.2 ? "medium" : "low",
        warnings,
      };
    }
    case "draft_staff_reassignment": {
      const s = snap.staff.find((x) => x.id === action.input.staff_id)!;
      const zoneTables = snap.tables.filter((t) => t.zone === action.input.target_zone);
      const atRisk = zoneTables.filter((t) => t.status === "URGENT" || t.status === "DIRTY");
      const protectedIdr = atRisk.reduce((a, t) => a + Math.max(2, t.guests || t.seats / 2) * avg, 0);
      if (!s.onShift) warnings.push(`${s.name} is off-shift (on-call): approving calls them in.`);
      if (payrollBudgetIdr !== null && snap.committedPayrollIdr + action.input.payroll_cost_idr > payrollBudgetIdr)
        warnings.push(`Exceeds the stated overtime budget of Rp${payrollBudgetIdr.toLocaleString("id-ID")}.`);
      return {
        toolUseId,
        action,
        title: `Reassign ${s.role} ${s.name} to Zone ${action.input.target_zone}${
          action.input.shift_extension_mins ? ` + extend shift ${action.input.shift_extension_mins} min` : ""
        }`,
        target: `${s.name} (${s.id}) · ${s.zone} → Zone ${action.input.target_zone}`,
        evidence: `Zone ${action.input.target_zone}: ${atRisk.length} tables at SLA/dirty risk · Queue ${snap.queueDepth}`,
        reasoning: agentReasoning || action.input.rationale,
        costIdr: action.input.payroll_cost_idr,
        protectedIdr,
        risk: action.input.shift_extension_mins > 60 || !s.onShift ? "medium" : "low",
        warnings,
      };
    }
    case "propose_floor_policy": {
      const scoped = snap.tables.filter((t) => action.input.scope === "ALL" || t.zone === action.input.scope);
      const labels: Record<string, string> = {
        pause_walkins: "Pause walk-in seating",
        prioritize_turnover: "Prioritize table turnover over upsell",
        split_zone_coverage: "Split zone coverage",
      };
      const cost = action.input.policy === "pause_walkins" ? Math.round(scoped.length * 0.15 * 2.6 * avg) : 0;
      const protectedIdr = scoped
        .filter((t) => t.status === "URGENT" || t.status === "DIRTY")
        .reduce((a, t) => a + Math.max(2, t.guests) * avg, 0);
      if (action.input.policy === "pause_walkins") warnings.push("Turns walk-in guests away for the duration.");
      return {
        toolUseId,
        action,
        title: `${labels[action.input.policy]} · ${action.input.scope === "ALL" ? "whole floor" : `Zone ${action.input.scope}`} · ${action.input.duration_mins} min`,
        target: `${scoped.length} tables affected`,
        reasoning: agentReasoning || action.input.rationale,
        costIdr: cost,
        protectedIdr,
        risk: action.input.policy === "pause_walkins" ? "high" : "medium",
        warnings,
      };
    }
    case "trigger_kitchen_prep_priority": {
      const t = snap.tables.find((x) => x.id === action.input.table_id)!;
      return {
        toolUseId,
        action,
        title: `Kitchen priority ${action.input.priority_level} for ${t.name}`,
        target: t.name,
        reasoning: agentReasoning,
        costIdr: 0,
        protectedIdr: Math.max(1, t.guests) * avg,
        risk: "low",
        warnings,
      };
    }
  }
}

/** Pull "Rp300,000" / "Rp 300.000" / "300k" style budgets out of a goal. */
export function parseBudgetIdr(goal: string): number | null {
  const m = goal.match(/rp\s?([\d.,]+)\s*(k|rb|ribu|jt|juta)?/i) ?? goal.match(/([\d.,]+)\s*(k|rb|ribu|jt|juta)\b/i);
  if (!m) return null;
  let n = Number(m[1].replace(/[.,](?=\d{3}\b)/g, "").replace(",", "."));
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "k" || unit === "rb" || unit === "ribu") n *= 1_000;
  if (unit === "jt" || unit === "juta") n *= 1_000_000;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
