"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Flag,
  Hand,
  ListTree,
  Loader2,
  PauseCircle,
  Send,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  AgentAction,
  AgentResponse,
  AgentSession,
  Decision,
  PendingAction,
  TraceKind,
  TraceStep,
} from "@/lib/agent/protocol";
import { assessAction, parseBudgetIdr } from "@/lib/agent/tools";
import { floorEngine } from "@/lib/floorEngine";
import { audit } from "@/lib/store";
import { useFloorStore } from "@/store/useFloorStore";
import HitlCard, { type CardDecision } from "./HitlCard";

const PRESETS = [
  "Run Floor & Cashflow Audit: recover overtime low-yield tables and SLA breaches",
  "Protect SLA compliance while keeping overtime payroll under Rp300,000",
  "Clear dirty tables and handle Zone A bottlenecks with hospitality-first upsells",
];

const ICON: Record<TraceKind, { icon: typeof Bot; tone: string }> = {
  goal: { icon: Flag, tone: "text-zinc-900" },
  plan: { icon: ListTree, tone: "text-cyan-700" },
  thought: { icon: BrainCircuit, tone: "text-violet-700" },
  tool_call: { icon: Wrench, tone: "text-sky-700" },
  tool_result: { icon: ChevronRight, tone: "text-zinc-600" },
  hitl_request: { icon: PauseCircle, tone: "text-amber-700" },
  hitl_decision: { icon: Hand, tone: "text-emerald-700" },
  final: { icon: CheckCircle2, tone: "text-emerald-700" },
  error: { icon: CircleAlert, tone: "text-red-700" },
};

