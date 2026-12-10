// Deterministic local agent: same tools, same trace format, same HITL gates as
// Claude/OpenAI. Runs when no API key is configured so judges get reliable,
// multi-step reasoning offline.

import type {
  AgentAction,
  AgentResponse,
  AgentSession,
  Decision,
  FloorSnapshot,
  PendingAction,
  TraceStep,
} from "./protocol";
import { assessAction, parseBudgetIdr, runReadTool } from "./tools";
import { formatIdr } from "../economics";

/** "12 min" or "45 s" for a duration in seconds. */
const mins = (sec: number) => (sec >= 60 ? `${Math.round(sec / 60)} min` : `${Math.round(sec)} s`);

let seq = 0;
const step = (s: Omit<TraceStep, "id">): TraceStep => ({ ...s, id: `l${Date.now().toString(36)}${seq++}` });

export function runLocalPlanner(goalRaw: string, snap: FloorSnapshot): AgentResponse {
  const goal = goalRaw.trim() || "Run Floor & Cashflow Audit";
  const trace: TraceStep[] = [];
  const budget = parseBudgetIdr(goal);
  const zoneFocus = goal.match(/zone\s+([AB])\b/i)?.[1]?.toUpperCase() as "A" | "B" | undefined;
  const sla = snap.settings.slaSeconds;
  const minSpend = snap.settings.minSpendIdr ?? 50_000;
  const maxDwell = snap.settings.maxDwellMins ?? 120;

  trace.push(step({ kind: "goal", title: goal }));
  const subtasks = [
    "Inspect live Edge-CV floor telemetry (states, wait/dirty timers, ROI-Zoom tableware, queue)",
    "Cross-check table POS bills against minimum-spend policy & calculate opportunity cost",
    "Escalate kitchen prep priority for tables near/over SLA (autonomous, low-stakes)",
    "Draft hospitality soft upsell or policy check-in for LOW_YIELD / OVERTIME tables (HITL gate)",
    "Draft SLA recovery vouchers & zone runner rebalancing within budget (HITL gate)",
    "Summarize projected revenue protected vs. committed cost",
  ];
  trace.push(
    step({
      kind: "plan",
      title: "Task decomposition",
      detail:
        subtasks.map((s, i) => `${i + 1}. ${s}`).join("\n") +
        (budget ? `\nConstraint: extra payroll ≤ ${formatIdr(budget)}` : "") +
        (zoneFocus ? `\nFocus: Zone ${zoneFocus}` : ""),
    }),
  );

  // 1: inspect_floor_telemetry
  trace.push(step({ kind: "tool_call", title: "inspect_floor_telemetry()", tool: "inspect_floor_telemetry" }));
  const tele = runReadTool("inspect_floor_telemetry", snap);
  const urgent = snap.tables.filter((t) => t.status === "URGENT");
  const nearing = snap.tables.filter((t) => t.status === "WAITING" && t.waitSec >= sla * 0.6);
  const dirty = snap.tables.filter((t) => t.status === "DIRTY");
  const lowYield = snap.tables.filter((t) => t.isLowYield && !t.vipExempt);
  trace.push(
    step({
      kind: "tool_result",
      title: `${urgent.length} urgent · ${lowYield.length} low-yield/overtime · ${dirty.length} dirty · queue ${snap.queueDepth}`,
      tool: "inspect_floor_telemetry",
      data: tele,
    }),
  );

  // 2: check_table_pos_bills + calculate_opportunity_cost + check_staff_roster_and_pos
  trace.push(step({ kind: "tool_call", title: "check_table_pos_bills()", tool: "check_table_pos_bills" }));
  const posBills = runReadTool("check_table_pos_bills", snap);
  trace.push(
    step({
      kind: "tool_result",
      title: `Policy ${formatIdr(minSpend)} / ${maxDwell}m · ${lowYield.length} table(s) below yield threshold`,
      tool: "check_table_pos_bills",
      data: posBills,
    }),
  );

  trace.push(step({ kind: "tool_call", title: "calculate_opportunity_cost()", tool: "calculate_opportunity_cost" }));
  const opp = runReadTool("calculate_opportunity_cost", snap) as {
    total_low_yield_opportunity_cost_idr: number;
    total_sla_walkaway_risk_idr: number;
  };
  trace.push(
    step({
      kind: "tool_result",
      title: `Opportunity cost ${formatIdr(opp.total_low_yield_opportunity_cost_idr)} · SLA walk-away risk ${formatIdr(opp.total_sla_walkaway_risk_idr)}`,
      tool: "calculate_opportunity_cost",
      data: opp,
    }),
  );

  trace.push(step({ kind: "tool_call", title: "check_staff_roster_and_pos()", tool: "check_staff_roster_and_pos" }));
  const roster = runReadTool("check_staff_roster_and_pos", snap);
  const onShift = snap.staff.filter((s) => s.onShift);
  trace.push(
    step({
      kind: "tool_result",
      title: `${onShift.length} on shift · kitchen backlog ${snap.kitchenBacklog} tickets`,
      tool: "check_staff_roster_and_pos",
      data: roster,
    }),
  );

  // 3: autonomous kitchen priority
  const autoActions: AgentAction[] = [];
  for (const t of [...urgent, ...nearing]) {
    if (t.kitchenPriority === "critical" || (t.status === "WAITING" && t.kitchenPriority === "high")) continue;
    const level = t.status === "URGENT" ? "critical" : "high";
    const action: AgentAction = {
      tool: "trigger_kitchen_prep_priority",
      input: { table_id: t.id, priority_level: level },
    };
    autoActions.push(action);
    trace.push(
      step({
        kind: "tool_call",
        title: `trigger_kitchen_prep_priority(${t.id}, ${level})`,
        tool: "trigger_kitchen_prep_priority",
        detail: `${t.name} waited ${mins(t.waitSec)} vs the ${mins(sla)} SLA. Low-stakes & reversible → executed autonomously.`,
      }),
    );
  }

  // 4: Gated Cashflow Supervisor drafts (LOW_YIELD / OVERTIME tables)
  const pending: PendingAction[] = [];
  let n = 0;

  for (const t of lowYield) {
    if (zoneFocus && t.zone !== zoneFocus) continue;
    if (!t.softUpsellSent) {
      const action: AgentAction = {
        tool: "draft_soft_upsell_offer",
        input: {
          table_id: t.id,
          offer_name: "Artisan Dessert & Signature Coffee Pairing",
          offer_price_idr: 65_000,
          estimated_cost_idr: 16_000,
          rationale: `${t.name} has dwelled ${t.dwellMins ?? maxDwell}m with POS bill ${formatIdr(t.posBillIdr ?? 0)} (< ${formatIdr(minSpend)}/${maxDwell}m rule) while ${snap.queueDepth} parties wait. ROI-Zoom shows minimal tableware (${(t.tablewareLabels ?? ["cup"]).join(", ")}). A warm soft upsell preserves hospitality and closes the yield gap.`,
        },
      };
      pending.push(assessAction(`local_${++n}`, action, snap, action.input.rationale, budget));
    } else if (!t.courtesyReminderSent) {
      const action: AgentAction = {
        tool: "draft_policy_courtesy_reminder",
        input: {
          table_id: t.id,
          message: `Friendly check-in at ${t.name}: offer a refill or politely note our peak-hour ${formatIdr(minSpend)}/${Math.round(maxDwell / 60)}h seating policy while ${snap.queueDepth} parties wait.`,
          rationale: `${t.name} remains below minimum spend after soft upsell window with ${snap.queueDepth} queued parties.`,
        },
      };
      pending.push(assessAction(`local_${++n}`, action, snap, action.input.rationale, budget));
    }
  }

  // 5: Gated SLA recovery vouchers
  for (const t of urgent) {
    if (t.hasVoucher) continue;
    if (zoneFocus && t.zone !== zoneFocus) continue;
    const pct = t.waitSec > sla * 1.5 ? 15 : 10;
    const action: AgentAction = {
      tool: "draft_recovery_voucher",
      input: {
        table_id: t.id,
        discount_pct: pct,
        max_value_idr: 25_000,
        reason: `Waited ${mins(t.waitSec)} (${Math.round((t.waitSec / sla) * 100)}% of SLA) with no food detected on the table surface.`,
      },
    };
    pending.push(
      assessAction(
        `local_${++n}`,
        action,
        snap,
        `CV shows ${t.name} seated ${mins(t.waitSec)} with zero tableware/plates detected — past the ${mins(sla)} SLA. A ${pct}% voucher keeps a ${Math.max(1, t.guests)}-guest table from walking away.`,
        budget,
      ),
    );
  }

  // 6: Gated staff reassignment
  const zonePressure = (z: "A" | "B") =>
    snap.tables
      .filter((t) => t.zone === z)
      .reduce(
        (a, t) =>
          a + (t.status === "URGENT" ? 2 : t.status === "DIRTY" ? 1.5 : t.status === "WAITING" ? 0.5 : 0),
        0,
      );
  const pA = zonePressure("A");
  const pB = zonePressure("B");
  const hot: "A" | "B" = zoneFocus ?? (pA >= pB ? "A" : "B");
  const hotPressure = hot === "A" ? pA : pB;

  if (hotPressure >= 2.5 || (dirty.length >= 1 && snap.queueDepth > 0)) {
    const candidates = snap.staff
      .filter((s) => (s.role === "runner" || s.role === "busser") && s.zone !== hot)
      .sort((a, b) => Number(b.onShift) - Number(a.onShift) || a.hourlyIdr - b.hourlyIdr);
    const pick = candidates[0];
    if (pick) {
      const remainingBudget = budget === null ? null : budget - snap.committedPayrollIdr;
      let ext = pick.onShift ? (pick.shiftEndsInMins < 60 ? 60 : 0) : 90;
      if (remainingBudget !== null) {
        const maxMins = Math.floor(((remainingBudget / pick.hourlyIdr) * 60) / 15) * 15;
        ext = Math.max(0, Math.min(ext, maxMins));
      }
      const cost = Math.round((pick.hourlyIdr * ext) / 60);
      const action: AgentAction = {
        tool: "draft_staff_reassignment",
        input: {
          staff_id: pick.id,
          target_zone: hot,
          shift_extension_mins: ext,
          payroll_cost_idr: cost,
          rationale: `Zone ${hot} pressure score ${hotPressure.toFixed(1)} vs Zone ${hot === "A" ? "B" : "A"} ${(hot === "A" ? pB : pA).toFixed(1)}.`,
        },
      };
      if (remainingBudget !== null && remainingBudget <= 0 && !pick.onShift) {
        trace.push(
          step({
            kind: "thought",
            title: "Budget exhausted",
            detail: `No payroll headroom left under ${formatIdr(budget!)}; skipping call-in.`,
          }),
        );
      } else {
        pending.push(
          assessAction(
            `local_${++n}`,
            action,
            snap,
            `Zone ${hot} has ${snap.tables.filter((t) => t.zone === hot && t.status === "DIRTY").length} dirty and ${snap.tables.filter((t) => t.zone === hot && t.status === "URGENT").length} urgent tables while ${snap.queueDepth} parties wait at the door. Dispatching ${pick.name} cuts dirty-idle time and protects revenue.`,
            budget,
          ),
        );
      }
    }
  }

  if (snap.queueDepth >= 3 && dirty.length >= 2) {
    const action: AgentAction = {
      tool: "propose_floor_policy",
      input: {
        policy: "prioritize_turnover",
        scope: "ALL",
        duration_mins: 20,
        rationale: `${snap.queueDepth} parties queued while ${dirty.length} tables sit dirty: reset tables before upselling dessert.`,
      },
    };
    pending.push(assessAction(`local_${++n}`, action, snap, action.input.rationale, budget));
  }

  for (const p of pending) {
    trace.push(
      step({
        kind: "hitl_request",
        title: `⏸ Awaiting manager approval: ${p.title}`,
        tool: p.action.tool,
        detail: `Action cost ${formatIdr(p.costIdr)} vs opportunity/revenue protected ${formatIdr(p.protectedIdr)}`,
      }),
    );
  }

  const session: AgentSession = {
    engine: "local",
    goal,
    messages: [{ budget, autoCount: autoActions.length }],
    heldResults: [],
    pending,
    iterations: 1,
  };

  if (pending.length === 0) {
    const summary = buildSummary(goal, snap, autoActions, [], []);
    trace.push(step({ kind: "final", title: "Floor & Cashflow audit complete", detail: summary }));
    return { status: "completed", engine: "local", trace, pending: [], autoActions, session: null, summary };
  }
  return { status: "awaiting_approval", engine: "local", trace, pending, autoActions, session };
}

