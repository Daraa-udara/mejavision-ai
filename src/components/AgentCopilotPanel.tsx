"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Flag,
  Hand,
  Info,
  ListTree,
  Loader2,
  PauseCircle,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { TraceKind, TraceStep } from "@/lib/agent/protocol";
import { useDashboardAgent } from "@/components/dashboard/DashboardAgentContext";
import HitlCard from "./HitlCard";

const PRESETS = [
  "Recover overtime low-yield tables and SLA breaches",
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
    <li className="relative pl-6">
      <span className="absolute left-0 top-0.5 grid h-4 w-4 place-items-center">
        <Icon className={`h-3.5 w-3.5 ${tone}`} />
      </span>
      <button
        type="button"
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
    </li>
  );
}

export default function AgentCopilotPanel({ embedded = false }: { embedded?: boolean }) {
  const {
    goal,
    setGoal,
    busy,
    status,
    engine,
    trace,
    pending,
    decisions,
    autoExecuted,
    summary,
    suggestedNextStep,
    error,
    lastNotice,
    pendingReplaceGoal,
    requestAudit,
    cancelPendingReplace,
    decideCard,
    recomputeCard,
  } = useDashboardAgent();

  const [traceOpen, setTraceOpen] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  const openPendingCount = pending.filter((p) => !decisions[p.toolUseId]).length;

  return (
    <section
      className={embedded ? "flex flex-col space-y-3" : "panel flex flex-col space-y-3 p-4"}
      aria-label="AI Copilot and approvals"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-lg bg-[#18181B] text-white">
            <Bot className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
            AI Operations Copilot
          </h2>
        </div>
        {engine && (
          <span className="rounded-full border border-black/[0.08] bg-[#F6F6F4] px-2 py-0.5 text-[10.5px] font-medium text-zinc-600">
            {engine}
          </span>
        )}
      </div>

      {/* Explicit pre-execution disclosure */}
      <div className="rounded-xl border border-zinc-200 bg-[#F6F6F4] p-2.5 text-[11px] leading-relaxed text-zinc-700">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
          <div>
            <strong className="font-semibold text-zinc-900">What happens when you run an audit:</strong>{" "}
            AI checks all tables and may raise urgent <strong>kitchen prep priority</strong> automatically (low-stakes, reversible). Vouchers, upsells, policy reminders, and staff moves <strong>always pause for your approval</strong>.
          </div>
        </div>
      </div>

      {/* Primary audit trigger + goal form */}
      <div className="space-y-2">
        <button
          type="button"
          className="btn-primary min-h-[40px] w-full justify-center text-xs"
          disabled={busy}
          onClick={() => void requestAudit("")}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />}
          {busy ? "Analyzing floor & cashflow…" : "Run Floor & Cashflow Audit"}
        </button>

        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void requestAudit(goal);
          }}
        >
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Optional focus (e.g. keep payroll under Rp300,000)…"
            aria-label="Operational goal for AI Copilot"
            maxLength={500}
            className="min-w-0 flex-1 rounded-xl border border-black/[0.12] bg-[#F6F6F4] px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-500 outline-none transition-colors focus:border-[#18181B] focus:bg-white"
          />
          <button
            type="submit"
            className="btn-ghost min-h-[38px] !px-3"
            disabled={busy || !goal.trim()}
            aria-label="Run custom goal"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              disabled={busy}
              onClick={() => {
                setGoal(p);
                void requestAudit(p);
              }}
              className="rounded-lg border border-black/[0.08] bg-white px-2 py-1 text-left text-[10.5px] leading-snug text-zinc-600 transition-colors hover:border-[#18181B]/30 hover:bg-[#F6F6F4] hover:text-zinc-900 disabled:opacity-40"
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Guard against replacing unreviewed pending decisions */}
      {pendingReplaceGoal !== null && (
        <div
          role="alert"
          className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div className="flex-1">
              <div className="font-semibold">
                You still have {openPendingCount} unreviewed approval{openPendingCount === 1 ? "" : "s"}
              </div>
              <p className="mt-0.5 text-[11px] text-amber-900">
                Starting a new audit will discard the pending proposals below without applying them.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={cancelPendingReplace}
                  className="btn-ghost min-h-[34px] !bg-white px-3 text-[11px]"
                >
                  Keep pending approvals
                </button>
                <button
                  type="button"
                  onClick={() => void requestAudit(pendingReplaceGoal, { force: true })}
                  className="btn-primary min-h-[34px] px-3 text-[11px]"
                >
                  Discard &amp; run new audit
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Status notices & errors */}
      {lastNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>{lastNotice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Section 1: Already done by AI */}
      {autoExecuted.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-900">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
            Already done by AI ({autoExecuted.length})
          </div>
          <ul className="mt-1.5 space-y-1 text-xs text-emerald-950">
            {autoExecuted.map((item) => (
              <li key={item.id} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" aria-hidden />
                <span>{item.summary}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Section 2: Waiting for your approval */}
      {pending.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/70 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
            <span className="flex items-center gap-1.5">
              <PauseCircle className="h-4 w-4 shrink-0 text-amber-700" />
              Waiting for your approval
            </span>
            <span className="rounded-full bg-amber-700 px-2 py-0.5 font-mono text-[10.5px] font-bold text-white">
              {openPendingCount} open
            </span>
          </div>

          <div className="space-y-2.5">
            {pending.map((p) => (
              <HitlCard
                key={p.toolUseId}
                p={p}
                decision={decisions[p.toolUseId]}
                onDecide={(d) => void decideCard(p, d)}
                recompute={(a) => recomputeCard(p, a)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Section 3: Outcome / No-action / Suggested next step */}
      {status === "idle" && pending.length === 0 && autoExecuted.length === 0 && (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-[#F6F6F4] p-3 text-xs leading-relaxed text-zinc-600">
          <strong className="font-semibold text-zinc-900">Ready when you are.</strong> Press{" "}
          <strong>Run Floor &amp; Cashflow Audit</strong> to scan active tables for service delays, dirty resets, or low-spend overtime tables.
        </div>
      )}

      {status === "analyzing" && (
        <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-[#F6F6F4] p-3 text-xs text-zinc-700">
          <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
          Inspecting floor timers, POS estimates, and staff roster…
        </div>
      )}

      {(summary || suggestedNextStep) && status !== "analyzing" && (
        <div className="rounded-xl border border-zinc-200 bg-white p-3 text-xs">
          <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500">
            {status === "no_action"
              ? "No approval needed"
              : status === "completed"
                ? "Audit outcome & next step"
                : "Suggested next step"}
          </div>
          {summary && <p className="mt-1 font-medium text-zinc-900">{summary}</p>}
          {suggestedNextStep && <p className="mt-1 text-zinc-600">{suggestedNextStep}</p>}
        </div>
      )}

      {/* Collapsible Reasoning & Tool-Call Trace (technical details on demand) */}
      <div className="border-t border-black/[0.06] pt-2.5">
        <button
          type="button"
          onClick={() => setTraceOpen((v) => !v)}
          aria-expanded={traceOpen}
          className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-600 hover:text-zinc-950"
        >
          <span className="flex items-center gap-1.5">
            {traceOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Reasoning &amp; tool trace ({trace.length})
          </span>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EA580C]" />}
        </button>

        {traceOpen && (
          <ol ref={listRef} className="mt-2 max-h-[300px] space-y-2 overflow-y-auto pr-1">
            {trace.length === 0 ? (
              <li className="rounded-lg bg-[#F6F6F4] p-2.5 text-[11px] text-zinc-500">
                No tool calls recorded yet. Run an audit to inspect every tool input and result.
              </li>
            ) : (
              trace.map((s) => <TraceRow key={s.id} s={s} />)
            )}
          </ol>
        )}
      </div>
    </section>
  );
}
