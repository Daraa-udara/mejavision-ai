"use client";

import { useState } from "react";
import { Pause, Play, RotateCcw, Sparkles, Hand, TrendingUp } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { updateSettings, useStore } from "@/lib/store";
import { STATUS_META } from "@/lib/status";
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
  const sla = (s: SimStats) => (s.slaTotal ? Math.round((s.slaMet / s.slaTotal) * 100) : 0);
  const dirty = (s: SimStats) => (s.dirtyCount ? s.dirtyIdleMs / s.dirtyCount : 0);
  const rows: { k: string; a: string; m: string; good: boolean }[] = [
    { k: "Revenue", a: formatIdrShort(ai.revenueIdr), m: formatIdrShort(manual.revenueIdr), good: ai.revenueIdr >= manual.revenueIdr },
    { k: "Lost (walk-aways)", a: formatIdrShort(ai.lostRevenueIdr), m: formatIdrShort(manual.lostRevenueIdr), good: ai.lostRevenueIdr <= manual.lostRevenueIdr },
    { k: "Walk-away parties", a: String(ai.walkaways), m: String(manual.walkaways), good: ai.walkaways <= manual.walkaways },
    { k: "Table turns", a: String(ai.turns), m: String(manual.turns), good: ai.turns >= manual.turns },
    { k: "SLA compliance", a: `${sla(ai)}%`, m: `${sla(manual)}%`, good: sla(ai) >= sla(manual) },
    { k: "Avg dirty idle", a: formatClock(dirty(ai)), m: formatClock(dirty(manual)), good: dirty(ai) <= dirty(manual) },
    { k: "Door queue now", a: String(ai.queueDepth), m: String(manual.queueDepth), good: ai.queueDepth <= manual.queueDepth },
  ];
  const delta = ai.revenueIdr - manual.revenueIdr + (manual.lostRevenueIdr - ai.lostRevenueIdr);
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="panel-title">Live A/B · identical guest arrivals</span>
        <span className="chip bg-emerald-500/15 text-emerald-300"><TrendingUp className="h-3 w-3" />AI advantage {formatIdrShort(Math.max(0, delta))}</span>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-zinc-500">
            <th className="py-1 text-left font-normal">Sim time {formatClock(ai.simMs)}</th>
            <th className="py-1 text-right font-medium text-emerald-300">With MejaVision AI</th>
            <th className="py-1 text-right font-medium text-zinc-400">Without AI (Manual)</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular-nums">
          {rows.map((r) => (
            <tr key={r.k} className="border-t border-zinc-800/70">
              <td className="py-1 font-sans text-zinc-400">{r.k}</td>
              <td className={`py-1 text-right ${r.good ? "text-emerald-300" : "text-zinc-200"}`}>{r.a}</td>
              <td className={`py-1 text-right ${r.good ? "text-rose-300/90" : "text-zinc-200"}`}>{r.m}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SimulationBoard() {
  const tables = useStore((s) => s.tables);
  const clock = useStore((s) => s.clock);
  const sim = useStore((s) => s.sim);
  const speed = useStore((s) => s.settings.demoSpeed);
  const sla = useStore((s) => s.settings.slaSeconds);
  const [menu, setMenu] = useState<string | null>(null);

  const VB_W = 1000, VB_H = 560;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={sim.running ? "btn-ghost" : "btn-primary"} onClick={() => floorEngine.setSimRunning(!sim.running)}>
          {sim.running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {sim.running ? "Pause rush hour" : "Run Auto Rush-Hour Simulation"}
        </button>
        <div className="flex overflow-hidden rounded-lg border border-zinc-700">
          {([1, 3, 10] as const).map((v) => (
            <button key={v} onClick={() => updateSettings({ demoSpeed: v })} className={`px-3 py-1.5 text-sm ${speed === v ? "bg-zinc-200 text-zinc-900" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"}`}>
              {v}x
            </button>
          ))}
        </div>
        <button className="btn-ghost" onClick={() => floorEngine.resetSim()}><RotateCcw className="h-4 w-4" />Reset</button>
        <div className="ml-auto flex overflow-hidden rounded-lg border border-zinc-700 text-sm">
          <button onClick={() => floorEngine.setSimAiMode(true)} className={`flex items-center gap-1.5 px-3 py-1.5 ${sim.aiMode ? "bg-emerald-500 text-zinc-950" : "bg-zinc-900 text-zinc-300"}`}>
            <Sparkles className="h-4 w-4" />With MejaVision AI
          </button>
          <button onClick={() => floorEngine.setSimAiMode(false)} className={`flex items-center gap-1.5 px-3 py-1.5 ${!sim.aiMode ? "bg-rose-500 text-white" : "bg-zinc-900 text-zinc-300"}`}>
            <Hand className="h-4 w-4" />Without AI (Manual)
          </button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="block h-auto w-full select-none" role="img" aria-label="Restaurant floor plan">
          <defs>
            <pattern id="tiles" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0H0V40" fill="none" stroke="#27272a" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={VB_W} height={VB_H} fill="url(#tiles)" />
          <line x1={VB_W / 2} y1={10} x2={VB_W / 2} y2={VB_H - 10} stroke="#3f3f46" strokeDasharray="6 6" />
          <text x={20} y={26} fill="#71717a" fontSize="13" fontWeight={600}>ZONE A</text>
          <text x={VB_W / 2 + 20} y={26} fill="#71717a" fontSize="13" fontWeight={600}>ZONE B</text>
          <rect x={VB_W - 170} y={0} width={170} height={22} fill="#18181b" />
          <text x={VB_W - 160} y={15} fill="#a1a1aa" fontSize="11">KITCHEN PASS</text>
          <rect x={0} y={VB_H - 24} width={150} height={24} fill="#052e16" />
          <text x={10} y={VB_H - 8} fill="#86efac" fontSize="11">ENTRANCE · queue {sim.queueDepth}</text>
          {Array.from({ length: Math.min(sim.queueDepth, 12) }).map((_, i) => (
            <circle key={i} cx={165 + i * 16} cy={VB_H - 12} r={6} fill="#fbbf24" opacity={0.85} />
          ))}

          {tables.map((t) => {
            const m = STATUS_META[t.status];
            const x = t.roi.x * VB_W, y = t.roi.y * VB_H, w = t.roi.w * VB_W, h = t.roi.h * VB_H;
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
                      <rect x={cx - 11} y={cy - 9} width={22} height={18} rx={4} fill="#3f3f46" />
                      {i < guests && <circle cx={cx} cy={cy} r={8} fill={m.hex} opacity={0.9} />}
                    </g>
                  );
                })}
                <rect x={x} y={y} width={w} height={h} rx={10} fill={m.hex + "26"} stroke={m.hex} strokeWidth={t.status === "URGENT" ? 4 : 2}>
                  {t.status === "URGENT" && <animate attributeName="stroke-opacity" values="1;0.3;1" dur="1s" repeatCount="indefinite" />}
                </rect>
                {(t.status === "DINING" || t.status === "DIRTY") && (
                  <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) * 0.22} fill={t.status === "DIRTY" ? "#52525b" : "#fafafa"} opacity={0.85} />
                )}
                <text x={x + 10} y={y + 20} fill="#fafafa" fontSize="14" fontWeight={700}>{t.name}</text>
                <text x={x + 10} y={y + h - 10} fill={m.hex} fontSize="16" fontWeight={700} fontFamily="ui-monospace, monospace">
                  {formatClock(ms)}
                </text>
                <text x={x + w - 10} y={y + 20} fill={m.hex} fontSize="10" fontWeight={700} textAnchor="end">{m.label.toUpperCase()}</text>
                {t.kitchenPriority !== "normal" && <text x={x + w - 10} y={y + h - 10} fontSize="13" textAnchor="end">🔥</text>}
                {t.voucher && <text x={x + w - 28} y={y + h - 10} fontSize="13" textAnchor="end">🎟️</text>}
              </g>
            );
          })}
        </svg>
        {menu && (() => {
          const t = tables.find((x) => x.id === menu);
          if (!t) return null;
          return (
            <div
              className="absolute z-10 w-48 rounded-lg border border-zinc-700 bg-zinc-900/95 p-1.5 shadow-xl"
              style={{ left: `${Math.min(80, (t.roi.x + t.roi.w) * 100)}%`, top: `${t.roi.y * 100}%` }}
            >
              <div className="px-2 py-1 text-xs text-zinc-400">{t.name} · {STATUS_META[t.status].label}</div>
              {ACTIONS.map((a) => (
                <button
                  key={a.ev}
                  disabled={!a.from.includes(t.status)}
                  onClick={() => { floorEngine.tableEvent(t.id, a.ev, "manager"); setMenu(null); }}
                  className="block w-full rounded px-2 py-1.5 text-left text-sm text-zinc-200 hover:bg-zinc-800 disabled:text-zinc-600 disabled:hover:bg-transparent"
                >
                  {a.label}
                </button>
              ))}
            </div>
          );
        })()}
      </div>
      <p className="text-[11px] text-zinc-500">
        Click a table for manual events. Rush hour runs two worlds from the same seed: the displayed one, and a shadow world with {sim.aiMode ? "manual" : "AI-assisted"} staff
        reactions. Manual staff notice seated tables 5-15 s late and dirty tables 12-28 s late; walk-aways start at 2× the {sla}s SLA.
      </p>
      <Compare ai={sim.ai} manual={sim.manual} />
    </div>
  );
}
