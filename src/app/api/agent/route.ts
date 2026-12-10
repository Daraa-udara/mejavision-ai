import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { SESSION_COOKIE, readCookieFromHeader, verifySession } from "@/lib/auth";
import type {
  AgentAction,
  AgentRequest,
  AgentResponse,
  PendingAction,
  ToolName,
  TraceStep,
} from "@/lib/agent/protocol";
import { GATED_TOOLS } from "@/lib/agent/protocol";
import { runLocalPlanner, resumeLocalPlanner } from "@/lib/agent/localPlanner";
import { AGENT_MODEL, runClaudeAgent } from "@/lib/agent/claudeAgent";
import { AGENT_LIMITS, RateLimiter } from "@/lib/rateLimit";
import {
  READ_TOOLS,
  TOOL_DEFS,
  assessAction,
  normalizeAction,
  parseBudgetIdr,
  runReadTool,
} from "@/lib/agent/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY_BYTES = 2_000_000;
const limiter = new RateLimiter(AGENT_LIMITS);
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";

function claudeConfigured(): boolean {
  if (process.env.AGENT_ENGINE === "local" || process.env.AGENT_ENGINE === "openai") return false;
  return Boolean(
    process.env.ANTHROPIC_API_KEY ||
      process.env.ANTHROPIC_AUTH_TOKEN ||
      process.env.AGENT_ENGINE === "claude",
  );
}

function openaiConfigured(): boolean {
  if (process.env.AGENT_ENGINE === "local" || process.env.AGENT_ENGINE === "claude") return false;
  return Boolean(process.env.OPENAI_API_KEY || process.env.AGENT_ENGINE === "openai");
}

export async function GET() {
  if (claudeConfigured()) {
    return NextResponse.json({ engine: "claude", model: AGENT_MODEL });
  }
  if (openaiConfigured()) {
    return NextResponse.json({ engine: "openai", model: OPENAI_MODEL });
  }
  return NextResponse.json({ engine: "local", model: null });
}

async function runOpenAiAgent(body: AgentRequest): Promise<AgentResponse> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY not set");

  const snap = body.snapshot;
  const goal = (body.goal ?? "").trim() || "Run Floor & Cashflow Audit";
  const budget = parseBudgetIdr(goal);
  const trace: TraceStep[] = [];
  const autoActions: AgentAction[] = [];
  let seq = 0;
  const step = (s: Omit<TraceStep, "id">): TraceStep => ({
    ...s,
    id: `o${Date.now().toString(36)}${seq++}`,
  });

  type OMsg = Record<string, unknown>;
  let messages: OMsg[];
  let iterations = 0;

  if (!body.session) {
    trace.push(step({ kind: "goal", title: goal }));
    messages = [
      {
        role: "system",
        content:
          "You are MejaVision Floor & Cashflow Copilot for a restaurant in Indonesia (currency: IDR). Call inspect_floor_telemetry, check_table_pos_bills, and calculate_opportunity_cost first. Use trigger_kitchen_prep_priority autonomously for SLA risk. Propose draft_soft_upsell_offer, draft_policy_courtesy_reminder, draft_recovery_voucher, or draft_staff_reassignment when justified — those pause for Human-in-the-Loop approval. Be concise.",
      },
      {
        role: "user",
        content: `Goal: "${goal}". SLA: ${Math.round(snap.settings.slaSeconds / 60)} min, avg check Rp${snap.settings.avgCheckIdr.toLocaleString("id-ID")}, min spend Rp${(snap.settings.minSpendIdr ?? 50_000).toLocaleString("id-ID")}/${snap.settings.maxDwellMins ?? 120}m.`,
      },
    ];
  } else {
    iterations = body.session.iterations;
    messages = [...(body.session.messages as OMsg[])];
    for (const h of body.session.heldResults) {
      messages.push({ role: "tool", tool_call_id: h.tool_use_id, content: h.content });
    }
    for (const p of body.session.pending) {
      const d = body.decisions?.find((x) => x.toolUseId === p.toolUseId);
      messages.push({
        role: "tool",
        tool_call_id: p.toolUseId,
        content: JSON.stringify(
          d?.approved
            ? { status: "approved_and_executed", modified: Boolean(d.modifiedInput), note: d.note ?? null }
            : { status: "rejected_by_manager", vip_exempt: Boolean(d?.markVipExempt), note: d?.note ?? null },
        ),
      });
      trace.push(
        step({
          kind: "hitl_decision",
          title: d?.approved ? `✓ Approved & executed: ${p.title}` : `✗ Rejected: ${p.title}`,
          tool: p.action.tool,
          detail: d?.note,
        }),
      );
    }
  }

  const tools = TOOL_DEFS.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.input_schema },
  }));

  while (iterations < 6) {
    iterations++;
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: OPENAI_MODEL, messages, tools, tool_choice: "auto" }),
    });
    if (!r.ok) throw new Error(`OpenAI API HTTP ${r.status}`);
    const data = (await r.json()) as {
      choices?: {
        message?: {
          content?: string | null;
          tool_calls?: { id: string; function: { name: string; arguments: string } }[];
        };
      }[];
    };
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error("Empty OpenAI response");
    messages.push(msg as unknown as OMsg);

    const text = (msg.content ?? "").trim();
    if (text) {
      trace.push(step({ kind: iterations === 1 ? "plan" : "thought", title: iterations === 1 ? "Task decomposition" : "Agent note", detail: text }));
    }

    const calls = msg.tool_calls ?? [];
    if (calls.length === 0) {
      const summary = text || "Floor & Cashflow audit complete.";
      trace.push(step({ kind: "final", title: "Execution summary", detail: summary }));
      return { status: "completed", engine: "openai", model: OPENAI_MODEL, trace, pending: [], autoActions, session: null, summary };
    }

    const held: { tool_use_id: string; content: string; is_error?: boolean }[] = [];
    const pending: PendingAction[] = [];

    for (const tc of calls) {
      const name = tc.function.name as ToolName;
      let parsed: unknown = {};
      try {
        parsed = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsed = {};
      }
      trace.push(step({ kind: "tool_call", title: `${name}(${tc.function.arguments || ""})`, tool: name }));
      if (READ_TOOLS.has(name)) {
        const out = runReadTool(name, snap);
        held.push({ tool_use_id: tc.id, content: JSON.stringify(out) });
        trace.push(step({ kind: "tool_result", title: `${name} → live telemetry loaded`, tool: name, data: out }));
        continue;
      }
      const action = normalizeAction(name, parsed, snap);
      if (!action) {
        held.push({ tool_use_id: tc.id, content: `Invalid input for ${name}`, is_error: true });
        continue;
      }
      if (GATED_TOOLS.has(name)) {
        const p = assessAction(tc.id, action, snap, text, budget);
        pending.push(p);
        trace.push(step({ kind: "hitl_request", title: `⏸ Awaiting manager approval: ${p.title}`, tool: name }));
      } else {
        autoActions.push(action);
        held.push({ tool_use_id: tc.id, content: JSON.stringify({ status: "executed", input: action.input }) });
      }
    }

    if (pending.length > 0) {
      return {
        status: "awaiting_approval",
        engine: "openai",
        model: OPENAI_MODEL,
        trace,
        pending,
        autoActions,
        session: { engine: "openai", goal, messages, heldResults: held, pending, iterations },
      };
    }
    for (const h of held) {
      messages.push({ role: "tool", tool_call_id: h.tool_use_id, content: h.content });
    }
  }

  return runLocalPlanner(goal, snap);
}

