"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Hand, Pause, Play, RotateCcw, Sparkles, TrendingUp } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { updateSettings } from "@/lib/store";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus, getStatusMeta } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock, formatIdrShort } from "@/lib/economics";
import type { ManualEvent, SimStats, TableState } from "@/lib/types";

const ACTIONS: { ev: ManualEvent; label: string; from: TableState["status"][] }[] = [
  { ev: "seat", label: "Seat Guests", from: ["AVAILABLE"] },
  { ev: "serve", label: "Serve Food", from: ["WAITING", "URGENT"] },
  { ev: "leave", label: "Guests Leave (Dirty)", from: ["DINING"] },
  { ev: "clean", label: "Clean Table", from: ["DIRTY"] },
];

function Compare({ ai, manual }: { ai: SimStats; manual: SimStats }) {
  // null = nothing measured yet (no party served / no table reset): shown as "–", never as 0%.
  const sla = (s: SimStats) => (s.slaTotal ? Math.round((s.slaMet / s.slaTotal) * 100) : null);
  const dirty = (s: SimStats) => (s.dirtyCount ? s.dirtyIdleMs / s.dirtyCount : null);
  /** Which side is better: 1 = AI, -1 = manual, 0 = tie or not measured on both sides. */
  const cmp = (a: number | null, m: number | null, higherIsBetter: boolean) =>
    a === null || m === null || a === m ? 0 : (a > m) === higherIsBetter ? 1 : -1;
  const slaA = sla(ai), slaM = sla(manual), dA = dirty(ai), dM = dirty(manual);
  const rows: { k: string; a: string; m: string; win: number }[] = [
    { k: "Revenue", a: formatIdrShort(ai.revenueIdr), m: formatIdrShort(manual.revenueIdr), win: cmp(ai.revenueIdr, manual.revenueIdr, true) },
    { k: "Lost (walk-aways)", a: formatIdrShort(ai.lostRevenueIdr), m: formatIdrShort(manual.lostRevenueIdr), win: cmp(ai.lostRevenueIdr, manual.lostRevenueIdr, false) },
    { k: "Walk-away parties", a: String(ai.walkaways), m: String(manual.walkaways), win: cmp(ai.walkaways, manual.walkaways, false) },
    { k: "Table turns", a: String(ai.turns), m: String(manual.turns), win: cmp(ai.turns, manual.turns, true) },
    { k: "SLA compliance", a: slaA === null ? "–" : `${slaA}%`, m: slaM === null ? "–" : `${slaM}%`, win: cmp(slaA, slaM, true) },
    { k: "Avg dirty idle", a: dA === null ? "–" : formatClock(dA), m: dM === null ? "–" : formatClock(dM), win: cmp(dA, dM, false) },
    { k: "Door queue now", a: String(ai.queueDepth), m: String(manual.queueDepth), win: cmp(ai.queueDepth, manual.queueDepth, false) },
  ];
  const delta = ai.revenueIdr - manual.revenueIdr + (manual.lostRevenueIdr - ai.lostRevenueIdr);

  return (
    <div className="panel-subtle p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="panel-title">Live A/B · identical guest arrivals</span>
        <span className="chip border border-emerald-300 bg-emerald-50 text-emerald-800">
          <TrendingUp className="h-3 w-3" />
          AI advantage {formatIdrShort(Math.max(0, delta))}
        </span>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-zinc-500">
            <th className="py-1.5 text-left font-mono font-normal">Sim time {formatClock(ai.simMs)}</th>
            <th className="py-1.5 text-right font-semibold text-emerald-700">With MejaVision AI</th>
            <th className="py-1.5 text-right font-medium text-zinc-500">Without AI (Manual)</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular-nums">
          {rows.map((r) => (
            <tr key={r.k} className="border-t border-black/[0.06]">
              <td className="py-1.5 font-sans text-zinc-700">{r.k}</td>
              <td className={`py-1.5 text-right ${r.win > 0 ? "font-bold text-emerald-700" : "text-zinc-800"}`}>{r.a}</td>
              <td className={`py-1.5 text-right ${r.win > 0 ? "text-red-700" : r.win < 0 ? "font-bold text-zinc-900" : "text-zinc-800"}`}>{r.m}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Where the table menu floats (from the sm breakpoint up): beside the table,
 * on whichever side has room, never past the board's edges. On phones the
 * menu sits under the floor plan instead, where nothing can cut it off.
 */
function menuPlacement(roi: { x: number; y: number; w: number; h: number }): React.CSSProperties {
  // CSS variables, read only by the sm: classes, so the phone layout keeps no offsets.
  const pct = (v: number) => `${v.toFixed(1)}%`;
  const right = roi.x + roi.w / 2 > 0.5;
  const vars: Record<string, string> = right
    ? { "--mr": pct(Math.max(2, (1 - roi.x) * 100)) }
    : { "--ml": pct(Math.min(70, (roi.x + roi.w) * 100)) };
  if (roi.y > 0.5) vars["--mb"] = pct(Math.max(2, (1 - roi.y - roi.h) * 100));
  else vars["--mt"] = pct(Math.max(2, roi.y * 100));
  return vars as React.CSSProperties;
}

export default function SimulationBoard() {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const sim = useFloorStore((s) => s.sim);
  const settings = useFloorStore((s) => s.settings);
  const speed = settings.demoSpeed;
  const sla = settings.slaSeconds;
  const [menu, setMenu] = useState<string | null>(null);

  const VB_W = 1000,
    VB_H = 560;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={sim.running ? "btn-ghost" : "btn-primary"}
          onClick={() => floorEngine.setSimRunning(!sim.running)}
        >
          {sim.running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {sim.running ? "Pause rush hour" : "Run Auto Rush-Hour Simulation"}
        </button>

        <div className="flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-0.5">
          {([1, 3, 10] as const).map((v) => {
            const active = speed === v;
            return (
              <button
                key={v}
                onClick={() => updateSettings({ demoSpeed: v })}
                className={`relative rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                  active ? "text-white" : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sim-speed-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-[#18181B]"
                  />
                )}
                <span className="relative z-10">{v}x</span>
              </button>
            );
          })}
        </div>

        <button className="btn-ghost" onClick={() => floorEngine.resetSim()}>
          <RotateCcw className="h-4 w-4" />
          Reset
        </button>

        <div className="ml-auto flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-0.5 text-xs font-semibold">
          <button
            onClick={() => floorEngine.setSimAiMode(true)}
            className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
              sim.aiMode ? "text-white" : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            {sim.aiMode && (
              <motion.span
                layoutId="sim-world-pill"
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-lg bg-[#18181B]"
              />
            )}
            <Sparkles className="relative z-10 h-3.5 w-3.5 text-[#10B981]" />
            <span className="relative z-10">With MejaVision AI</span>
          </button>
          <button
            onClick={() => floorEngine.setSimAiMode(false)}
            className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
              !sim.aiMode ? "text-white" : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            {!sim.aiMode && (
              <motion.span
                layoutId="sim-world-pill"
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-lg bg-[#DC2626]"
              />
            )}
            <Hand className="relative z-10 h-3.5 w-3.5" />
            <span className="relative z-10">Without AI (Manual)</span>
          </button>
        </div>
      </div>

      {/* Architectural Alabaster 2D Floor Plan */}
      <div className="relative overflow-hidden rounded-xl border border-black/[0.09] bg-[#EFECE6]">
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="block h-auto w-full select-none" role="img" aria-label="Restaurant floor plan">
          <defs>
            <pattern id="tiles-light" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0H0V40" fill="none" stroke="rgba(24,24,27,0.06)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={VB_W} height={VB_H} fill="url(#tiles-light)" />
          <line x1={VB_W / 2} y1={10} x2={VB_W / 2} y2={VB_H - 10} stroke="rgba(24,24,27,0.16)" strokeDasharray="6 6" />
          <text x={20} y={26} fill="#71717A" fontSize="13" fontWeight={700} letterSpacing="0.1em">ZONE A</text>
          <text x={VB_W / 2 + 20} y={26} fill="#71717A" fontSize="13" fontWeight={700} letterSpacing="0.1em">ZONE B</text>
          <rect x={VB_W - 175} y={0} width={175} height={26} fill="#18181B" />
          <text x={VB_W - 158} y={17} fill="#FFFFFF" fontSize="11" fontWeight={600} letterSpacing="0.08em">KITCHEN PASS</text>
          <rect x={0} y={VB_H - 28} width={168} height={28} fill="#EA580C" />
          <text x={12} y={VB_H - 10} fill="#FFFFFF" fontSize="11" fontWeight={700}>ENTRANCE · queue {sim.queueDepth}</text>
          {Array.from({ length: Math.min(sim.queueDepth, 12) }).map((_, i) => (
            <circle key={i} cx={184 + i * 16} cy={VB_H - 14} r={6} fill="#18181B" opacity={0.85} />
          ))}

          {tables.map((t) => {
            const disp = getDisplayStatus(t, clock, settings, sim.queueDepth);
            const m = getStatusMeta(disp);
            const x = t.roi.x * VB_W,
              y = t.roi.y * VB_H,
              w = t.roi.w * VB_W,
              h = t.roi.h * VB_H;
            const ms = activeTimerMs(t, clock);
            const guests = t.status === "WAITING" || t.status === "URGENT" || t.status === "DINING" ? t.guests : 0;
            return (
              <g key={t.id} className="cursor-pointer" onClick={() => setMenu(menu === t.id ? null : t.id)}>
                {Array.from({ length: t.seats }).map((_, i) => {
                  const top = i % 2 === 0;
                  const k = Math.floor(i / 2);
                  const per = Math.ceil(t.seats / 2);
                  const cx = x + w * ((k + 1) / (per + 1));
                  const cy = top ? y - 16 : y + h + 16;
                  return (
                    <g key={i}>
                      <rect x={cx - 11} y={cy - 9} width={22} height={18} rx={5} fill="#D4D4D8" />
                      {i < guests && <circle cx={cx} cy={cy} r={8} fill={m.hex} opacity={0.95} />}
                    </g>
                  );
                })}
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={12}
                  fill="#FFFFFF"
                  stroke={m.hex}
                  strokeWidth={disp === "URGENT" || disp === "LOW_YIELD" ? 4 : 2.5}
                >
                  {disp === "URGENT" && (
                    <animate attributeName="stroke-opacity" values="1;0.25;1" dur="0.9s" repeatCount="indefinite" />
                  )}
                </rect>
                {(t.status === "DINING" || t.status === "DIRTY") && (
                  <circle
                    cx={x + w / 2}
                    cy={y + h / 2}
                    r={Math.min(w, h) * 0.2}
                    fill={t.status === "DIRTY" ? "#D97706" : "#E5E7EB"}
                    opacity={0.45}
                  />
                )}
                <text x={x + 12} y={y + 22} fill="#18181B" fontSize="14" fontWeight={700}>{t.name}</text>
                <text x={x + 12} y={y + h - 10} fill={m.hex} fontSize="15" fontWeight={700} fontFamily="ui-monospace, monospace">
                  {formatClock(ms)}
                </text>
                <text x={x + w - 12} y={y + 22} fill={m.hex} fontSize="10" fontWeight={700} textAnchor="end">
                  {disp === "LOW_YIELD" ? "LOW-YIELD" : m.label.toUpperCase()}
                </text>
                {t.kitchenPriority !== "normal" && <text x={x + w - 10} y={y + h - 10} fontSize="13" textAnchor="end">🔥</text>}
                {t.voucher && <text x={x + w - 28} y={y + h - 10} fontSize="13" textAnchor="end">🎟️</text>}
              </g>
            );
          })}
        </svg>

        <AnimatePresence>
          {menu && (() => {
            const t = tables.find((x) => x.id === menu);
            if (!t) return null;
            const disp = getDisplayStatus(t, clock, settings, sim.queueDepth);
            const meta = getStatusMeta(disp);
            return (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, scale: 0.94, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={{ duration: 0.14 }}
                className="relative z-10 m-2 rounded-xl border border-black/15 bg-white/95 p-1.5 shadow-xl backdrop-blur-md sm:absolute sm:m-0 sm:w-52 sm:[bottom:var(--mb)] sm:[left:var(--ml)] sm:[right:var(--mr)] sm:[top:var(--mt)]"
                style={menuPlacement(t.roi)}
              >
                <div className="flex items-center justify-between border-b border-black/[0.06] px-2.5 py-1.5 text-xs font-semibold text-zinc-900">
                  <span>
                    {t.name} · <span style={{ color: meta.hex }}>{meta.label}</span>
                  </span>
                  <button onClick={() => setMenu(null)} aria-label="Close menu" className="rounded px-1 text-zinc-400 hover:text-zinc-900">
                    ✕
                  </button>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-0.5 sm:block sm:space-y-0.5">
                  {ACTIONS.map((a) => (
                    <button
                      key={a.ev}
                      disabled={!a.from.includes(t.status)}
                      onClick={() => {
                        floorEngine.tableEvent(t.id, a.ev, "manager");
                        setMenu(null);
                      }}
                      className="block w-full rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-zinc-800 transition-colors hover:bg-black/[0.06] disabled:text-zinc-300 disabled:hover:bg-transparent"
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </motion.div>
            );
          })()}
        </AnimatePresence>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-500">
        Click any table for manual events. Rush hour runs two worlds from the same seed: the displayed one and a shadow world with {sim.aiMode ? "manual" : "AI-assisted"} staff reactions (walk-aways start at 2× the {sla}s SLA).
      </p>

      <Compare ai={sim.ai} manual={sim.manual} />
    </div>
  );
}
