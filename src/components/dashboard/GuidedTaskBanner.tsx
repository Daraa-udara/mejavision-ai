"use client";

import { ArrowRight, CheckCircle2, Compass, X } from "lucide-react";
import type { PriorityItem } from "@/lib/dashboard/uxHelpers";

export default function GuidedTaskBanner({
  source,
  simRunning,
  topIssue,
  pendingCount,
  hasCompletedDecision,
  hasRunAudit,
  onSelectTable,
  onOpenAiTab,
  onFocusStart,
  onDismiss,
}: {
  source: "sim" | "demo" | "webcam";
  simRunning: boolean;
  topIssue: PriorityItem | null;
  pendingCount: number;
  hasCompletedDecision: boolean;
  hasRunAudit: boolean;
  onSelectTable: (tableId: string) => void;
  onOpenAiTab: () => void;
  onFocusStart: () => void;
  onDismiss: () => void;
}) {
  const step1Done = Boolean(topIssue);
  const step2Done = hasRunAudit || pendingCount > 0 || hasCompletedDecision;
  const step3Done = hasCompletedDecision;

  return (
    <section
      aria-label="Optional quick walkthrough"
      className="rounded-xl border border-amber-300/80 bg-amber-50/75 px-3.5 py-2.5 text-xs text-zinc-800"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-amber-600 text-white">
            <Compass className="h-3.5 w-3.5" />
          </span>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-zinc-950">Quick tour: Complete one simulated decision</span>
              <span className="text-[11px] text-zinc-600">
                Optional · Never runs AI or changes tables automatically
              </span>
            </div>

            <ol className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
              <li className="flex items-center gap-1.5">
                {step1Done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-zinc-900 text-[10px] font-bold text-white">
                    1
                  </span>
                )}
                {topIssue ? (
                  <span>
                    Top issue:{" "}
                    <button
                      type="button"
                      onClick={() => onSelectTable(topIssue.tableId)}
                      className="font-semibold text-zinc-950 underline decoration-amber-600 underline-offset-2 hover:text-[#EA580C]"
                    >
                      {topIssue.tableName} ({topIssue.headline})
                    </button>
                  </span>
                ) : source === "sim" ? (
                  <span>
                    No urgent table yet —{" "}
                    <button
                      type="button"
                      onClick={onFocusStart}
                      className="font-semibold text-zinc-950 underline decoration-amber-600 underline-offset-2 hover:text-[#EA580C]"
                    >
                      {simRunning ? "wait a few seconds for rush activity" : "press Start shift to run the rush"}
                    </button>
                  </span>
                ) : (
                  <span>Wait for the feed to detect an issue, or switch to Simulation for a busy shift.</span>
                )}
              </li>

              <li className="flex items-center gap-1.5">
                {step2Done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-zinc-400 bg-white text-[10px] font-bold text-zinc-700">
                    2
                  </span>
                )}
                <button
                  type="button"
                  onClick={onOpenAiTab}
                  className="inline-flex items-center gap-1 font-medium text-zinc-800 underline decoration-zinc-400 underline-offset-2 hover:text-[#EA580C]"
                >
                  Open AI Copilot &amp; review proposals
                  <ArrowRight className="h-3 w-3" />
                </button>
              </li>

              <li className="flex items-center gap-1.5">
                {step3Done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-zinc-400 bg-white text-[10px] font-bold text-zinc-700">
                    3
                  </span>
                )}
                <span>
                  {step3Done
                    ? "Decision recorded — check the updated table and Audit Ledger below."
                    : pendingCount > 0
                      ? `Approve, modify, or reject ${pendingCount} waiting decision${pendingCount === 1 ? "" : "s"} to see the outcome.`
                      : "Confirm or reject a proposal to see what changes."}
                </span>
              </li>
            </ol>
          </div>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss quick tour"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-zinc-600 transition hover:bg-amber-100 hover:text-zinc-950"
        >
          Dismiss
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}
