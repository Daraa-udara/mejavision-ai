"use client";

import { useRef, useState } from "react";
import {
  Bot, BrainCircuit, CheckCircle2, ChevronRight, CircleAlert, Flag, Hand, ListTree, Loader2, PauseCircle, Send, Sparkles, Wrench,
} from "lucide-react";
import type {
  AgentAction, AgentResponse, AgentSession, Decision, PendingAction, TraceKind, TraceStep,
} from "@/lib/agent/protocol";
import { assessAction, parseBudgetIdr } from "@/lib/agent/tools";
import { floorEngine } from "@/lib/floorEngine";
import { audit } from "@/lib/store";
import HitlCard, { type CardDecision } from "./HitlCard";

const PRESETS = [
  "Optimize dinner rush turnover and resolve all Zone A bottlenecks",
  "Protect SLA compliance while keeping overtime payroll under Rp300,000",
  "Clear every dirty table and recover any guests at risk of walking away",
];

const ICON: Record<TraceKind, { icon: typeof Bot; tone: string }> = {
  goal: { icon: Flag, tone: "text-zinc-200" },
  plan: { icon: ListTree, tone: "text-cyan-300" },
  thought: { icon: BrainCircuit, tone: "text-violet-300" },
  tool_call: { icon: Wrench, tone: "text-sky-300" },
  tool_result: { icon: ChevronRight, tone: "text-zinc-400" },
  hitl_request: { icon: PauseCircle, tone: "text-amber-300" },
  hitl_decision: { icon: Hand, tone: "text-emerald-300" },
  final: { icon: CheckCircle2, tone: "text-emerald-300" },
  error: { icon: CircleAlert, tone: "text-rose-300" },
};

function TraceRow({ s }: { s: TraceStep }) {
  const [open, setOpen] = useState(s.kind === "plan" || s.kind === "final");
  const { icon: Icon, tone } = ICON[s.kind];
  const expandable = Boolean(s.detail || s.data);
  return (
    <li className="fade-up relative pl-6">
      <Icon className={`absolute left-0 top-0.5 h-4 w-4 ${tone}`} />
      <button className={`text-left text-xs ${tone} ${expandable ? "hover:underline" : "cursor-default"}`} onClick={() => expandable && setOpen(!open)}>
        <span className="mr-1 font-mono text-[10px] uppercase text-zinc-500">{s.kind.replace("_", " ")}</span>
        {s.title}
      </button>
      {open && s.detail && <pre className="mt-1 whitespace-pre-wrap rounded bg-zinc-950/70 p-2 font-sans text-[11px] leading-relaxed text-zinc-300">{s.detail}</pre>}
      {open && s.data !== undefined && (
        <pre className="mt-1 max-h-40 overflow-auto rounded bg-zinc-950/70 p-2 text-[10px] text-zinc-400">{JSON.stringify(s.data, null, 1)}</pre>
      )}
    </li>
  );
}

