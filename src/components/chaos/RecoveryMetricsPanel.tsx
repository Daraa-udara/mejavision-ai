"use client";

import { FastForward, Pause, Play, RotateCcw } from "lucide-react";
import { formatIdr } from "@/lib/economics";
import { formatSlaDisplay, formatWaitDisplay } from "@/lib/chaos/metrics";
import type { ChaosUiSnapshot, ViewSide } from "@/lib/chaos/controller";

interface Props {
  snapshot: ChaosUiSnapshot;
  activeSide: ViewSide;
  onSelectSide: (side: ViewSide) => void;
  onTogglePause: () => void;
  onSkip: () => void;
  onRestart: () => void;
}

export default function RecoveryMetricsPanel({
  snapshot,
  activeSide,
  onSelectSide,
  onTogglePause,
  onSkip,
  onRestart,
}: Props) {
  const std = snapshot.standard.metrics;
  const resp = snapshot.response.metrics;
  const isPaused = snapshot.phase === "paused";

  const rows: { label: string; standard: string; response: string; highlight?: "better" | "worse" | "neutral" }[] = [
    {
      label: "Lost sales",
      standard: formatIdr(std.lostSalesIdr),
      response: formatIdr(resp.lostSalesIdr),
      highlight:
        resp.lostSalesIdr < std.lostSalesIdr
          ? "better"
          : resp.lostSalesIdr > std.lostSalesIdr
            ? "worse"
            : "neutral",
    },
    {
      label: "Parties lost",
      standard: String(std.partiesLost),
      response: String(resp.partiesLost),
      highlight:
        resp.partiesLost < std.partiesLost
          ? "better"
          : resp.partiesLost > std.partiesLost
            ? "worse"
            : "neutral",
    },
    {
      label: "Door queue now",
      standard: String(std.partiesStillWaiting),
      response: String(resp.partiesStillWaiting),
    },
    {
      label: "Service ≤ 12 min",
      standard: formatSlaDisplay(std),
      response: formatSlaDisplay(resp),
      highlight:
        resp.slaRate !== null && std.slaRate !== null
          ? resp.slaRate > std.slaRate
            ? "better"
            : resp.slaRate < std.slaRate
              ? "worse"
              : "neutral"
          : "neutral",
    },
    {
      label: "Avg first service",
      standard: formatWaitDisplay(std.avgFirstServiceWaitMs),
      response: formatWaitDisplay(resp.avgFirstServiceWaitMs),
    },
    {
      label: "Active waiters",
      standard: String(snapshot.standard.waiters.active),
      response: String(snapshot.response.waiters.active),
    },
    {
      label: "Extra action cost",
      standard: formatIdr(0),
      response: formatIdr(resp.actionCostIdr),
    },
  ];

  const liveNet = std.lostSalesIdr - resp.lostSalesIdr - resp.actionCostIdr;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#DFDAD2] bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#EA580C]">
            {isPaused ? "Paused" : "Live Recovery · 120×"}
          </span>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="font-mono text-lg font-bold tabular-nums text-[#18181B]">
              {snapshot.clockLabel}
            </span>
            <span className="text-xs text-[#6E6761]">/ 20:00</span>
          </div>
        </div>
        <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-1 text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
            Live net delta
          </div>
          <div
            className={`font-mono text-xs font-bold tabular-nums ${
              liveNet > 0 ? "text-emerald-700" : liveNet < 0 ? "text-red-700" : "text-[#18181B]"
            }`}
          >
            {liveNet > 0 ? `+${formatIdr(liveNet)}` : liveNet < 0 ? `-${formatIdr(Math.abs(liveNet))}` : formatIdr(0)}
          </div>
        </div>
      </div>

      {/* Synchronized Progress Bar */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#EFECE7]" role="progressbar" aria-valuenow={Math.round(snapshot.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Simulation progress">
        <div
          className="h-full rounded-full bg-[#EA580C] transition-[width] duration-150"
          style={{ width: `${Math.round(snapshot.progress * 100)}%` }}
        />
      </div>

      {/* Floor View Switcher (never restarts either run) */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-1" role="tablist" aria-label="Floor view">
        <button
          type="button"
          role="tab"
          aria-selected={activeSide === "response"}
          onClick={() => onSelectSide("response")}
          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
            activeSide === "response"
              ? "bg-[#18181B] text-white"
              : "text-[#4E4844] hover:text-[#18181B]"
          }`}
        >
          Your response
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSide === "standard"}
          onClick={() => onSelectSide("standard")}
          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
            activeSide === "standard"
              ? "bg-[#18181B] text-white"
              : "text-[#4E4844] hover:text-[#18181B]"
          }`}
        >
          Standard service
        </button>
      </div>

      {/* Persistent Paired Live Metrics */}
      <div className="overflow-hidden rounded-xl border border-[#DFDAD2]">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#DFDAD2] bg-[#F6F6F4] text-[10.5px] font-semibold text-[#6E6761]">
              <th className="px-2.5 py-1.5 text-left">Metric</th>
              <th className="px-2 py-1.5 text-right">Standard</th>
              <th className="px-2.5 py-1.5 text-right text-[#18181B]">Your response</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE7] font-mono tabular-nums">
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#4E4844]">
                  {r.label}
                </td>
                <td className="px-2 py-1.5 text-right text-[11.5px] text-[#6E6761]">{r.standard}</td>
                <td
                  className={`px-2.5 py-1.5 text-right text-[11.5px] font-bold ${
                    r.highlight === "better"
                      ? "text-emerald-700"
                      : r.highlight === "worse"
                        ? "text-red-700"
                        : "text-[#18181B]"
                  }`}
                >
                  {r.response}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Playback Controls */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={onTogglePause}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DFDAD2] bg-white px-2.5 py-2 text-xs font-semibold text-[#18181B] transition-colors hover:border-[#6E6761] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
        >
          {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          <span>{isPaused ? "Resume" : "Pause"}</span>
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#18181B] px-2.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
        >
          <FastForward className="h-3.5 w-3.5" />
          <span>Skip</span>
        </button>
        <button
          type="button"
          onClick={onRestart}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-2 text-xs font-semibold text-[#4E4844] transition-colors hover:border-[#6E6761] hover:text-[#18181B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Restart</span>
        </button>
      </div>
    </div>
  );
}
