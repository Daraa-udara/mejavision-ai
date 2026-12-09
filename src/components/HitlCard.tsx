"use client";

import { useState } from "react";
import { AlertTriangle, Check, PencilLine, ShieldAlert, X } from "lucide-react";
import type { AgentAction, PendingAction } from "@/lib/agent/protocol";
import { formatIdr } from "@/lib/economics";

export type CardDecision = { approved: boolean; note?: string; modified?: AgentAction["input"] };

const TOOL_LABEL: Record<AgentAction["tool"], string> = {
  draft_recovery_voucher: "Recovery voucher",
  draft_staff_reassignment: "Staff reassignment",
  propose_floor_policy: "Floor policy (bulk)",
  trigger_kitchen_prep_priority: "Kitchen priority",
};

export default function HitlCard({
  p,
  decision,
  onDecide,
  recompute,
}: {
  p: PendingAction;
  decision?: CardDecision;
  onDecide: (d: CardDecision) => void;
  recompute: (action: AgentAction) => PendingAction;
}) {
  const [mode, setMode] = useState<"view" | "modify" | "reject">("view");
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<AgentAction>(p.action);
  const view = mode === "modify" ? recompute(draft) : p;
  const ratio = view.costIdr > 0 ? view.protectedIdr / view.costIdr : Infinity;
  const riskTone = view.risk === "high" ? "bg-rose-500/15 text-rose-300" : view.risk === "medium" ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300";

  if (decision) {
    return (
      <div className={`rounded-lg border p-3 text-sm ${decision.approved ? "border-emerald-500/40 bg-emerald-500/5" : "border-zinc-700 bg-zinc-900/50"}`}>
        <div className="flex items-center gap-2">
          {decision.approved ? <Check className="h-4 w-4 text-emerald-400" /> : <X className="h-4 w-4 text-zinc-500" />}
          <span className={decision.approved ? "text-emerald-200" : "text-zinc-400 line-through"}>{p.title}</span>
        </div>
        <div className="mt-1 text-xs text-zinc-500">
          {decision.approved ? `Approved${decision.modified ? " (modified)" : ""} & executed` : `Rejected${decision.note ? `: ${decision.note}` : ""}`}
        </div>
      </div>
    );
  }

  const num = "w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm";

  return (
    <div className="fade-up rounded-lg border border-amber-500/50 bg-gradient-to-b from-amber-500/10 to-zinc-950/40 p-3 shadow-[0_0_0_1px_rgba(245,158,11,0.1)]">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
          <ShieldAlert className="h-3.5 w-3.5" />HITL authorization · {TOOL_LABEL[p.action.tool]}
        </div>
        <span className={`chip ${riskTone}`}>{view.risk} risk</span>
      </div>
      <div className="mt-1.5 text-sm font-semibold text-zinc-50">{view.title}</div>
      <div className="text-xs text-zinc-400">{view.target}</div>

      <div className="mt-2 rounded-md bg-zinc-950/60 p-2 text-xs leading-relaxed text-zinc-300">
        <span className="font-semibold text-zinc-400">Agent reasoning: </span>
        {view.reasoning}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-2">
          <div className="text-zinc-500">Cost</div>
          <div className="font-mono text-sm font-semibold text-rose-300">{formatIdr(view.costIdr)}</div>
        </div>
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2">
          <div className="text-zinc-500">Table revenue protected</div>
          <div className="font-mono text-sm font-semibold text-emerald-300">{formatIdr(view.protectedIdr)}</div>
        </div>
      </div>
      <div className="mt-1 text-right text-[10px] text-zinc-500">{Number.isFinite(ratio) ? `${ratio.toFixed(1)}× return on cost` : "no direct cost"}</div>

      {view.warnings.map((w) => (
        <div key={w} className="mt-1 flex items-start gap-1.5 text-xs text-amber-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}
        </div>
      ))}

      {mode === "modify" && (
        <div className="mt-2 grid grid-cols-2 gap-2 rounded-md border border-zinc-700 p-2 text-xs">
          {draft.tool === "draft_recovery_voucher" && (
            <>
              <label>Discount %<input type="number" min={5} max={25} className={num} value={draft.input.discount_pct}
                onChange={(e) => setDraft({ ...draft, input: { ...draft.input, discount_pct: Math.min(25, Math.max(5, Number(e.target.value))) } })} /></label>
              <label>Max value (Rp)<input type="number" step={5000} className={num} value={draft.input.max_value_idr}
                onChange={(e) => setDraft({ ...draft, input: { ...draft.input, max_value_idr: Math.max(5000, Number(e.target.value)) } })} /></label>
            </>
          )}
          {draft.tool === "draft_staff_reassignment" && (
            <>
              <label>Target zone
                <select className={num} value={draft.input.target_zone} onChange={(e) => setDraft({ ...draft, input: { ...draft.input, target_zone: e.target.value as "A" | "B" } })}>
                  <option value="A">Zone A</option><option value="B">Zone B</option>
                </select>
              </label>
              <label>Extension (min)<input type="number" step={15} min={0} max={120} className={num} value={draft.input.shift_extension_mins}
                onChange={(e) => setDraft({ ...draft, input: { ...draft.input, shift_extension_mins: Math.min(120, Math.max(0, Number(e.target.value))) } })} /></label>
            </>
          )}
          {draft.tool === "propose_floor_policy" && (
            <label className="col-span-2">Duration (min)<input type="number" min={5} max={60} className={num} value={draft.input.duration_mins}
              onChange={(e) => setDraft({ ...draft, input: { ...draft.input, duration_mins: Math.min(60, Math.max(5, Number(e.target.value))) } })} /></label>
          )}
        </div>
      )}
      {mode === "reject" && (
        <input autoFocus placeholder="Reason (optional, sent back to the agent)" className={`${num} mt-2`} value={note} onChange={(e) => setNote(e.target.value)} />
      )}

      <div className="mt-2.5 flex flex-wrap gap-2">
        {mode === "view" && (
          <>
            <button className="btn-primary flex-1" onClick={() => onDecide({ approved: true })}><Check className="h-4 w-4" />Approve &amp; Execute</button>
            <button className="btn-ghost" onClick={() => setMode("modify")}><PencilLine className="h-4 w-4" />Modify</button>
            <button className="btn-danger" onClick={() => setMode("reject")}><X className="h-4 w-4" />Reject</button>
          </>
        )}
        {mode === "modify" && (
          <>
            <button className="btn-primary flex-1" onClick={() => onDecide({ approved: true, modified: draft.input })}><Check className="h-4 w-4" />Approve modified</button>
            <button className="btn-ghost" onClick={() => { setDraft(p.action); setMode("view"); }}>Cancel</button>
          </>
        )}
        {mode === "reject" && (
          <>
            <button className="btn-danger flex-1" onClick={() => onDecide({ approved: false, note: note.trim() || undefined })}><X className="h-4 w-4" />Confirm reject</button>
            <button className="btn-ghost" onClick={() => setMode("view")}>Cancel</button>
          </>
        )}
      </div>
    </div>
  );
}