export default function AgentCopilotPanel() {
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [pending, setPending] = useState<PendingAction[]>([]);
  const [decisions, setDecisions] = useState<Record<string, CardDecision>>({});
  const [engine, setEngine] = useState<string | null>(null);
  const sessionRef = useRef<AgentSession | null>(null);
  const decisionsRef = useRef<Record<string, CardDecision>>({});
  const resumingRef = useRef(false);
  const budgetRef = useRef<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const reveal = async (steps: TraceStep[]) => {
    for (const s of steps) {
      setTrace((t) => [...t, s]);
      requestAnimationFrame(() => listRef.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      await new Promise((r) => setTimeout(r, 140));
    }
  };

  const handle = async (res: AgentResponse) => {
    setEngine(res.engine === "claude" ? res.model ?? "claude" : "local planner");
    for (const a of res.autoActions) {
      try {
        const assessed = assessAction("auto", a, floorEngine.snapshot(), "", null);
        floorEngine.applyAgentAction(a, { approvedBy: "agent", costIdr: 0, protectedIdr: assessed.protectedIdr, title: assessed.title });
      } catch {
        // Table vanished between planning and execution (zone edited); skip safely.
      }
    }
    await reveal(res.trace);
    for (const p of res.pending) audit("agent", "hitl_drafted", `${p.title} · awaiting manager approval`);
    sessionRef.current = res.session;
    decisionsRef.current = {};
    resumingRef.current = false;
    setPending(res.pending);
    setDecisions({});
  };

  const call = async (body: object) => {
    const r = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await r.json()) as AgentResponse | { error: string };
    if (!("trace" in json)) throw new Error(json.error);
    return json;
  };

  const run = async (g: string) => {
    if (busy) return;
    setBusy(true);
    setTrace([]);
    setPending([]);
    setDecisions({});
    budgetRef.current = parseBudgetIdr(g);
    audit("manager", "agent_goal", g || "Auto-analyze current floor state");
    try {
      await handle(await call({ goal: g, snapshot: floorEngine.snapshot() }));
    } catch (e) {
      setTrace((t) => [...t, { id: `e${Date.now()}`, kind: "error", title: "Agent request failed", detail: e instanceof Error ? e.message : String(e) }]);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (p: PendingAction, d: CardDecision) => {
    const action = d.modified ? ({ tool: p.action.tool, input: d.modified } as AgentAction) : p.action;
    if (d.approved) {
      // Ledger records exactly the figures the manager authorized on the card;
      // only a modified action is re-assessed.
      const assessed = d.modified ? assessAction(p.toolUseId, action, floorEngine.snapshot(), p.reasoning, budgetRef.current) : p;
      floorEngine.applyAgentAction(action, {
        approvedBy: "manager",
        costIdr: assessed.costIdr,
        protectedIdr: assessed.protectedIdr,
        title: assessed.title + (d.modified ? " (modified)" : ""),
      });
    } else {
      audit("manager", "hitl_rejected", `${p.title}${d.note ? ` · "${d.note}"` : ""}`);
    }
    if (decisionsRef.current[p.toolUseId]) return;
    const next = { ...decisionsRef.current, [p.toolUseId]: d };
    decisionsRef.current = next;
    setDecisions(next);
    if (pending.every((x) => next[x.toolUseId]) && sessionRef.current && !resumingRef.current) {
      resumingRef.current = true;
      setBusy(true);
      try {
        const payload: Decision[] = pending.map((x) => ({
          toolUseId: x.toolUseId,
          approved: next[x.toolUseId].approved,
          modifiedInput: next[x.toolUseId].modified,
          note: next[x.toolUseId].note,
        }));
        await handle(await call({ session: sessionRef.current, decisions: payload, snapshot: floorEngine.snapshot() }));
      } catch (e) {
        setTrace((t) => [...t, { id: `r${Date.now()}`, kind: "error", title: "Resume failed", detail: e instanceof Error ? e.message : String(e) }]);
      } finally {
        setBusy(false);
      }
    }
  };

  const open = pending.filter((p) => !decisions[p.toolUseId]).length;

  return (
    <section className="panel flex flex-col p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="panel-title flex items-center gap-1.5"><Bot className="h-3.5 w-3.5 text-emerald-400" />Agentic Floor Copilot</h2>
        {engine && <span className="chip bg-zinc-800 text-zinc-400">{engine}</span>}
      </div>

      <button className="btn-primary mb-2 w-full" disabled={busy} onClick={() => void run("")}>
        <Sparkles className="h-4 w-4" />Auto-Analyze Current Floor State
      </button>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(goal);
        }}
      >
        <input
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Give the agent an operational goal…"
          maxLength={500}
          className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm outline-none focus:border-emerald-500"
        />
        <button className="btn-ghost" disabled={busy || !goal.trim()} aria-label="Send goal"><Send className="h-4 w-4" /></button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p} disabled={busy} onClick={() => { setGoal(p); void run(p); }} className="rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-1 text-left text-[11px] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40">
            {p}
          </button>
        ))}
      </div>

      {open > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
          <PauseCircle className="h-4 w-4" />Execution paused · {open} action{open > 1 ? "s" : ""} awaiting your authorization
        </div>
      )}
      {pending.length > 0 && (
        <div className="mt-2 space-y-2">
          {pending.map((p) => (
            <HitlCard
              key={p.toolUseId}
              p={p}
              decision={decisions[p.toolUseId]}
              onDecide={(d) => void decide(p, d)}
              recompute={(a) => assessAction(p.toolUseId, a, floorEngine.snapshot(), p.reasoning, budgetRef.current)}
            />
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between">
        <span className="panel-title">Reasoning &amp; decomposition trace</span>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />}
      </div>
      <ol ref={listRef} className="mt-2 max-h-[420px] space-y-2 overflow-y-auto pr-1">
        {trace.length === 0 && !busy && (
          <li className="text-xs text-zinc-500">
            The agent reads live CV telemetry, decomposes your goal, calls tools, and pauses for your approval before any payroll, voucher or policy change.
          </li>
        )}
        {trace.map((s) => (
          <TraceRow key={s.id} s={s} />
        ))}
      </ol>
    </section>
  );
}