export function resumeLocalPlanner(
  session: AgentSession,
  decisions: Decision[],
  snap: FloorSnapshot,
): AgentResponse {
  const trace: TraceStep[] = [];
  const approved: PendingAction[] = [];
  const rejected: { p: PendingAction; note?: string; vip?: boolean }[] = [];
  for (const p of session.pending) {
    const d = decisions.find((x) => x.toolUseId === p.toolUseId);
    if (d?.approved) {
      approved.push(p);
      trace.push(step({ kind: "hitl_decision", title: `✓ Approved & executed: ${p.title}`, tool: p.action.tool }));
    } else {
      rejected.push({ p, note: d?.note, vip: d?.markVipExempt });
      trace.push(
        step({
          kind: "hitl_decision",
          title: `${d?.markVipExempt ? "★ VIP Exempt" : "✗ Rejected"}: ${p.title}`,
          tool: p.action.tool,
          detail: d?.note ? `Manager note: ${d.note}` : undefined,
        }),
      );
    }
  }
  const meta = (session.messages[0] ?? {}) as { autoCount?: number };
  const summary = buildSummary(session.goal, snap, new Array(meta.autoCount ?? 0), approved, rejected);
  trace.push(step({ kind: "final", title: "Execution summary", detail: summary }));
  return { status: "completed", engine: "local", trace, pending: [], autoActions: [], session: null, summary };
}