export async function POST(req: Request) {
  const sessionToken = readCookieFromHeader(req.headers.get("cookie"), SESSION_COOKIE);
  const sessionUser = await verifySession(sessionToken);
  if (!sessionUser) {
    return NextResponse.json({ error: "Authentication required. Sign in with Google to use the Agent Copilot." }, { status: 401 });
  }

  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 });

  // Paid engines only: the built-in local planner costs nothing to run.
  if (claudeConfigured() || openaiConfigured()) {
    const waitSec = limiter.take(sessionUser.sub);
    if (waitSec > 0) {
      return NextResponse.json(
        { error: `Too many agent runs. Please wait ${waitSec} s and try again.` },
        { status: 429, headers: { "Retry-After": String(waitSec) } },
      );
    }
  }

  let body: AgentRequest;
  try {
    // Content-Length can be missing (chunked upload): check the real size too.
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 });
    body = JSON.parse(raw) as AgentRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body?.snapshot || !Array.isArray(body.snapshot.tables) || !Array.isArray(body.snapshot.staff)) {
    return NextResponse.json({ error: "snapshot with tables[] and staff[] is required" }, { status: 400 });
  }
  if (typeof body.goal === "string") body.goal = body.goal.slice(0, 500);

  // Resume: the engine that started the session finishes it.
  if (body.session) {
    if (!Array.isArray(body.decisions)) return NextResponse.json({ error: "decisions[] required to resume" }, { status: 400 });
    if (body.session.engine === "local") {
      return NextResponse.json(resumeLocalPlanner(body.session, body.decisions, body.snapshot));
    }
    if (body.session.engine === "openai") {
      try {
        return NextResponse.json(await runOpenAiAgent(body));
      } catch {
        return NextResponse.json(resumeLocalPlanner(body.session, body.decisions, body.snapshot));
      }
    }
    try {
      return NextResponse.json(await runClaudeAgent(body));
    } catch (e) {
      return NextResponse.json(errorResponse(e), { status: 502 });
    }
  }

  if (claudeConfigured()) {
    try {
      return NextResponse.json(await runClaudeAgent(body));
    } catch (e) {
      const local = runLocalPlanner(body.goal ?? "", body.snapshot);
      local.trace.unshift({
        id: `fallback${Date.now()}`,
        kind: "error",
        title: "Claude unavailable — switched to local reasoning engine",
        detail: describe(e),
      });
      return NextResponse.json(local);
    }
  }

  if (openaiConfigured()) {
    try {
      return NextResponse.json(await runOpenAiAgent(body));
    } catch (e) {
      const local = runLocalPlanner(body.goal ?? "", body.snapshot);
      local.trace.unshift({
        id: `fallback${Date.now()}`,
        kind: "error",
        title: "OpenAI unavailable — switched to local reasoning engine",
        detail: describe(e),
      });
      return NextResponse.json(local);
    }
  }

  return NextResponse.json(runLocalPlanner(body.goal ?? "", body.snapshot));
}

function describe(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Authentication failed: check ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API.";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`;
  if (e instanceof Error) return e.message;
  return String(e);
}

function errorResponse(e: unknown): AgentResponse {
  const msg = describe(e);
  return {
    status: "error",
    engine: "claude",
    trace: [{ id: `err${Date.now()}`, kind: "error", title: "Agent error", detail: msg }],
    pending: [],
    autoActions: [],
    session: null,
    error: msg,
  };
}
