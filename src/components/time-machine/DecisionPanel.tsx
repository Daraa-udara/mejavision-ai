"use client";

import { Check, Cpu, GitBranch, Sparkles, UserPlus, Wrench } from "lucide-react";
import { formatIdr } from "@/lib/economics";
import { evaluateInterventionEligibility } from "@/lib/timeMachine/engine";
import { formatShiftClock } from "@/lib/timeMachine/scenarios";
import {
  TM_CONSTANTS,
  type CopilotRecommendation,
  type Intervention,
  type ShiftScenario,
  type SimWorldCheckpoint,
} from "@/lib/timeMachine/types";

interface Props {
  scenario: ShiftScenario;
  checkpointAtCut: SimWorldCheckpoint;
  budgetLimitIdr: number;
  selectedIntervention: Intervention;
  recommendation: CopilotRecommendation | null;
  errorMessage: string | null;
  onChangeBudget: (limit: number) => void;
  onSelectIntervention: (inv: Intervention) => void;
  onFindBestMove: () => void;
  onRewriteHistory: () => void;
}

export default function DecisionPanel({
  scenario,
  checkpointAtCut,
  budgetLimitIdr,
  selectedIntervention,
  recommendation,
  errorMessage,
  onChangeBudget,
  onSelectIntervention,
  onFindBestMove,
  onRewriteHistory,
}: Props) {
  const cutClock = formatShiftClock(checkpointAtCut.sec, scenario.startMinutes);

  const options: {
    intervention: Intervention;
    title: string;
    detail: string;
    costIdr: number;
    icon: typeof Wrench;
  }[] = [
    {
      intervention: { kind: "clear_next", tableId: scenario.defaultPriorityTableId },
      title: `Clear Meja ${scenario.defaultPriorityTableId.replace(/^T/, "")} next`,
      detail:
        "Put Meja 5's pending reset ahead of earlier waiting clears once. Active jobs, notice delays, and durations stay unchanged.",
      costIdr: 0,
      icon: Wrench,
    },
    {
      intervention: { kind: "relief_runner" },
      title: "Call a relief runner (15 min)",
      detail:
        "Add 1 cross-trained floor worker for 15 simulated minutes under standard dispatch (Rp28.000/hr → Rp7.000 block).",
      costIdr: TM_CONSTANTS.runnerCostIdr,
      icon: UserPlus,
    },
    {
      intervention: { kind: "none" },
      title: "Keep the original plan",
      detail: "Apply no change at this instant. Useful to prove identical deterministic replay.",
      costIdr: 0,
      icon: Check,
    },
  ];

  const selectedElig = evaluateInterventionEligibility(
    scenario,
    checkpointAtCut,
    selectedIntervention,
    budgetLimitIdr,
  );

  const isSameIntervention = (a: Intervention, b: Intervention) =>
    a.kind === b.kind && (a.tableId ?? "") === (b.tableId ?? "");

  return (
    <div className="flex flex-col gap-3 rounded-2xl border-2 border-[#EA580C]/45 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#EA580C]">
            Decision Point · {cutClock}
          </span>
          <h2 className="mt-0.5 font-display text-lg font-bold text-[#18181B]">
            What would you change?
          </h2>
          <p className="mt-0.5 text-[11.5px] text-[#4E4844]">
            Original shift stays preserved. One decision branches forward from {cutClock}.
          </p>
        </div>
      </div>

      {/* Extra Payroll Limit Toggle (Rp0 / Rp7.000) */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2">
        <div>
          <div className="text-xs font-semibold text-[#18181B]">Extra payroll limit</div>
          <div className="text-[11px] text-[#6E6761]">15-min runner costs Rp7.000</div>
        </div>
        <div
          className="inline-flex rounded-lg border border-[#DFDAD2] bg-white p-0.5"
          role="group"
          aria-label="Extra payroll limit"
        >
          {TM_CONSTANTS.budgetOptions.map((limit) => {
            const active = budgetLimitIdr === limit;
            return (
              <button
                key={limit}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeBudget(limit)}
                className={`min-h-[34px] rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                  active ? "bg-[#18181B] text-white" : "text-[#4E4844] hover:text-[#18181B]"
                }`}
              >
                {formatIdr(limit)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Intervention Options */}
      <div className="space-y-2" role="radiogroup" aria-label="Choose one decision">
        {options.map((opt) => {
          const elig = evaluateInterventionEligibility(
            scenario,
            checkpointAtCut,
            opt.intervention,
            budgetLimitIdr,
          );
          const selected = isSameIntervention(selectedIntervention, opt.intervention);
          const recommended = Boolean(
            recommendation && isSameIntervention(recommendation.winner.intervention, opt.intervention),
          );
          const Icon = opt.icon;

          return (
            <button
              key={opt.title}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={!elig.eligible}
              onClick={() => onSelectIntervention(opt.intervention)}
              className={`flex w-full items-start justify-between gap-2.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
                !elig.eligible
                  ? "cursor-not-allowed border-dashed border-[#DFDAD2] bg-[#F6F6F4]/70 opacity-75"
                  : selected
                    ? "border-[#EA580C] bg-[#FFF4EC]/75 text-[#18181B]"
                    : "border-[#DFDAD2] bg-white hover:border-[#6E6761]"
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
                  <span className="text-xs font-bold text-[#18181B]">{opt.title}</span>
                  {recommended && (
                    <span className="rounded-full bg-[#18181B] px-2 py-0.5 text-[10px] font-bold text-white">
                      Copilot pick
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[#4E4844]">
                  {elig.eligible ? opt.detail : elig.reason}
                </p>
              </div>
              <span className="shrink-0 font-mono text-xs font-bold text-[#18181B]">
                {formatIdr(opt.costIdr)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Find the Best Move (Copilot · Retrospective simulation) */}
      <button
        type="button"
        onClick={onFindBestMove}
        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] transition-colors hover:bg-[#EFECE7]"
      >
        <Cpu className="h-3.5 w-3.5 text-[#EA580C]" />
        <span>Find the best move</span>
      </button>

      {/* Copilot Recommendation Card */}
      {recommendation && (
        <div className="space-y-1.5 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3 text-[11.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-bold text-[#18181B]">
              <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />
              {recommendation.engineLabel}
            </span>
            <span className="font-mono text-[10.5px] font-semibold text-[#6E6761]">
              Limit {formatIdr(recommendation.budgetLimitIdr)}
            </span>
          </div>
          <p className="leading-snug text-[#262321]">{recommendation.explanation}</p>
          <p className="text-[11px] text-[#4E4844]">
            <strong>Trade-off:</strong> {recommendation.tradeoff}
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {/* Primary Rewrite History Confirmation CTA */}
      <button
        type="button"
        disabled={!selectedElig.eligible}
        onClick={onRewriteHistory}
        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#C2410C] disabled:cursor-not-allowed disabled:bg-[#DFDAD2] disabled:text-[#6E6761]"
      >
        <GitBranch className="h-4 w-4" />
        <span>Rewrite history</span>
      </button>
    </div>
  );
}
