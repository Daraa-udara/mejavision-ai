"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChefHat, Hand, Pause, Play, RotateCcw, SlidersHorizontal, Sparkles, TrendingUp, Users } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { updateSettings } from "@/lib/store";
import { useFloorStore, sendCommand } from "@/store/useFloorStore";
import { getDisplayStatus, getStatusMeta } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock, formatIdrShort } from "@/lib/economics";
import type { ManualEvent, RushAssumptions, RushPreset, SimStage, SimStats, TableState } from "@/lib/types";
import { RUSH_MS, RUSH_PRESETS, RUSH_PRESET_LABEL, RUSH_START_MINUTES, rushPhaseLabel } from "@/lib/simulation";
import { LIMITS, MINUTE, SIM_SPEEDS, formatMinutes, isResetOverdue, speedHint, tableWalkawayMs } from "@/lib/timing";

/** "12:14" from minutes after midnight. */
const timeOfDay = (mins: number) => `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(Math.floor(mins % 60)).padStart(2, "0")}`;
import RushChart from "./RushChart";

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

/** Plain words for a table's service stage, shown on the floor plan. */
const STAGE_TEXT: Record<SimStage, string> = {
  empty: "",
  needs_waiter: "needs a waiter",
  ordering: "taking order",
  in_kitchen: "in the kitchen",
  food_ready: "food at the pass",
  serving: "serving",
  eating: "",
  needs_clearing: "needs clearing",
  clearing: "clearing",
};

const SLIDERS: { key: Exclude<keyof RushAssumptions, "preset">; label: string; min: number; max: number; step: number; unit: string; hint: string }[] = [
  { key: "waiters", label: "Waiters on the floor", min: 1, max: 6, step: 1, unit: "", hint: "Take orders, run food, clear tables. One job at a time." },
  { key: "cooks", label: "Orders cooked at once", min: 1, max: 5, step: 1, unit: "", hint: "More orders than this wait in line in the kitchen." },
  { key: "cookMinutes", label: "Kitchen time to first item", min: 2, max: 15, step: 0.5, unit: " min", hint: "Order placed until the first drink or plate is ready. Bigger parties take a little longer." },
  { key: "manualNoticeMinutes", label: "Notice time without AI", min: 0.5, max: 10, step: 0.5, unit: " min", hint: "Average time before a busy waiter spots that a table needs something." },
  { key: "aiNoticeSeconds", label: "Alert time with AI", min: 10, max: 180, step: 10, unit: " s", hint: "From the camera seeing it to the alert on the waiter's phone." },
  { key: "doorPatienceMinutes", label: "Patience at the door", min: 5, max: 40, step: 1, unit: " min", hint: "How long a party waits for a table before going elsewhere." },
];

/**
 * The scenario both worlds run: a preset (which also sets the arrival curve)
 * and the assumptions behind the A/B, all adjustable live.
 */
