"use client";

import { ArrowRight, CheckCircle2, Compass, X } from "lucide-react";
import type { PriorityItem } from "@/lib/dashboard/uxHelpers";

/**
 * Single-step progressive walkthrough banner (shows ONE relevant instruction at a time).
 * Never marks a step completed merely because an issue exists, and never auto-executes
 * an audit, table change, or dispatch.
 */
export default function GuidedTaskBanner({
  source,
  simRunning,
  topIssue,
  hasSelectedTable,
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
  hasSelectedTable: boolean;
  pendingCount: number;
  hasCompletedDecision: boolean;
  hasRunAudit: boolean;
  onSelectTable: (tableId: string) => void;
  onOpenAiTab: () => void;
  onFocusStart: () => void;
  onDismiss: () => void;
}) {
  // Genuine user-driven progression: Step 1 only completes after the user actually inspects a table.
  const step1Done = hasSelectedTable;
  const step2Done = hasRunAudit || pendingCount > 0 || hasCompletedDecision;
  const step3Done = hasCompletedDecision;

  const activeStep = !step1Done ? 1 : !step2Done ? 2 : !step3Done ? 3 : 4;

  return (
    <section
      aria-label="Optional practice guide"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-amber-50/85 px-3.5 py-2 text-xs text-zinc-900"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-600 px-2 py-0.5 text-[10.5px] font-bold text-white">
          {activeStep === 4 ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Done
            </>
          ) : (
            <>
              <Compass className="h-3 w-3" />
              Guide {activeStep}/3
            </>
          )}
        </span>

        {activeStep === 1 && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {topIssue ? (
              <>
                <span>
                  Inspect the highest-priority table:{" "}
                  <strong>
                    {topIssue.tableName} ({topIssue.headline})
                  </strong>
                  .
                </span>
                <button
                  type="button"
                  onClick={() => onSelectTable(topIssue.tableId)}
                  className="inline-flex items-center gap-1 font-semibold text-[#C2410C] underline underline-offset-2 hover:text-[#18181B]"
                >
                  Open {topIssue.tableName}
                  <ArrowRight className="h-3 w-3" />
                </button>
              </>
            ) : source === "sim" ? (
              <>
                <span>No table needs attention yet.</span>
                <button
                  type="button"
                  onClick={onFocusStart}
                  className="inline-flex items-center gap-1 font-semibold text-[#C2410C] underline underline-offset-2 hover:text-[#18181B]"
                >
                  {simRunning ? "Watch the floor for incoming rush" : "Start the practice shift"}
                  <ArrowRight className="h-3 w-3" />
                </button>
              </>
            ) : (
              <span>Wait for an issue on the feed, or switch to Simulation to try a busy shift.</span>
            )}
          </div>
        )}

        {activeStep === 2 && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span>Next, open AI Copilot to see what AI checks automatically vs. what waits for your approval.</span>
            <button
              type="button"
              onClick={onOpenAiTab}
              className="inline-flex items-center gap-1 font-semibold text-[#C2410C] underline underline-offset-2 hover:text-[#18181B]"
            >
              Open AI Copilot
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}

        {activeStep === 3 && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {pendingCount > 0 ? (
              <span>
                Review the {pendingCount} waiting AI proposal{pendingCount === 1 ? "" : "s"} — approve, modify, or reject one to verify the outcome.
              </span>
            ) : (
              <span>No approval was needed for this floor state. Start the rush or pick another scenario to trigger one.</span>
            )}
          </div>
        )}

        {activeStep === 4 && (
          <span>
            Decision recorded! Check the updated table on the floor or inspect <strong>Audit &amp; Ledger</strong> below.
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss guide"
        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-zinc-600 transition hover:bg-amber-100 hover:text-zinc-950"
      >
        Dismiss
        <X className="h-3.5 w-3.5" />
      </button>
    </section>
  );
}
