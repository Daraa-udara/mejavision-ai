// Claude-backed floor copilot: a manual Messages API tool loop, because the
// loop must PAUSE at gated tools and resume only after a human decides.
// The full transcript (thinking blocks included, unchanged) round-trips through
// the client inside AgentSession so the route stays stateless.

import Anthropic from "@anthropic-ai/sdk";
import type {
  AgentAction,
  AgentResponse,
  AgentSession,
  Decision,
  FloorSnapshot,
  PendingAction,
  ToolName,
  TraceStep,
} from "./protocol";
import { GATED_TOOLS } from "./protocol";
import { READ_TOOLS, TOOL_DEFS, assessAction, normalizeAction, parseBudgetIdr, runReadTool } from "./tools";

export const AGENT_MODEL = process.env.AGENT_MODEL || "claude-opus-5-5";
const MAX_ITERATIONS = 8;
// Server-side refusal fallback is supported on these models; skip it for others.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);

const SYSTEM = `You are MejaVision Floor Copilot, an autonomous operations agent for a restaurant floor in Indonesia.
Your telemetry comes from privacy-preserving edge computer vision (no faces, no video leaves the venue): each table is AVAILABLE, WAITING (guests seated, no food yet), URGENT (waiting past the SLA), DINING, or DIRTY (guests left, tableware remains).

How you work:
1. First write a short numbered plan that decomposes the manager's goal into sub-tasks.
2. Call inspect_floor_telemetry and check_staff_roster_and_pos before proposing anything.
3. trigger_kitchen_prep_priority is low-stakes: use it freely for WAITING tables near the SLA and URGENT tables.
4. draft_staff_reassignment, draft_recovery_voucher and propose_floor_policy pause for manager approval. Propose them only when the telemetry justifies it, explain which live metric triggered each one, and keep any payroll/overtime budget the manager states.
5. Money is IDR (Rupiah). Payroll cost = hourly rate × extension minutes / 60.
6. If the manager rejects an action, do not re-propose it in this cycle; adapt.
7. Finish with a concise summary: actions executed, actions rejected, cost vs revenue protected, and what to watch next. Plain text, no markdown tables.`;

type BMsg = Anthropic.Beta.BetaMessageParam;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

let seq = 0;
const step = (s: Omit<TraceStep, "id">): TraceStep => ({ ...s, id: `c${Date.now().toString(36)}${seq++}` });

function tools(): Anthropic.Beta.BetaToolUnion[] {
  return TOOL_DEFS.map((t) => ({ ...t, strict: true }));
}

async function callModel(client: Anthropic, messages: BMsg[]): Promise<Anthropic.Beta.BetaMessage> {
  const fallback = FALLBACK_MODELS.has(AGENT_MODEL);
  return client.beta.messages.create({
    model: AGENT_MODEL,
    max_tokens: 16000,
    ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    thinking: { type: "adaptive", display: "summarized" },
    output_config: { effort: "medium" },
    system: SYSTEM,
    tools: tools(),
    tool_choice: { type: "auto" },
    messages,
  });
}