function TraceRow({ s }: { s: TraceStep }) {
  const [open, setOpen] = useState(s.kind === "plan" || s.kind === "final");
  const { icon: Icon, tone } = ICON[s.kind];
  const expandable = Boolean(s.detail || s.data);

  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="relative pl-6"
    >
      <span className="absolute left-0 top-0.5 grid h-4 w-4 place-items-center">
        <Icon className={`h-3.5 w-3.5 ${tone}`} />
      </span>
      <button
        className={`text-left text-[11px] font-medium leading-snug ${tone} ${
          expandable ? "hover:underline" : "cursor-default"
        }`}
        onClick={() => expandable && setOpen(!open)}
      >
        <span className="mr-1.5 rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[9px] uppercase text-zinc-600">
          {s.kind.replace("_", " ")}
        </span>
        {s.title}
      </button>
      <AnimatePresence initial={false}>
        {open && s.detail && (
          <motion.pre
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="mt-1.5 overflow-hidden whitespace-pre-wrap rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-2.5 font-sans text-[11px] leading-relaxed text-zinc-700"
          >
            {s.detail}
          </motion.pre>
        )}
        {open && s.data !== undefined && (
          <motion.pre
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="mt-1.5 max-h-40 overflow-auto rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-2.5 font-mono text-[10px] text-zinc-600"
          >
            {JSON.stringify(s.data, null, 1)}
          </motion.pre>
        )}
      </AnimatePresence>
    </motion.li>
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
      requestAnimationFrame(() =>
        listRef.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
      );
      await new Promise((r) => setTimeout(r, 120));
    }
  };

  const handle = async (res: AgentResponse) => {
    setEngine(res.engine === "local" ? "local reasoner" : (res.model ?? res.engine));
    for (const a of res.autoActions) {
      try {
        const assessed = assessAction("auto", a, floorEngine.snapshot(), "", null);
        floorEngine.applyAgentAction(a, {
          approvedBy: "agent",
          costIdr: 0,
          protectedIdr: assessed.protectedIdr,
          title: assessed.title,
        });
      } catch {
        // Table vanished between planning and execution; skip safely.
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
    const r = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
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
    audit("manager", "agent_goal", g || "Run Floor & Cashflow Audit");
    try {
      await handle(await call({ goal: g, snapshot: floorEngine.snapshot() }));
    } catch (e) {
      setTrace((t) => [
        ...t,
        {
          id: `e${Date.now()}`,
          kind: "error",
          title: "Agent request failed",
          detail: e instanceof Error ? e.message : String(e),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (p: PendingAction, d: CardDecision) => {
    const action = d.modified ? ({ tool: p.action.tool, input: d.modified } as AgentAction) : p.action;
    if (d.approved) {
      const assessed = d.modified
        ? assessAction(p.toolUseId, action, floorEngine.snapshot(), p.reasoning, budgetRef.current)
        : p;
      floorEngine.applyAgentAction(action, {
        approvedBy: "manager",
        costIdr: assessed.costIdr,
        protectedIdr: assessed.protectedIdr,
        title: assessed.title + (d.modified ? " (modified)" : ""),
      });
    } else {
      if (d.markVipExempt && "table_id" in p.action.input) {
        useFloorStore.getState().markVipExempt(p.action.input.table_id, true, "manager");
      }
      audit(
        "manager",
        d.markVipExempt ? "hitl_rejected_vip_exempt" : "hitl_rejected",
        `${p.title}${d.note ? ` · "${d.note}"` : ""}`,
      );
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
          markVipExempt: next[x.toolUseId].markVipExempt,
          note: next[x.toolUseId].note,
        }));
        await handle(
          await call({ session: sessionRef.current, decisions: payload, snapshot: floorEngine.snapshot() }),
        );
      } catch (e) {
        setTrace((t) => [
          ...t,
          {
            id: `r${Date.now()}`,
            kind: "error",
            title: "Resume failed",
            detail: e instanceof Error ? e.message : String(e),
          },
        ]);
      } finally {
        setBusy(false);
      }
    }
  };

  const open = pending.filter((p) => !decisions[p.toolUseId]).length;

  return (
    <section className="panel flex flex-col p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#18181B] text-white">
            <Bot className="h-4 w-4" />
          </span>
          <div>
            <h2 className="panel-title">AI floor agent</h2>
            <p className="text-xs text-zinc-500">Does free kitchen nudges itself. Asks you before anything that costs money or talks to guests.</p>
          </div>
        </div>
        {engine && (
          <span className="chip border border-black/[0.08] bg-[#F6F6F4] text-zinc-700">
            {engine}
          </span>
        )}
      </div>

      <button className="btn-primary mb-2 w-full !py-2" disabled={busy} onClick={() => void run("")}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />}
        Run Floor &amp; Cashflow Audit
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
          aria-label="Operational goal for the agent"
          maxLength={500}
          className="min-w-0 flex-1 rounded-xl border border-black/[0.12] bg-[#F6F6F4] px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-500 outline-none transition-colors focus:border-[#18181B] focus:bg-white"
        />
        <button className="btn-ghost !px-2.5" disabled={busy || !goal.trim()} aria-label="Send goal">
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p}
            disabled={busy}
            onClick={() => {
              setGoal(p);
              void run(p);
            }}
            className="rounded-lg border border-black/[0.08] bg-[#F6F6F4] px-2 py-1 text-left text-[10.5px] leading-snug text-zinc-600 transition-colors hover:border-[#18181B]/30 hover:bg-white hover:text-zinc-900 disabled:opacity-40"
          >
            {p}
          </button>
        ))}
      </div>

      <AnimatePresence>
        {open > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
          >
            <PauseCircle className="h-4 w-4 shrink-0 text-amber-600" />
            HITL Gate Paused · {open} action{open > 1 ? "s" : ""} awaiting your authorization
          </motion.div>
        )}
      </AnimatePresence>

      {pending.length > 0 && (
        <div className="mt-2.5 space-y-2.5">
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

      <div className="mt-4 flex items-center justify-between border-t border-black/[0.06] pt-3">
        <span className="panel-title !text-[13px] !text-zinc-600">What the agent checked and did</span>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EA580C]" />}
      </div>

      <ol ref={listRef} className="mt-2.5 max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
        {trace.length === 0 && !busy && (
          <li className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-2.5 text-xs leading-relaxed text-zinc-600">
            Press <strong>Run Floor &amp; Cashflow Audit</strong>. The agent reads what the camera sees at every table, compares it with the bills, and suggests actions. Anything that costs money or reaches guests waits here for your approval.
          </li>
        )}
        {trace.map((s) => (
          <TraceRow key={s.id} s={s} />
        ))}
      </ol>
    </section>
  );
}