function buildSummary(
  goal: string,
  snap: FloorSnapshot,
  autos: unknown[],
  approved: PendingAction[],
  rejected: { p: PendingAction; note?: string; vip?: boolean }[],
): string {
  const cost = approved.reduce((a, p) => a + p.costIdr, 0);
  const prot = approved.reduce((a, p) => a + p.protectedIdr, 0);
  const lines = [
    `Goal: ${goal}`,
    `• ${autos.length} kitchen-priority escalation(s) executed autonomously.`,
    `• ${approved.length} action(s) approved & executed; ${rejected.length} rejected.`,
  ];
  if (approved.length) {
    lines.push(
      `• Committed cost ${formatIdr(cost)} protecting ≈${formatIdr(prot)} of at-risk table revenue (${
        cost ? (prot / cost).toFixed(1) : "∞"
      }× ROI).`,
    );
  }
  for (const r of rejected) {
    lines.push(
      `• ${r.vip ? "Marked VIP exempt and skipped" : "Respecting rejection of"} "${r.p.title}"${
        r.note ? ` (${r.note})` : ""
      } — will not retry this cycle.`,
    );
  }
  const urgent = snap.tables.filter((t) => t.status === "URGENT").length;
  const dirty = snap.tables.filter((t) => t.status === "DIRTY").length;
  const lowYield = snap.tables.filter((t) => t.isLowYield && !t.vipExempt).length;
  if (!approved.length && !autos.length && urgent === 0 && dirty === 0 && lowYield === 0) {
    lines.push("• Floor & Cashflow are healthy: no SLA breaches, idle dirty tables, or overtime yield gaps.");
  } else {
    lines.push("• Next: continue live Edge-CV & POS monitoring and re-plan if SLA or yield thresholds trigger.");
  }
  return lines.join("\n");
}
