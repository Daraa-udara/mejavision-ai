"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Flame, RefreshCw, RotateCcw } from "lucide-react";
import { formatIdr } from "@/lib/economics";
import {
  formatPpDelta,
  formatSlaDisplay,
  formatWaitDisplay,
} from "@/lib/chaos/metrics";
import type { ChaosUiSnapshot } from "@/lib/chaos/controller";

interface Props {
  snapshot: ChaosUiSnapshot;
  onRetryDecision: () => void;
  onNewCrisis: () => void;
  onNewSeed: () => void;
}

export default function ChaosResultsPanel({
  snapshot,
  onRetryDecision,
  onNewCrisis,
  onNewSeed,
}: Props) {
  const [logOpen, setLogOpen] = useState(false);
  const comp = snapshot.comparison;
  if (!comp) return null;

  const { standard: std, response: resp } = comp;

  const badgeTone =
    comp.verdict === "benefit"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : comp.verdict === "cost"
        ? "border-red-300 bg-red-50 text-red-900"
        : "border-[#DFDAD2] bg-[#F6F6F4] text-[#18181B]";

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#DFDAD2] bg-white p-4">
      {/* Signed Headline Outcome */}
      <div className={`rounded-xl border p-3.5 ${badgeTone}`}>
        <div className="text-[10px] font-semibold uppercase tracking-[0.1em] opacity-80">
          Modeled estimates · One simulated hour (19:00–20:00)
        </div>
        <h2 className="mt-1 font-display text-xl font-bold tracking-tight">
          {comp.headline}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed opacity-95">{comp.explanation}</p>
        {comp.downside && (
          <p className="mt-1.5 border-t border-current/15 pt-1.5 text-[11px] font-medium opacity-90">
            <strong>Trade-off:</strong> {comp.downside}
          </p>
        )}
      </div>

      {/* Paired Final Metrics Table */}
      <div className="overflow-hidden rounded-xl border border-[#DFDAD2]">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#DFDAD2] bg-[#F6F6F4] text-[10.5px] font-semibold text-[#6E6761]">
              <th className="px-2.5 py-2 text-left">Metric</th>
              <th className="px-2 py-2 text-right">Standard</th>
              <th className="px-2.5 py-2 text-right text-[#18181B]">Your response</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE7] font-mono tabular-nums">
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Lost sales
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {formatIdr(std.lostSalesIdr)}
              </td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#18181B]">
                {formatIdr(resp.lostSalesIdr)}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Parties lost
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{std.partiesLost}</td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#18181B]">
                {resp.partiesLost}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Still waiting at 20:00
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {std.partiesStillWaiting}
              </td>
              <td className="px-2.5 py-1.5 text-right font-semibold text-[#18181B]">
                {resp.partiesStillWaiting}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Avg first-service wait
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {formatWaitDisplay(std.avgFirstServiceWaitMs)}
              </td>
              <td className="px-2.5 py-1.5 text-right font-semibold text-[#18181B]">
                {formatWaitDisplay(resp.avgFirstServiceWaitMs)}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Service ≤ 12 min
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{formatSlaDisplay(std)}</td>
              <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-semibold text-[#18181B]">
                {formatSlaDisplay(resp)}
                {comp.slaDeltaPp !== null && (
                  <span className="ml-1 whitespace-nowrap text-[10px] text-[#6E6761]">
                    ({formatPpDelta(comp.slaDeltaPp)})
                  </span>
                )}
              </td>
            </tr>
            <tr className="bg-[#F6F6F4]/60">
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#4E4844]">
                Completed revenue (separate)
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {formatIdr(std.completedRevenueIdr)}
              </td>
              <td className="px-2.5 py-1.5 text-right font-semibold text-[#262321]">
                {formatIdr(resp.completedRevenueIdr)}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Extra response cost
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{formatIdr(0)}</td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#EA580C]">
                {formatIdr(resp.actionCostIdr)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Primary Retry / New Crisis Controls */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onRetryDecision}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#C2410C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Try another decision</span>
        </button>
        <button
          type="button"
          onClick={onNewCrisis}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-3 py-2.5 text-xs font-bold text-[#18181B] transition-colors hover:bg-[#EFECE7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
        >
          <Flame className="h-3.5 w-3.5 text-[#EA580C]" />
          <span>New crisis</span>
        </button>
      </div>

      {/* Seed & Accountability Record */}
      <div className="flex items-center justify-between gap-2 border-t border-[#EFECE7] pt-2 text-[11px] text-[#6E6761]">
        <span className="font-mono">Reproducible seed #{snapshot.scenario.seed}</span>
        <button
          type="button"
          onClick={onNewSeed}
          className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-1 text-[11px] font-semibold text-[#262321] hover:border-[#6E6761]"
        >
          <RefreshCw className="h-3 w-3" />
          <span>Try new seed</span>
        </button>
      </div>

      <div>
        <button
          type="button"
          aria-expanded={logOpen}
          onClick={() => setLogOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-lg py-1 text-xs font-semibold text-[#4E4844] hover:text-[#18181B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
        >
          <span>Decision &amp; event record ({snapshot.accountability.length})</span>
          {logOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {logOpen && (
          <ol className="mt-1.5 max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-2.5 text-[11px]">
            {snapshot.accountability.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-[#EFECE7] bg-white px-2.5 py-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#18181B]">{entry.title}</span>
                  <span className="font-mono text-[10px] text-[#6E6761]">{entry.clock}</span>
                </div>
                <p className="mt-0.5 leading-snug text-[#4E4844]">{entry.detail}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
