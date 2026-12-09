import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import type { AgentRequest, AgentResponse } from "@/lib/agent/protocol";
import { runLocalPlanner, resumeLocalPlanner } from "@/lib/agent/localPlanner";
import { AGENT_MODEL, runClaudeAgent } from "@/lib/agent/claudeAgent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY_BYTES = 2_000_000;

function claudeConfigured(): boolean {
  if (process.env.AGENT_ENGINE === "local") return false;
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.AGENT_ENGINE === "claude");
}

export async function GET() {
  return NextResponse.json({ engine: claudeConfigured() ? "claude" : "local", model: claudeConfigured() ? AGENT_MODEL : null });
}

export async function POST(req: Request) {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 });

  let body: AgentRequest;
  try {
    body = (await req.json()) as AgentRequest;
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
    try {
      return NextResponse.json(await runClaudeAgent(body));
    } catch (e) {
      return NextResponse.json(errorResponse(e), { status: 502 });
    }
  }

  if (!claudeConfigured()) {
    return NextResponse.json(runLocalPlanner(body.goal ?? "", body.snapshot));
  }
  try {
    return NextResponse.json(await runClaudeAgent(body));
  } catch (e) {
    // Degrade gracefully: the deterministic planner still runs the same HITL flow.
    const local = runLocalPlanner(body.goal ?? "", body.snapshot);
    local.trace.unshift({
      id: `fallback${Date.now()}`,
      kind: "error",
      title: "Claude unavailable — switched to local planner",
      detail: describe(e),
    });
    return NextResponse.json(local);
  }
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
