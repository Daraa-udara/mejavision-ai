"use client";

import { useState } from "react";
import { AlertCircle, Check, Cpu, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { formatIdr } from "@/lib/economics";
import {
  computeChoiceCostIdr,
  getDefaultChoiceFromPlan,
  type ManagerDecisionChoice,
  type RecoveryPlan,
} from "@/lib/chaos/planner";

interface Props {
  plan: RecoveryPlan;
  decisionError: string | null;
  onApprove: () => void;
  onModifyConfirm: (choice: ManagerDecisionChoice) => void;
  onReject: () => void;
}

export default function CopilotDecisionPanel({
  plan,
  decisionError,
  onApprove,
  onModifyConfirm,
  onReject,
}: Props) {
  const [modifying, setModifying] = useState(false);
  const [draft, setDraft] = useState<ManagerDecisionChoice>(() => getDefaultChoiceFromPlan(plan));

  const runnerAction = plan.actions.find((a) => a.id === "relief_runner");
  const priorityAction = plan.actions.find((a) => a.id === "kitchen_priority");
  const dispatchAction = plan.actions.find((a) => a.id === "assisted_dispatch");

  const draftCost = computeChoiceCostIdr(draft);
  const draftOverBudget = draftCost > plan.budgetLimitIdr;
  const hasAnyActionSelected =
    draft.assistedDispatch || draft.useReliefRunner || draft.priorityTableId !== null;

  const openModify = () => {
    setDraft(getDefaultChoiceFromPlan(plan));
    setModifying(true);
  };

  return (
    <div className="flex flex-col gap-2 rounded-2xl border-2 border-[#EA580C]/45 bg-white p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[#EA580C]">
              <ShieldCheck className="h-3.5 w-3.5" />
              MejaVision Copilot
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-0.5 text-[10px] font-semibold text-[#4E4844]">
              <Cpu className="h-2.5 w-2.5" />
              {plan.engineLabel}
            </span>
          </div>
          <h2 className="mt-1 font-display text-base font-bold leading-snug text-[#18181B]">
            {plan.headline}
          </h2>
        </div>
        <div className="shrink-0 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-1.5 text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
            Extra cost
          </div>
          <div className="font-mono text-sm font-bold text-[#18181B]">
            {formatIdr(modifying ? draftCost : plan.recommendedCostIdr)}
          </div>
        </div>
      </div>

      {/* Observed Evidence */}
      <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
          Observed floor state at 19:00
        </div>
        <ul className="mt-1 space-y-0.5 text-[11.5px] leading-snug text-[#262321]">
          {plan.evidence.map((line, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#EA580C]" aria-hidden />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Prioritized Actions OR Modify Controls */}
      {!modifying ? (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
            Proposed actions (limit {formatIdr(plan.budgetLimitIdr)})
          </div>
          {plan.actions.map((action) => {
            const included = action.recommended && action.available;
            return (
              <div
                key={action.id}
                className={`rounded-xl border px-2.5 py-1.5 ${
                  included
                    ? "border-[#18181B]/20 bg-white"
                    : "border-dashed border-[#DFDAD2] bg-[#F6F6F4]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        included
                          ? "bg-[#18181B] text-white"
                          : "bg-[#DFDAD2] text-[#6E6761]"
                      }`}
                    >
                      {included ? "✓" : "–"}
                    </span>
                    <span className="text-xs font-semibold text-[#18181B]">{action.title}</span>
                  </div>
                  <span className="font-mono text-xs font-bold text-[#262321]">
                    {formatIdr(action.costIdr)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[#4E4844]">
                  {action.available ? action.detail : action.unavailableReason}
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-[#18181B]/25 bg-[#F6F6F4] p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#18181B]">Modify recovery actions</span>
            <span className="font-mono text-xs font-semibold text-[#4E4844]">
              Limit {formatIdr(plan.budgetLimitIdr)}
            </span>
          </div>

          {/* Toggle Assisted Dispatch */}
          {dispatchAction && (
            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-[#DFDAD2] bg-white p-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#18181B]">{dispatchAction.title}</div>
                <div className="text-[11px] text-[#4E4844]">
                  30s floor alerts &amp; urgency-ranked task selection · Rp0
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.assistedDispatch}
                onChange={(e) => setDraft((d) => ({ ...d, assistedDispatch: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-[#EA580C]"
              />
            </label>
          )}

          {/* Toggle Relief Runner */}
          {runnerAction && (
            <label
              className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 ${
                runnerAction.available
                  ? "cursor-pointer border-[#DFDAD2] bg-white"
                  : "cursor-not-allowed border-dashed border-[#DFDAD2] bg-[#EFECE7]/60 opacity-80"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-[#18181B]">{runnerAction.title}</span>
                  <span className="font-mono text-[11px] font-bold text-[#EA580C]">
                    {formatIdr(runnerAction.costIdr)}
                  </span>
                </div>
                <div className="text-[11px] text-[#4E4844]">
                  {runnerAction.available
                    ? "Adds 1 active waiter from 19:00–19:30, then expires automatically."
                    : runnerAction.unavailableReason}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!runnerAction.available}
                checked={draft.useReliefRunner}
                onChange={(e) => setDraft((d) => ({ ...d, useReliefRunner: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-[#EA580C]"
              />
            </label>
          )}

          {/* Toggle Eligible Priority Kitchen Order */}
          {priorityAction && (
            <label
              className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 ${
                priorityAction.available && priorityAction.targetTableId
                  ? "cursor-pointer border-[#DFDAD2] bg-white"
                  : "cursor-not-allowed border-dashed border-[#DFDAD2] bg-[#EFECE7]/60 opacity-80"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-[#18181B]">
                    {priorityAction.title}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#262321]">Rp0</span>
                </div>
                <div className="text-[11px] text-[#4E4844]">
                  {priorityAction.available
                    ? priorityAction.detail
                    : priorityAction.unavailableReason}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!priorityAction.available || !priorityAction.targetTableId}
                checked={Boolean(draft.priorityTableId)}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    priorityTableId: e.target.checked ? priorityAction.targetTableId ?? null : null,
                  }))
                }
                className="mt-0.5 h-4 w-4 accent-[#EA580C]"
              />
            </label>
          )}

          {!hasAnyActionSelected && (
            <p className="text-[11px] font-medium text-amber-800">
              All actions turned off — confirming will run standard manual service (Rp0).
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={draftOverBudget}
              onClick={() => onModifyConfirm(draft)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-[#C2410C] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Confirm ({formatIdr(draftCost)})</span>
            </button>
            <button
              type="button"
              onClick={() => setModifying(false)}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DFDAD2] bg-white px-3 py-2 text-xs font-semibold text-[#262321] hover:border-[#6E6761]"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Expected Effect & Trade-Off */}
      {!modifying && (
        <div className="space-y-1 rounded-xl border border-[#EFECE7] bg-[#F6F6F4]/50 px-2.5 py-2 text-[11px] leading-snug text-[#4E4844]">
          <div>
            <strong className="text-[#18181B]">Expected effect:</strong> {plan.expectedEffect}
          </div>
          <div>
            <strong className="text-[#18181B]">Trade-off:</strong> {plan.tradeoff}
          </div>
        </div>
      )}

      {decisionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{decisionError}</span>
        </div>
      )}

      {/* Primary Decision Controls */}
      {!modifying && (
        <div className="space-y-1.5 pt-0.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onApprove}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-[#C2410C] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B] focus-visible:ring-offset-1"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Approve plan</span>
            </button>
            <button
              type="button"
              onClick={openModify}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] transition-colors hover:bg-[#EFECE7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Modify</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onReject}
            className="flex w-full flex-col items-center rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-1.5 text-center transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]"
          >
            <span className="text-xs font-semibold text-[#262321]">Reject plan</span>
            <span className="text-[10.5px] text-[#6E6761]">
              Runs standard manual service · Rp0 extra cost · No actions applied
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
