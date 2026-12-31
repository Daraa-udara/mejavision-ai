"use client";

import { useCallback, useMemo, useState } from "react";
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
import FloorScene, { toSceneRoi } from "./FloorScene";

import { TABLE_ACTION_META } from "@/lib/dashboard/uxHelpers";

const ACTIONS: { ev: ManualEvent; label: string; from: TableState["status"][] }[] = [
  { ev: "seat", label: TABLE_ACTION_META.seat.label, from: ["AVAILABLE"] },
  { ev: "serve", label: TABLE_ACTION_META.serve.label, from: ["WAITING", "URGENT"] },
  { ev: "leave", label: TABLE_ACTION_META.leave.label, from: ["DINING"] },
  { ev: "clean", label: TABLE_ACTION_META.clean.label, from: ["DIRTY"] },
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
        <span className="panel-title !text-[13px] !text-zinc-600">Side by side · the same guests arrive in both</span>
        <span className="chip border border-emerald-300 bg-emerald-50 text-emerald-800">
          <TrendingUp className="h-3 w-3" />
          AI advantage {formatIdrShort(Math.max(0, delta))}
        </span>
      </div>
      <table className="w-full text-[11px]">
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
    <div className="panel-subtle p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Scenario</span>
        <div className="flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-white p-0.5">
          {(Object.keys(RUSH_PRESETS) as RushPreset[]).map((k) => (
            <button
              key={k}
              onClick={() => updateSettings({ rush: { ...RUSH_PRESETS[k] } })}
              className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold transition-colors ${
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
          className={`ml-auto inline-flex items-center gap-1.5 rounded-xl border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
            open ? "border-[#18181B] bg-[#18181B] text-white" : "border-black/10 bg-white text-zinc-700 hover:text-zinc-950"
          }`}
        >
          <SlidersHorizontal className="h-3 w-3" />
          Assumptions
        </button>
      </div>
      <p className="mt-1.5 text-[10.5px] leading-snug text-zinc-600">
        Same guests, staff &amp; kitchen in both worlds: AI alerts in{" "}
        <b className="text-zinc-900">{rush.aiNoticeSeconds} s</b> (urgent first) vs. manual noticing in{" "}
        <b className="text-zinc-900">{rush.manualNoticeMinutes} min</b> (first come, first served).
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
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px]">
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

export default function SimulationBoard({
  selectedTableId,
  onSelectTable,
  onRequestReset,
  startButtonRef,
}: {
  selectedTableId?: string | null;
  onSelectTable?: (id: string | null) => void;
  onRequestReset?: () => void;
  startButtonRef?: React.RefObject<HTMLButtonElement | null>;
} = {}) {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const sim = useFloorStore((s) => s.sim);
  const settings = useFloorStore((s) => s.settings);
  const speed = settings.demoSpeed;
  const sla = settings.slaSeconds;
  const [internalMenu, setInternalMenu] = useState<string | null>(null);
  const controlled = onSelectTable !== undefined;
  const activeSelection = controlled ? (selectedTableId ?? null) : internalMenu;
  const shown = sim.aiMode ? sim.ai : sim.manual;

  const handleTableToggle = useCallback(
    (id: string) => {
      if (controlled) {
        onSelectTable(selectedTableId === id ? null : id);
      } else {
        setInternalMenu((cur) => (cur === id ? null : id));
      }
    },
    [controlled, onSelectTable, selectedTableId],
  );

  const sceneTables = useMemo(
    () =>
      tables.map((t) => {
        const disp = getDisplayStatus(t, clock, settings, sim.queueDepth);
        const m = getStatusMeta(disp);
        const overdue = isResetOverdue(t, clock);
        const stage = sim.stages?.[t.id];
        return {
          t,
          disp,
          hex: m.hex,
          label: disp === "LOW_YIELD" ? "LOW-YIELD" : m.label.toUpperCase(),
          timer: formatClock(activeTimerMs(t, clock)),
          stage,
          stageText: overdue && stage !== "clearing" ? "reset overdue" : stage ? STAGE_TEXT[stage] : "",
          overdue,
        };
      }),
    [tables, clock, settings, sim.queueDepth, sim.stages],
  );


  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={startButtonRef}
          type="button"
          className={`${sim.running ? "btn-ghost" : "btn-primary"} min-h-[36px] !px-3 !py-1.5 text-xs`}
          onClick={() => floorEngine.setSimRunning(!sim.running)}
        >
          {sim.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {sim.running ? "Pause shift" : "Start shift"}
        </button>

        <div className="flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-0.5" role="group" aria-label="Simulation speed">
          {SIM_SPEEDS.map((v) => {
            const active = speed === v;
            return (
              <button
                key={v}
                type="button"
                onClick={() => updateSettings({ demoSpeed: v })}
                title={speedHint(v)}
                aria-pressed={active}
                className={`relative rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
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

        <button
          type="button"
          className="btn-ghost min-h-[36px] !px-2.5 !py-1.5 text-xs"
          onClick={() => (onRequestReset ? onRequestReset() : floorEngine.resetSim())}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="hidden text-[11px] font-medium text-zinc-500 xl:inline">Compare view:</span>
          <div
            className="flex items-center gap-0.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-0.5 text-[11px] font-semibold"
            role="radiogroup"
            aria-label="Comparison view"
          >
            <button
              type="button"
              role="radio"
              aria-checked={sim.aiMode}
              onClick={() => floorEngine.setSimAiMode(true)}
              title="View the AI-assisted dining floor. The manual world keeps running in parallel."
              className={`relative flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors ${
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
              <Sparkles className="relative z-10 h-3 w-3 text-[#10B981]" />
              <span className="relative z-10">With AI</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!sim.aiMode}
              onClick={() => floorEngine.setSimAiMode(false)}
              title="View the manual (no-AI) dining floor on identical arrivals. Nothing restarts."
              className={`relative flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors ${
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
              <Hand className="relative z-10 h-3 w-3" />
              <span className="relative z-10">Manual</span>
            </button>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-zinc-600">
        <strong className="font-semibold text-zinc-800">Comparison view:</strong>{" "}
        Showing the <strong>{sim.aiMode ? "With AI" : "Manual (no AI)"}</strong> dining room. Both worlds run in parallel on the same guest arrivals — switching views does not reset your shift.
      </p>

      <ScenarioPanel />
      <RushStatus stats={shown} preset={settings.rush.preset} />
      {!sim.running && shown.simMs === 0 && (
        <p className="rounded-lg border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
          This is an example floor, not live data. Press <b>Start shift</b> to play a 2-hour rush with MejaVision and without it, then compare the results below.
        </p>
      )}

      {/* Illustrated top-down floor plan: everything on it follows the simulation */}
      <p className="-mb-1 text-[11px] text-zinc-500 sm:hidden">Swipe sideways inside the floor plan to pan. Tap any table to inspect actions.</p>
      <div className="relative overflow-hidden rounded-xl border border-black/[0.09] bg-[#D9D4CC]">
        <div className="overflow-x-auto">
          <FloorScene
            tables={sceneTables}
            scene={sim.scene}
            queueDepth={sim.queueDepth}
            aiMode={sim.aiMode}
            selected={activeSelection}
            onTable={handleTableToggle}
          />
        </div>

        <AnimatePresence>
          {!controlled && internalMenu && (() => {
            const t = tables.find((x) => x.id === internalMenu);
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
                className="relative z-10 m-2 rounded-xl border border-black/15 bg-white p-1.5 shadow-xl sm:absolute sm:m-0 sm:w-52 sm:[bottom:var(--mb)] sm:[left:var(--ml)] sm:[right:var(--mr)] sm:[top:var(--mt)]"
                style={menuPlacement(toSceneRoi(t.roi))}
              >
                <div className="flex items-center justify-between border-b border-black/[0.06] px-2.5 py-1.5 text-xs font-semibold text-zinc-900">
                  <span>
                    {t.name} · <span style={{ color: meta.hex }}>{meta.label}</span>
                  </span>
                  <button type="button" onClick={() => setInternalMenu(null)} aria-label="Close menu" className="rounded px-1 text-zinc-400 hover:text-zinc-900">
                    ✕
                  </button>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-0.5 sm:block sm:space-y-0.5">
                  {ACTIONS.map((a) => (
                    <button
                      key={a.ev}
                      type="button"
                      disabled={!a.from.includes(t.status)}
                      onClick={() => {
                        sendCommand({ kind: "table", tableId: t.id, event: a.ev, actor: "manager" });
                        setInternalMenu(null);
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

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-black/[0.07] bg-[#F6F3EE] px-2.5 py-1.5 text-[10.5px] text-zinc-600">
        <span className="font-semibold text-zinc-800">On the floor:</span>
        <span><b className="text-zinc-800">Rug colour</b> = status</span>
        <span><span className="mr-1 inline-block h-2.5 w-2 rounded-[2px] bg-[#7F1D1D] align-middle" />menus = waiting</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-[#93C5FD] bg-[#DBEAFE] align-middle" />water = cooking</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-zinc-200 bg-[#E07A2E] align-middle" />plates = eating</span>
        <span>dirty dishes = clear</span>
        {sim.aiMode ? (
          <span className="text-teal-700"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#0D9488] align-middle" />teal bell = AI alert</span>
        ) : (
          <span className="text-zinc-500">No cameras: notice by eye</span>
        )}
      </div>
      <p className="text-[10.5px] leading-snug text-zinc-500">
        Clock runs at <b className="text-zinc-700">{speed}×</b> ({speedHint(speed)}); urgent after{" "}
        <b className="text-zinc-700">{formatMinutes(sla * 1000)}</b>, walk-away after{" "}
        <b className="text-zinc-700">{formatMinutes(tableWalkawayMs(sla * 1000))}</b>, reset target{" "}
        <b className="text-zinc-700">{LIMITS.resetTargetMinutes} min</b>. Click any table for manual events — the{" "}
        {sim.aiMode ? "manual" : "AI-assisted"} world runs alongside for the A/B comparison below.
      </p>
    </div>
  );
}

export function SimulationAnalytics() {
  const ai = useFloorStore((s) => s.sim.ai);
  const manual = useFloorStore((s) => s.sim.manual);

  return (
    <section className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#0D9488]" />
          <h2 className="panel-title">Lunch rush: with MejaVision vs. without</h2>
        </div>
        <span className="font-mono text-[11px] text-zinc-500">
          Sim time {formatClock(ai.simMs)}
        </span>
      </div>
      <RushChart />
      <Compare ai={ai} manual={manual} />
    </section>
  );
}