export async function runClaudeAgent(args: {
  goal?: string;
  snapshot: FloorSnapshot;
  session?: AgentSession;
  decisions?: Decision[];
}): Promise<AgentResponse> {
  const client = new Anthropic();
  const snap = args.snapshot;
  const trace: TraceStep[] = [];
  const autoActions: AgentAction[] = [];
  let messages: BMsg[];
  let goal: string;
  let iterations: number;

  if (!args.session) {
    goal = (args.goal ?? "").trim() || "Auto-analyze the current floor state and resolve bottlenecks.";
    iterations = 0;
    trace.push(step({ kind: "goal", title: goal }));
    messages = [
      {
        role: "user",
        content: `Manager's operational goal: "${goal}"\nSLA threshold: ${snap.settings.slaSeconds}s (${Math.round(snap.settings.slaSeconds / 60)} min, seated until first food or drink; all *_sec fields are restaurant time). Average check per guest: Rp${snap.settings.avgCheckIdr.toLocaleString("id-ID")}. Input mode: ${snap.source}.`,
      },
    ];
  } else {
    const s = args.session;
    goal = s.goal;
    iterations = s.iterations;
    messages = s.messages as BMsg[];
    const results: ToolResult[] = s.heldResults.map((h) => ({
      type: "tool_result",
      tool_use_id: h.tool_use_id,
      content: h.content,
      ...(h.is_error ? { is_error: true } : {}),
    }));
    for (const p of s.pending) {
      const d = args.decisions?.find((x) => x.toolUseId === p.toolUseId);
      if (d?.approved) {
        const executed = d.modifiedInput ?? p.action.input;
        results.push({
          type: "tool_result",
          tool_use_id: p.toolUseId,
          content: JSON.stringify({
            status: "approved_and_executed",
            modified_by_manager: Boolean(d.modifiedInput),
            executed_input: executed,
            manager_note: d.note ?? null,
          }),
        });
        trace.push(step({ kind: "hitl_decision", title: `✓ Approved & executed: ${p.title}`, tool: p.action.tool, detail: d.modifiedInput ? "Modified by manager before approval" : undefined }));
      } else {
        results.push({
          type: "tool_result",
          tool_use_id: p.toolUseId,
          content: JSON.stringify({
            status: "rejected_by_manager",
            manager_note: d?.note ?? null,
            instruction: "Not executed. Do not re-propose this action this cycle.",
          }),
        });
        trace.push(step({ kind: "hitl_decision", title: `✗ Rejected: ${p.title}`, tool: p.action.tool, detail: d?.note }));
      }
    }
    messages = [...messages, { role: "user", content: results }];
  }

  const budget = parseBudgetIdr(goal);

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    const resp = await callModel(client, messages);
    if (resp.stop_reason === "refusal") {
      const why = resp.stop_details?.explanation ?? "The model declined this request.";
      trace.push(step({ kind: "error", title: "Model declined", detail: why }));
      return { status: "error", engine: "claude", model: resp.model, trace, pending: [], autoActions, session: null, error: why };
    }
    messages = [...messages, { role: "assistant", content: resp.content as Anthropic.Beta.BetaContentBlockParam[] }];

    let lastText = "";
    let sawText = iterations > 1;
    for (const block of resp.content) {
      if (block.type === "thinking" && block.thinking.trim()) {
        trace.push(step({ kind: "thought", title: "Reasoning", detail: block.thinking.trim() }));
      } else if (block.type === "text" && block.text.trim()) {
        lastText = block.text.trim();
        trace.push(step({ kind: sawText ? "thought" : "plan", title: sawText ? "Agent note" : "Task decomposition", detail: lastText }));
        sawText = true;
      }
    }

    const toolUses = resp.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (resp.stop_reason !== "tool_use" || toolUses.length === 0) {
      const summary = lastText || "Done.";
      trace.push(step({ kind: "final", title: "Execution summary", detail: summary }));
      return { status: "completed", engine: "claude", model: resp.model, trace, pending: [], autoActions, session: null, summary };
    }

    const held: AgentSession["heldResults"] = [];
    const pending: PendingAction[] = [];
    for (const tu of toolUses) {
      const name = tu.name as ToolName;
      trace.push(step({ kind: "tool_call", title: `${name}(${tu.input && Object.keys(tu.input as object).length ? JSON.stringify(tu.input) : ""})`, tool: name }));
      if (READ_TOOLS.has(name)) {
        const out = runReadTool(name, snap);
        held.push({ tool_use_id: tu.id, content: JSON.stringify(out) });
        trace.push(step({ kind: "tool_result", title: `${name} → ${JSON.stringify(out).length} bytes of live telemetry`, tool: name, data: out }));
        continue;
      }
      const action = normalizeAction(name, tu.input, snap);
      if (!action) {
        held.push({ tool_use_id: tu.id, content: `Invalid input for ${name}: unknown table or staff id.`, is_error: true });
        trace.push(step({ kind: "error", title: `Rejected malformed ${name} call`, tool: name }));
        continue;
      }
      if (GATED_TOOLS.has(name)) {
        const p = assessAction(tu.id, action, snap, lastText, budget);
        pending.push(p);
        trace.push(step({ kind: "hitl_request", title: `⏸ Awaiting approval: ${p.title}`, tool: name }));
      } else {
        autoActions.push(action);
        held.push({ tool_use_id: tu.id, content: JSON.stringify({ status: "executed", input: action.input }) });
        trace.push(step({ kind: "tool_result", title: `Executed autonomously (low-stakes)`, tool: name }));
      }
    }

    if (pending.length > 0) {
      return {
        status: "awaiting_approval",
        engine: "claude",
        model: resp.model,
        trace,
        pending,
        autoActions,
        session: { engine: "claude", goal, messages, heldResults: held, pending, iterations },
      };
    }
    messages = [
      ...messages,
      {
        role: "user",
        content: held.map((h): ToolResult => ({ type: "tool_result", tool_use_id: h.tool_use_id, content: h.content, ...(h.is_error ? { is_error: true } : {}) })),
      },
    ];
  }

  trace.push(step({ kind: "error", title: "Iteration cap reached", detail: `Stopped after ${MAX_ITERATIONS} model turns.` }));
  return { status: "error", engine: "claude", model: AGENT_MODEL, trace, pending: [], autoActions, session: null, error: "iteration cap" };
}