function ScenarioPanel() {
  const rush = useFloorStore((s) => s.settings.rush);
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<RushAssumptions>) => updateSettings({ rush: { ...rush, ...patch } });
  const preset = RUSH_PRESETS[rush.preset];
  const edited = SLIDERS.some((f) => rush[f.key] !== preset[f.key]);

  return (
    <div className="panel-subtle p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Scenario</span>
        <div className="flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-white p-0.5">
          {(Object.keys(RUSH_PRESETS) as RushPreset[]).map((k) => (
            <button
              key={k}
              onClick={() => updateSettings({ rush: { ...RUSH_PRESETS[k] } })}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                rush.preset === k ? "bg-[#18181B] text-white" : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              {RUSH_PRESET_LABEL[k]}
              {rush.preset === k && edited ? " · edited" : ""}
            </button>
          ))}
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={`ml-auto inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors ${
            open ? "border-[#18181B] bg-[#18181B] text-white" : "border-black/10 bg-white text-zinc-700 hover:text-zinc-950"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Assumptions
        </button>
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-zinc-600">
        Both worlds get the same guests, staff and kitchen. The only differences: with AI, a waiter is alerted in{" "}
        <b className="text-zinc-900">{rush.aiNoticeSeconds} s</b> and does the most urgent job first; without AI, waiters notice in about{" "}
        <b className="text-zinc-900">{rush.manualNoticeMinutes} min</b> and work first come, first served.
      </p>
      {open && (
        <div className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {SLIDERS.map((f) => (
            <label key={f.key} className="block">
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-semibold text-zinc-800">{f.label}</span>
                <span className="font-mono font-semibold text-zinc-900">
                  {rush[f.key]}
                  {f.unit}
                </span>
              </div>
              <input
                type="range"
                min={f.min}
                max={f.max}
                step={f.step}
                value={rush[f.key]}
                onChange={(e) => set({ [f.key]: Number(e.target.value) })}
                className="mt-1 w-full accent-[#18181B]"
                aria-describedby={`hint-${f.key}`}
              />
              <div id={`hint-${f.key}`} className="text-[10.5px] leading-snug text-zinc-500">
                {f.hint}
              </div>
            </label>
          ))}
          <div className="sm:col-span-2">
            <button
              onClick={() => updateSettings({ rush: { ...preset } })}
              disabled={!edited}
              className="text-[11px] font-semibold text-zinc-600 underline-offset-2 hover:text-zinc-950 hover:underline disabled:text-zinc-300 disabled:no-underline"
            >
              Back to the {RUSH_PRESET_LABEL[rush.preset]} defaults
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Where the rush is, and where the bottleneck is, in the world on screen. */
function RushStatus({ stats, preset }: { stats: SimStats; preset: RushPreset }) {
  const pct = Math.round(stats.rushProgress * 100);
  const phase = rushPhaseLabel(preset, stats.rushProgress);
  const staffFull = stats.staffTotal > 0 && stats.staffBusy >= stats.staffTotal;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
      <div className="flex min-w-[220px] flex-1 items-center gap-2">
        <span className="font-semibold text-zinc-900">{phase}</span>
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/[0.07]"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Rush progress"
        >
          <div className="h-full rounded-full bg-[#18181B] transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono text-zinc-500">
          {timeOfDay(RUSH_START_MINUTES[preset] + Math.min(stats.simMs, RUSH_MS) / MINUTE)} · {formatClock(Math.min(stats.simMs, RUSH_MS))} of {formatClock(RUSH_MS)}
        </span>
      </div>
      <span className="inline-flex items-center gap-1.5 text-zinc-700">
        <ChefHat className="h-3.5 w-3.5 text-zinc-500" />
        Kitchen: <b className="font-mono text-zinc-900">{stats.kitchenOrders}</b> order{stats.kitchenOrders === 1 ? "" : "s"}
      </span>
      <span className={`inline-flex items-center gap-1.5 ${staffFull ? "text-red-700" : "text-zinc-700"}`}>
        <Users className="h-3.5 w-3.5" />
        Waiters busy: <b className="font-mono">{stats.staffBusy}/{stats.staffTotal}</b>
        {staffFull && <span className="font-semibold">· all busy</span>}
      </span>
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
  const shown = sim.aiMode ? sim.ai : sim.manual;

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
          {SIM_SPEEDS.map((v) => {
            const active = speed === v;
            return (
              <button
                key={v}
                onClick={() => updateSettings({ demoSpeed: v })}
                title={speedHint(v)}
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

      <ScenarioPanel />
      <RushStatus stats={shown} preset={settings.rush.preset} />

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
            const overdue = isResetOverdue(t, clock);
            const stage = sim.stages?.[t.id];
            const stageText = overdue && stage !== "clearing" ? "reset overdue" : stage ? STAGE_TEXT[stage] : "";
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
                    cx={x + w - 26}
                    cy={y + h / 2 + 4}
                    r={Math.min(w, h) * 0.15}
                    fill={t.status === "DIRTY" ? "#D97706" : "#E5E7EB"}
                    opacity={0.45}
                  />
                )}
                <text x={x + 12} y={y + 22} fill="#18181B" fontSize="14" fontWeight={700}>{t.name}</text>
                {stageText && (
                  <text x={x + 12} y={y + 41} fill={overdue ? "#B91C1C" : "#52525B"} fontSize="11.5" fontWeight={overdue ? 700 : 500}>
                    {stageText}
                  </text>
                )}
                <text x={x + 12} y={y + h - 10} fill={overdue ? "#B91C1C" : m.hex} fontSize="15" fontWeight={700} fontFamily="ui-monospace, monospace">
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
                        sendCommand({ kind: "table", tableId: t.id, event: a.ev, actor: "manager" });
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
        Timers show restaurant time. Running, the clock goes <b className="text-zinc-700">{speed}×</b> ({speedHint(speed)}); paused, it runs in real
        time. A table turns red (Urgent) when nothing has been served <b className="text-zinc-700">{formatMinutes(sla * 1000)}</b> after seating,
        and the guests give up after <b className="text-zinc-700">{formatMinutes(tableWalkawayMs(sla * 1000))}</b>. A dirty table should be reset
        within <b className="text-zinc-700">{LIMITS.resetTargetMinutes} min</b>. Click any table for manual events; the{" "}
        {sim.aiMode ? "manual" : "AI-assisted"} world runs alongside, unseen, for the comparison below.
      </p>

      <RushChart />

      <Compare ai={sim.ai} manual={sim.manual} />
    </div>
  );
}
