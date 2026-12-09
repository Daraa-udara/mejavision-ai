// Deterministic local agent: same tools, same trace format, same HITL gates as
// the Claude path. Used when no ANTHROPIC_API_KEY is configured so the demo
// works offline and is reproducible for judges.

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

let seq = 0;
const step = (s: Omit<TraceStep, "id">): TraceStep => ({ ...s, id: `l${Date.now().toString(36)}${seq++}` });

export function runLocalPlanner(goalRaw: string, snap: FloorSnapshot): AgentResponse {
  const goal = goalRaw.trim() || "Auto-analyze current floor state";
  const trace: TraceStep[] = [];
  const budget = parseBudgetIdr(goal);
  const zoneFocus = goal.match(/zone\s+([AB])\b/i)?.[1]?.toUpperCase() as "A" | "B" | undefined;
  const sla = snap.settings.slaSeconds;

  trace.push(step({ kind: "goal", title: goal }));
  const subtasks = [
    "Read live CV telemetry (states, wait & dirty-idle timers, queue)",
    "Read staff roster, payroll rates and kitchen backlog",
    "Escalate kitchen priority for tables near/over SLA (autonomous, low-stakes)",
    "Draft recovery vouchers for SLA breaches (needs approval)",
    "Rebalance staff toward the bottleneck zone within budget (needs approval)",
    "Summarize expected revenue protected vs. cost",
  ];
  trace.push(
    step({
      kind: "plan",
      title: "Task decomposition",
      detail: subtasks.map((s, i) => `${i + 1}. ${s}`).join("\n") +
        (budget ? `\nConstraint: extra payroll ≤ ${formatIdr(budget)}` : "") +
        (zoneFocus ? `\nFocus: Zone ${zoneFocus}` : ""),
    }),
  );

  // 1-2: read tools
  trace.push(step({ kind: "tool_call", title: "inspect_floor_telemetry()", tool: "inspect_floor_telemetry" }));
  const tele = runReadTool("inspect_floor_telemetry", snap);
  const urgent = snap.tables.filter((t) => t.status === "URGENT");
  const nearing = snap.tables.filter((t) => t.status === "WAITING" && t.waitSec >= sla * 0.6);
  const dirty = snap.tables.filter((t) => t.status === "DIRTY");
  trace.push(
    step({
      kind: "tool_result",
      title: `${urgent.length} urgent · ${nearing.length} near SLA · ${dirty.length} dirty · queue ${snap.queueDepth}`,
      tool: "inspect_floor_telemetry",
      data: tele,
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
    const action: AgentAction = { tool: "trigger_kitchen_prep_priority", input: { table_id: t.id, priority_level: level } };
    autoActions.push(action);
    trace.push(
      step({
        kind: "tool_call",
        title: `trigger_kitchen_prep_priority(${t.id}, ${level})`,
        tool: "trigger_kitchen_prep_priority",
        detail: `${t.name} waited ${t.waitSec}s vs SLA ${sla}s. Low-stakes & reversible → executed autonomously.`,
      }),
    );
  }

  // 4-5: gated drafts
  const pending: PendingAction[] = [];
  let n = 0;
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
        reason: `Waited ${t.waitSec}s (${Math.round((t.waitSec / sla) * 100)}% of SLA) with no food detected on the table surface.`,
      },
    };
    pending.push(
      assessAction(
        `local_${++n}`,
        action,
        snap,
        `CV shows ${t.name} seated ${t.waitSec}s with zero tableware/plates detected — past the ${sla}s SLA. A ${pct}% voucher keeps a ${Math.max(1, t.guests)}-guest table from walking away.`,
        budget,
      ),
    );
  }

  const zonePressure = (z: "A" | "B") =>
    snap.tables.filter((t) => t.zone === z).reduce((a, t) => a + (t.status === "URGENT" ? 2 : t.status === "DIRTY" ? 1.5 : t.status === "WAITING" ? 0.5 : 0), 0);
  const pA = zonePressure("A");
  const pB = zonePressure("B");
  const hot: "A" | "B" = zoneFocus ?? (pA >= pB ? "A" : "B");
  const hotPressure = hot === "A" ? pA : pB;
  if (hotPressure >= 2.5 || (dirty.length >= 1 && snap.queueDepth > 0)) {
    // Pick the least-needed on-shift runner/busser outside the hot zone; else call in the on-call runner.
    const candidates = snap.staff
      .filter((s) => (s.role === "runner" || s.role === "busser") && s.zone !== hot)
      .sort((a, b) => Number(b.onShift) - Number(a.onShift) || a.hourlyIdr - b.hourlyIdr);
    const pick = candidates[0];
    if (pick) {
      const remainingBudget = budget === null ? null : budget - snap.committedPayrollIdr;
      let ext = pick.onShift ? (pick.shiftEndsInMins < 60 ? 60 : 0) : 90;
      // Fit the extension inside the budget (round down to 15-minute blocks).
      if (remainingBudget !== null) {
        const maxMins = Math.floor((remainingBudget / pick.hourlyIdr) * 60 / 15) * 15;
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
          rationale: `Zone ${hot} pressure score ${hotPressure.toFixed(1)} (urgent×2 + dirty×1.5) vs Zone ${hot === "A" ? "B" : "A"} ${(hot === "A" ? pB : pA).toFixed(1)}.`,
        },
      };
      if (remainingBudget !== null && remainingBudget <= 0 && !pick.onShift) {
        trace.push(step({ kind: "thought", title: "Budget exhausted", detail: `No payroll headroom left under ${formatIdr(budget!)}; skipping call-in.` }));
      } else {
        pending.push(
          assessAction(
            `local_${++n}`,
            action,
            snap,
            `Zone ${hot} is the bottleneck: ${snap.tables.filter((t) => t.zone === hot && t.status === "DIRTY").length} dirty tables idle and ${snap.tables.filter((t) => t.zone === hot && t.status === "URGENT").length} urgent while ${snap.queueDepth} parties wait at the door. Moving ${pick.name} cuts dirty-idle time and frees covers.`,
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
        title: `⏸ Awaiting approval: ${p.title}`,
        tool: p.action.tool,
        detail: `Cost ${formatIdr(p.costIdr)} vs protected ${formatIdr(p.protectedIdr)}`,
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
    trace.push(step({ kind: "final", title: "Floor assessment complete", detail: summary }));
    return { status: "completed", engine: "local", trace, pending: [], autoActions, session: null, summary };
  }
  return { status: "awaiting_approval", engine: "local", trace, pending, autoActions, session };
}

export function resumeLocalPlanner(session: AgentSession, decisions: Decision[], snap: FloorSnapshot): AgentResponse {
  const trace: TraceStep[] = [];
  const approved: PendingAction[] = [];
  const rejected: { p: PendingAction; note?: string }[] = [];
  for (const p of session.pending) {
    const d = decisions.find((x) => x.toolUseId === p.toolUseId);
    if (d?.approved) {
      approved.push(p);
      trace.push(step({ kind: "hitl_decision", title: `✓ Approved & executed: ${p.title}`, tool: p.action.tool }));
    } else {
      rejected.push({ p, note: d?.note });
      trace.push(
        step({
          kind: "hitl_decision",
          title: `✗ Rejected: ${p.title}`,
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
  rejected: { p: PendingAction; note?: string }[],
): string {
  const cost = approved.reduce((a, p) => a + p.costIdr, 0);
  const prot = approved.reduce((a, p) => a + p.protectedIdr, 0);
  const lines = [
    `Goal: ${goal}`,
    `• ${autos.length} kitchen-priority escalation(s) executed autonomously.`,
    `• ${approved.length} action(s) approved & executed; ${rejected.length} rejected.`,
  ];
  if (approved.length) lines.push(`• Committed cost ${formatIdr(cost)} protecting ≈${formatIdr(prot)} of at-risk table revenue (${cost ? (prot / cost).toFixed(1) : "∞"}× ROI).`);
  for (const r of rejected) lines.push(`• Respecting rejection of "${r.p.title}"${r.note ? ` (${r.note})` : ""} — will not retry this cycle.`);
  const urgent = snap.tables.filter((t) => t.status === "URGENT").length;
  const dirty = snap.tables.filter((t) => t.status === "DIRTY").length;
  if (!approved.length && !autos.length && urgent === 0 && dirty === 0) {
    lines.push("• Service is on track: no SLA breaches or idle dirty tables. Monitoring continues.");
    if (snap.queueDepth >= 3)
      lines.push(`• Capacity-bound: ${snap.queueDepth} parties queued with tables turning normally. Gains now come from faster dining turnover or a waitlist, not floor fixes.`);
  }
  else lines.push("• Next: re-scan floor in 60s and re-plan if any table stays URGENT.");
  return lines.join("\n");
}
