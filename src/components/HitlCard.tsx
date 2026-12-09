"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Crown, PencilLine, ShieldAlert, X } from "lucide-react";
import type { AgentAction, PendingAction } from "@/lib/agent/protocol";
import { formatIdr } from "@/lib/economics";

export type CardDecision = {
  approved: boolean;
  note?: string;
  modified?: AgentAction["input"];
  markVipExempt?: boolean;
};

const TOOL_LABEL: Record<AgentAction["tool"], string> = {
  draft_soft_upsell_offer: "Soft Upsell Offer",
  draft_policy_courtesy_reminder: "Policy Courtesy Reminder",
  draft_recovery_voucher: "Recovery Voucher",
  draft_staff_reassignment: "Staff Dispatch",
  propose_floor_policy: "Floor Policy",
  trigger_kitchen_prep_priority: "Kitchen Priority",
};

function primaryApproveLabel(tool: AgentAction["tool"]): string {
  switch (tool) {
    case "draft_soft_upsell_offer":
      return "Approve Soft Upsell";
    case "draft_policy_courtesy_reminder":
      return "Approve Policy Reminder";
    default:
      return "Approve Recovery/Dispatch";
  }
}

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
  const isHighRisk = view.risk === "high";
  const hasTableId = "table_id" in p.action.input;

  if (decision) {
    return (
      <motion.div
        layout
        initial={{ opacity: 0.7, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        className={`rounded-xl border p-3 text-sm ${
          decision.approved
            ? "border-emerald-500/40 bg-emerald-50"
            : "border-black/[0.08] bg-[#F6F6F4]"
        }`}
      >
        <div className="flex items-center gap-2">
          {decision.approved ? (
            <Check className="h-4 w-4 text-emerald-700" />
          ) : decision.markVipExempt ? (
            <Crown className="h-4 w-4 text-amber-600" />
          ) : (
            <X className="h-4 w-4 text-zinc-500" />
          )}
          <span className={decision.approved ? "font-semibold text-emerald-900" : "text-zinc-500 line-through"}>
            {p.title}
          </span>
        </div>
        <div className="mt-1 text-xs text-zinc-600">
          {decision.approved
            ? `Approved${decision.modified ? " (modified)" : ""} · Committed to store, Staff Queue & Audit Log`
            : decision.markVipExempt
              ? `Rejected & marked VIP Exempt${decision.note ? `: ${decision.note}` : ""}`
              : `Rejected${decision.note ? `: ${decision.note}` : ""}`}
        </div>
      </motion.div>
    );
  }

  const num =
    "mt-1 w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono text-sm text-zinc-900 outline-none focus:border-[#18181B]";

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className={`rounded-xl border-2 p-3.5 shadow-sm ${
        isHighRisk
          ? "border-red-600/70 bg-red-50/65"
          : "border-black/15 bg-white"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#EA580C]">
          <ShieldAlert className="h-3.5 w-3.5" />
          HITL Gate · {TOOL_LABEL[p.action.tool]}
        </div>
        {isHighRisk ? (
          <span className="chip border border-red-600/40 bg-red-100 text-red-800">
            <span className="relative flex h-2.5 w-2.5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#DC2626] opacity-75" />
              <AlertTriangle className="relative h-2.5 w-2.5 text-[#DC2626]" />
            </span>
            high risk
          </span>
        ) : (
          <span
            className={`chip border ${
              view.risk === "medium"
                ? "border-amber-400/50 bg-amber-50 text-amber-800"
                : "border-emerald-400/40 bg-emerald-50 text-emerald-800"
            }`}
          >
            {view.risk} risk
          </span>
        )}
      </div>

      <div className="mt-1.5 font-display text-sm font-bold text-zinc-900">{view.title}</div>
      <div className="text-xs text-zinc-600">{view.target}</div>

      {view.evidence && (
        <div className="mt-2 rounded-lg border border-violet-200 bg-violet-50/80 px-2.5 py-1.5 font-mono text-[10.5px] text-violet-900">
          <strong>CV + POS Evidence:</strong> {view.evidence}
        </div>
      )}

      <div className="mt-2 rounded-lg border border-black/[0.06] bg-[#F6F6F4] p-2.5 text-xs leading-relaxed text-zinc-700">
        <span className="font-semibold text-zinc-900">Agent reasoning: </span>
        {view.reasoning}
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl border border-black/[0.07] bg-[#F6F6F4] p-2">
          <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">Action Cost</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-red-700">
            {formatIdr(view.costIdr)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2">
          <div className="text-[10px] font-medium uppercase tracking-wider text-emerald-700">Opp. Cost Protected</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-emerald-800">
            {formatIdr(view.protectedIdr)}
          </div>
        </div>
      </div>

      <div className="mt-1 text-right font-mono text-[10px] text-zinc-500">
        {Number.isFinite(ratio) ? `${ratio.toFixed(1)}× return on action cost` : "zero direct margin cost"}
      </div>

      {view.warnings.map((w) => (
        <div
          key={w}
          className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          {w}
        </div>
      ))}

      <AnimatePresence mode="wait">
        {mode === "modify" && (
          <motion.div
            key="modify"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-2.5 grid grid-cols-2 gap-2 overflow-hidden rounded-xl border border-black/10 bg-[#F6F6F4] p-2.5 text-xs text-zinc-700"
          >
            {draft.tool === "draft_soft_upsell_offer" && (
              <>
                <label className="col-span-2">
                  Offer name
                  <input
                    className={`${num} font-sans`}
                    value={draft.input.offer_name}
                    onChange={(e) =>
                      setDraft({ ...draft, input: { ...draft.input, offer_name: e.target.value } })
                    }
                  />
                </label>
                <label>
                  Price (Rp)
                  <input
                    type="number"
                    step={5000}
                    className={num}
                    value={draft.input.offer_price_idr}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: { ...draft.input, offer_price_idr: Math.max(15_000, Number(e.target.value)) },
                      })
                    }
                  />
                </label>
                <label>
                  Cost (Rp)
                  <input
                    type="number"
                    step={2000}
                    className={num}
                    value={draft.input.estimated_cost_idr}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: { ...draft.input, estimated_cost_idr: Math.max(0, Number(e.target.value)) },
                      })
                    }
                  />
                </label>
              </>
            )}
            {draft.tool === "draft_policy_courtesy_reminder" && (
              <label className="col-span-2">
                Polite runner message
                <input
                  className={`${num} font-sans`}
                  value={draft.input.message}
                  onChange={(e) =>
                    setDraft({ ...draft, input: { ...draft.input, message: e.target.value } })
                  }
                />
              </label>
            )}
            {draft.tool === "draft_recovery_voucher" && (
              <>
                <label>
                  Discount %
                  <input
                    type="number"
                    min={5}
                    max={25}
                    className={num}
                    value={draft.input.discount_pct}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: {
                          ...draft.input,
                          discount_pct: Math.min(25, Math.max(5, Number(e.target.value))),
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Max value (Rp)
                  <input
                    type="number"
                    step={5000}
                    className={num}
                    value={draft.input.max_value_idr}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: { ...draft.input, max_value_idr: Math.max(5000, Number(e.target.value)) },
                      })
                    }
                  />
                </label>
              </>
            )}
            {draft.tool === "draft_staff_reassignment" && (
              <>
                <label>
                  Target zone
                  <select
                    className={num}
                    value={draft.input.target_zone}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: { ...draft.input, target_zone: e.target.value as "A" | "B" },
                      })
                    }
                  >
                    <option value="A">Zone A</option>
                    <option value="B">Zone B</option>
                  </select>
                </label>
                <label>
                  Extension (min)
                  <input
                    type="number"
                    step={15}
                    min={0}
                    max={120}
                    className={num}
                    value={draft.input.shift_extension_mins}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        input: {
                          ...draft.input,
                          shift_extension_mins: Math.min(120, Math.max(0, Number(e.target.value))),
                        },
                      })
                    }
                  />
                </label>
              </>
            )}
            {draft.tool === "propose_floor_policy" && (
              <label className="col-span-2">
                Duration (min)
                <input
                  type="number"
                  min={5}
                  max={60}
                  className={num}
                  value={draft.input.duration_mins}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      input: {
                        ...draft.input,
                        duration_mins: Math.min(60, Math.max(5, Number(e.target.value))),
                      },
                    })
                  }
                />
              </label>
            )}
          </motion.div>
        )}

        {mode === "reject" && (
          <motion.div
            key="reject"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <input
              autoFocus
              placeholder="Reason (optional, sent back to the agent)"
              className={`${num} mt-2.5 font-sans`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {mode === "view" && (
          <>
            <button className="btn-primary flex-1 !px-3 !py-2 text-xs" onClick={() => onDecide({ approved: true })}>
              <Check className="h-3.5 w-3.5" />
              {primaryApproveLabel(p.action.tool)}
            </button>
            <button className="btn-ghost !px-2.5 !py-2 text-xs" onClick={() => setMode("modify")} title="Modify parameters">
              <PencilLine className="h-3.5 w-3.5" />
            </button>
            <button
              className="btn-danger !px-2.5 !py-2 text-xs"
              onClick={() => setMode("reject")}
            >
              <X className="h-3.5 w-3.5" />
              Reject / VIP
            </button>
          </>
        )}
        {mode === "modify" && (
          <>
            <button
              className="btn-primary flex-1 !py-2 text-xs"
              onClick={() => onDecide({ approved: true, modified: draft.input })}
            >
              <Check className="h-3.5 w-3.5" />
              Approve modified
            </button>
            <button
              className="btn-ghost !py-2 text-xs"
              onClick={() => {
                setDraft(p.action);
                setMode("view");
              }}
            >
              Cancel
            </button>
          </>
        )}
        {mode === "reject" && (
          <>
            {hasTableId && (
              <button
                className="btn-ghost flex-1 !border-amber-400 !bg-amber-50 !py-2 text-xs !text-amber-900 hover:!bg-amber-100"
                onClick={() =>
                  onDecide({
                    approved: false,
                    markVipExempt: true,
                    note: note.trim() || "Marked VIP Exempt by manager",
                  })
                }
              >
                <Crown className="h-3.5 w-3.5 text-amber-600" />
                Mark VIP Exempt
              </button>
            )}
            <button
              className="btn-danger flex-1 !py-2 text-xs"
              onClick={() => onDecide({ approved: false, note: note.trim() || undefined })}
            >
              <X className="h-3.5 w-3.5" />
              Reject
            </button>
            <button className="btn-ghost !py-2 text-xs" onClick={() => setMode("view")}>
              Cancel
            </button>
          </>
        )}
      </div>
    </motion.div>
  );
}
