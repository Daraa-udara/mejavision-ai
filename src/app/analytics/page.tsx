"use client";

import { memo, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, ShieldCheck, Table2, TrendingUp } from "lucide-react";
import { useFloorStore } from "@/store/useFloorStore";
import {
  AI,
  MANUAL,
  formatClock,
  formatIdr,
  formatIdrShort,
  hourlySeries,
  monthlySeries,
  summarize,
  turnMinutes,
} from "@/lib/economics";
import { isTableLowYield, tableOpportunityCostIdr } from "@/lib/status";
import { LIMITS, MEAL_AVG_MINUTES, MEAL_MINUTES } from "@/lib/timing";

// High-contrast CVD-safe dataviz pair on light alabaster/white surfaces
const C_AI = "#0D9488"; // same AI colour as the rush chart (validated pair with C_MANUAL)
const C_MANUAL = "#EA580C";
const GRID = "rgba(24, 24, 27, 0.08)";
const AXIS = { stroke: "#71717A", fontSize: 11, tickLine: false, axisLine: false } as const;
const TOOLTIP = {
  contentStyle: {
    background: "#FFFFFF",
    border: "1px solid rgba(24, 24, 27, 0.12)",
    borderRadius: 12,
    fontSize: 12,
    boxShadow: "0 10px 30px rgba(24,24,27,0.1)",
  },
  labelStyle: { color: "#18181B", fontWeight: 700 },
  itemStyle: { color: "#3F3F46" },
  cursor: { fill: "rgba(24,24,27,0.04)", stroke: "rgba(24,24,27,0.2)" },
};

function ChartCard({
  title,
  sub,
  children,
  rows,
  cols,
}: {
  title: string;
  sub: string;
  children: React.ReactNode;
  rows: (string | number)[][];
  cols: string[];
}) {
  const [table, setTable] = useState(false);

  return (
    <section className="panel p-4 md:p-5">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-bold text-zinc-900">{title}</h2>
          <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>
        </div>
        <button
          className="btn-ghost !rounded-lg !px-2.5 !py-1 text-xs"
          onClick={() => setTable(!table)}
          aria-pressed={table}
        >
          {table ? <BarChart3 className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
          {table ? "Chart" : "Table"}
        </button>
      </div>

      {table ? (
        <div className="max-h-[260px] overflow-auto rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-2">
          <table className="w-full text-xs">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c} className="px-2 py-1.5 text-left font-semibold text-zinc-600">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums text-zinc-800">
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-black/[0.06] hover:bg-white">
                  {r.map((v, j) => (
                    <td key={j} className="px-2 py-1.5">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-[260px]">{children}</div>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  sub,
  accent,
  tone = "text-zinc-900",
}: {
  label: string;
  value: string;
  sub: string;
  accent: string;
  tone?: string;
}) {
  return (
    <div className="panel relative overflow-hidden p-4 md:p-5">
      <div className={`absolute inset-x-0 top-0 h-[3px] ${accent}`} />
      <div className="text-xs font-medium text-zinc-500">{label}</div>
      <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums tracking-tight ${tone}`}>
        {value}
      </div>
      <div className="mt-1 text-xs text-zinc-500">{sub}</div>
    </div>
  );
}

/** Isolated live store telemetry strip so 1 Hz clock ticks never re-render the 4 Recharts SVGs. */
function LiveSessionBanner() {
  const settings = useFloorStore((s) => s.settings);
  const kpis = useFloorStore((s) => s.kpis);
  const ledger = useFloorStore((s) => s.ledger);
  const tablesState = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  const sessionSla = kpis.slaTotal ? `${Math.round((kpis.slaMet / kpis.slaTotal) * 100)}%` : "–";
  const protectedTotal = ledger.reduce((a, l) => a + l.protectedIdr, 0);
  const costTotal = ledger.reduce((a, l) => a + l.costIdr, 0);
  const lowYieldOpp = tablesState.reduce(
    (a, t) => a + tableOpportunityCostIdr(t, clock, settings, queueDepth),
    0,
  );
  const lowYieldCount = tablesState.filter((t) =>
    isTableLowYield(t, clock, settings, queueDepth),
  ).length;

  return (
    <section className="panel border-emerald-500/30 bg-emerald-50/45 p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-display text-sm font-bold text-zinc-900">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          Live Session Telemetry (Synced with 3D Tour, Command Center &amp; Staff View)
        </div>
        <span className="chip border border-emerald-500/30 bg-white text-emerald-800">
          {ledger.length} HITL Actions Executed
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-5">
        <div className="rounded-xl border border-black/[0.06] bg-white p-3">
          <div className="text-zinc-500">Session Revenue</div>
          <div className="mt-0.5 font-mono text-base font-bold text-emerald-700">
            {formatIdrShort(kpis.revenueIdr)}
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-white p-3">
          <div className="text-zinc-500">HITL Revenue Protected</div>
          <div className="mt-0.5 font-mono text-base font-bold text-zinc-900">
            {formatIdrShort(protectedTotal)}
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-white p-3">
          <div className="text-zinc-500">Committed Action Cost</div>
          <div className="mt-0.5 font-mono text-base font-bold text-red-700">
            {formatIdrShort(costTotal)}
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-white p-3">
          <div className="text-zinc-500">Live SLA Compliance</div>
          <div className="mt-0.5 font-mono text-base font-bold text-cyan-700">{sessionSla}</div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-white p-3">
          <div className="text-zinc-500">Active Low-Yield Opp. Cost</div>
          <div className="mt-0.5 font-mono text-base font-bold text-violet-700">
            {formatIdrShort(lowYieldOpp)} ({lowYieldCount})
          </div>
        </div>
      </div>
    </section>
  );
}

/** Isolated live simulator A/B readout (only re-renders when simulator counters change). */
function MeasuredSimBanner() {
  const simAi = useFloorStore((s) => s.sim.ai);
  const simManual = useFloorStore((s) => s.sim.manual);
  // Show it once a meaningful stretch of the rush has run (10 restaurant minutes).
  if (simAi.simMs <= 10 * 60_000) return null;
  const sla = (s: typeof simAi) => (s.slaTotal ? `${Math.round((s.slaMet / s.slaTotal) * 100)}%` : "–");

  return (
    <section className="panel border-black/15 p-4 md:p-5">
      <div className="mb-3 flex items-center gap-2 font-display text-sm font-bold text-zinc-900">
        <TrendingUp className="h-4 w-4 text-[#EA580C]" />
        Measured in your Rush-Hour Simulator A/B ({formatClock(simAi.simMs)} sim time)
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
        <div className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-3">
          <div className="text-zinc-500">Revenue AI / Manual</div>
          <div className="mt-0.5 font-mono font-bold text-zinc-900">
            <span className="text-emerald-700">{formatIdrShort(simAi.revenueIdr)}</span> / {formatIdrShort(simManual.revenueIdr)}
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-3">
          <div className="text-zinc-500">Lost revenue AI / Manual</div>
          <div className="mt-0.5 font-mono font-bold text-zinc-900">
            {formatIdrShort(simAi.lostRevenueIdr)} / <span className="text-red-700">{formatIdrShort(simManual.lostRevenueIdr)}</span>
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-3">
          <div className="text-zinc-500">SLA AI / Manual</div>
          <div className="mt-0.5 font-mono font-bold text-zinc-900">
            <span className="text-emerald-700">{sla(simAi)}</span> / {sla(simManual)}
          </div>
        </div>
        <div className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-3">
          <div className="text-zinc-500">Avg dirty idle AI / Manual</div>
          <div className="mt-0.5 font-mono font-bold text-zinc-900">
            {formatClock(simAi.dirtyCount ? simAi.dirtyIdleMs / simAi.dirtyCount : 0)} /{" "}
            {formatClock(simManual.dirtyCount ? simManual.dirtyIdleMs / simManual.dirtyCount : 0)}
          </div>
        </div>
      </div>
    </section>
  );
}

const AnalyticsChartsGrid = memo(function AnalyticsChartsGrid({
  tablesCount,
  hours,
  dirtySaved,
  months,
}: {
  tablesCount: number;
  hours: ReturnType<typeof hourlySeries>;
  dirtySaved: { hour: string; saved: number }[];
  months: ReturnType<typeof monthlySeries>;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title="Table turnover rate by hour"
        sub="Parties served per table per hour (Manual vs. MejaVision AI)"
        cols={["Hour", "Manual", "MejaVision AI"]}
        rows={hours.map((h) => [h.hour, h.manualTurnover.toFixed(2), h.aiTurnover.toFixed(2)])}
      >
        <ResponsiveContainer>
          <BarChart data={hours} barGap={3} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="hour" {...AXIS} />
            <YAxis {...AXIS} />
            <Tooltip {...TOOLTIP} formatter={(v) => Number(v).toFixed(2)} />
            <Legend wrapperStyle={{ fontSize: 12, color: "#52525B" }} />
            <Bar isAnimationActive={false} dataKey="manualTurnover" name="Manual" fill={C_MANUAL} radius={[5, 5, 0, 0]} />
            <Bar isAnimationActive={false} dataKey="aiTurnover" name="MejaVision AI" fill={C_AI} radius={[5, 5, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard
        title="Service SLA compliance"
        sub="% of tables served within SLA, degrading under peak load"
        cols={["Hour", "Manual %", "MejaVision AI %"]}
        rows={hours.map((h) => [h.hour, h.manualSla, h.aiSla])}
      >
        <ResponsiveContainer>
          <LineChart data={hours} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="hour" {...AXIS} />
            <YAxis {...AXIS} domain={[30, 100]} unit="%" />
            <Tooltip {...TOOLTIP} formatter={(v) => `${v}%`} />
            <Legend wrapperStyle={{ fontSize: 12, color: "#52525B" }} />
            <Line
              isAnimationActive={false}
              dataKey="manualSla"
              name="Manual"
              stroke={C_MANUAL}
              strokeWidth={2.5}
              dot={{ r: 3.5, strokeWidth: 2, fill: "#FFFFFF" }}
            />
            <Line
              isAnimationActive={false}
              dataKey="aiSla"
              name="MejaVision AI"
              stroke={C_AI}
              strokeWidth={2.5}
              dot={{ r: 3.5, strokeWidth: 2, fill: "#FFFFFF" }}
            />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard
        title="Idle dirty minutes saved (cumulative)"
        sub={`Table-minutes recovered across ${tablesCount} tables: dirty idle ${MANUAL.dirtyIdleMins} → ${AI.dirtyIdleMins} min per turn`}
        cols={["Hour", "Cumulative minutes saved"]}
        rows={dirtySaved.map((d) => [d.hour, d.saved])}
      >
        <ResponsiveContainer>
          <AreaChart data={dirtySaved} margin={{ top: 4, right: 8, left: -6, bottom: 0 }}>
            <defs>
              <linearGradient id="mvAreaAiLight" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={C_AI} stopOpacity={0.28} />
                <stop offset="95%" stopColor={C_AI} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="hour" {...AXIS} />
            <YAxis {...AXIS} />
            <Tooltip {...TOOLTIP} formatter={(v) => [`${v} min`, "Saved"]} />
            <Area isAnimationActive={false} dataKey="saved" name="Minutes saved" stroke={C_AI} strokeWidth={2.5} fill="url(#mvAreaAiLight)" />
          </AreaChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard
        title="Monthly revenue: projected"
        sub="Adoption ramps 45% → 100% over the first 3 months"
        cols={["Month", "Manual", "MejaVision AI", "Uplift"]}
        rows={months.map((m) => [m.month, formatIdr(m.manual), formatIdr(m.ai), formatIdr(m.uplift)])}
      >
        <ResponsiveContainer>
          <BarChart data={months} barGap={3} margin={{ top: 10, right: 8, left: -4, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="month" {...AXIS} />
            <YAxis {...AXIS} tickFormatter={(v: number) => `${Math.round(v / 1e6)} jt`} width={56} />
            <Tooltip {...TOOLTIP} formatter={(v) => formatIdr(Number(v))} />
            <Legend wrapperStyle={{ fontSize: 12, color: "#52525B" }} />
            <Bar isAnimationActive={false} dataKey="manual" name="Manual" fill={C_MANUAL} radius={[5, 5, 0, 0]} />
            <Bar isAnimationActive={false} dataKey="ai" name="MejaVision AI" fill={C_AI} radius={[5, 5, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
});

export default function AnalyticsPage() {
  const defaultAvgCheck = useFloorStore((s) => s.settings.avgCheckIdr);
  const defaultTablesCount = useFloorStore((s) => s.tables.length);

  const [tables, setTables] = useState<number | null>(null);
  const [check, setCheck] = useState<number | null>(null);

  const input = useMemo(
    () => ({ tables: tables ?? Math.max(4, defaultTablesCount), avgCheckIdr: check ?? defaultAvgCheck }),
    [tables, check, defaultTablesCount, defaultAvgCheck],
  );
  const hours = useMemo(() => hourlySeries(input), [input]);
  const months = useMemo(() => monthlySeries(input), [input]);
  const sum = useMemo(() => summarize(input), [input]);
  const dirtySaved = useMemo(() => {
    let acc = 0;
    return hours.map((h) => {
      acc += h.aiTurnover * input.tables * (MANUAL.dirtyIdleMins - AI.dirtyIdleMins);
      return { hour: h.hour, saved: Math.round(acc) };
    });
  }, [hours, input.tables]);

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-4 pb-16">
      {/* Header & Interactive Sliders */}
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-4 md:p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="panel-title !text-[#EA580C]">Simulated Live Telemetry · Economic Model</span>
          </div>
          <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-zinc-900">
            Economic &amp; SLA Analytics
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500">
            Manual operations vs. MejaVision AI · dynamically derived from your live Zustand floor store and transparent assumptions.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-2.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] px-3 py-2 font-medium text-zinc-700">
            <span>Tables</span>
            <input
              type="range"
              min={4}
              max={60}
              value={input.tables}
              onChange={(e) => setTables(Number(e.target.value))}
              className="mv-slider w-24"
            />
            <span className="w-6 text-right font-mono font-bold text-zinc-900">{input.tables}</span>
          </label>
          <label className="flex items-center gap-2.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] px-3 py-2 font-medium text-zinc-700">
            <span>Avg check</span>
            <input
              type="range"
              min={25_000}
              max={400_000}
              step={5_000}
              value={input.avgCheckIdr}
              onChange={(e) => setCheck(Number(e.target.value))}
              className="mv-slider w-24"
            />
            <span className="w-20 text-right font-mono font-bold text-zinc-900">
              {formatIdrShort(input.avgCheckIdr)}
            </span>
          </label>
        </div>
      </div>

      {/* Live Shared Store Telemetry Banner (isolated from chart re-renders) */}
      <LiveSessionBanner />

      {/* Modelled Comparison Stats */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Projected monthly revenue uplift"
          value={formatIdrShort(sum.monthlyUplift)}
          sub={`${formatIdr(sum.dailyUplift)}/day modelled for ${input.tables} tables`}
          accent="bg-[#10B981]"
          tone="text-emerald-700"
        />
        <Stat
          label="Table turns / table / day"
          value={`${sum.manualTurnsPerTable.toFixed(1)} → ${sum.aiTurnsPerTable.toFixed(1)}`}
          sub={`turn time ${turnMinutes(MANUAL, input)} → ${turnMinutes(AI, input)} min`}
          accent="bg-[#06B6D4]"
        />
        <Stat
          label="Service SLA compliance"
          value={`${sum.manualSla.toFixed(0)}% → ${sum.aiSla.toFixed(0)}%`}
          sub="daily average, load-adjusted"
          accent="bg-[#18181B]"
        />
        <Stat
          label="Idle dirty minutes saved / day"
          value={Math.round(sum.dirtyMinsSavedPerDay).toLocaleString("id-ID")}
          sub={`≈${sum.recoveredWalkawaysPerDay.toFixed(1)} walk-away parties recovered / day`}
          accent="bg-[#7C3AED]"
          tone="text-violet-700"
        />
      </div>

      {/* Live Measured Simulator Comparison */}
      <MeasuredSimBanner />

      {/* Charts Grid */}
      <AnalyticsChartsGrid
        tablesCount={input.tables}
        hours={hours}
        dirtySaved={dirtySaved}
        months={months}
      />

      {/* Transparent Model Assumptions */}
      <section className="panel p-4 md:p-5">
        <h2 className="mb-3 font-display text-sm font-bold text-zinc-900">Transparent Model Assumptions</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-zinc-500">
                <th className="py-2 text-left font-medium">Parameter</th>
                <th className="py-2 text-right font-medium">Manual</th>
                <th className="py-2 text-right font-medium text-teal-700">MejaVision AI</th>
                <th className="py-2 pl-5 text-left font-medium">Basis</th>
              </tr>
            </thead>
            <tbody className="text-zinc-700">
              {[
                ["Dirty idle per turn", `${MANUAL.dirtyIdleMins} min`, `${AI.dirtyIdleMins} min`, "Guests leave → table reset, clearing included. Busser alerted at once vs. noticed on walk-by"],
                ["Seat → first service", `${MANUAL.waitToServeMins} min`, `${AI.waitToServeMins} min`, `Order, kitchen, delivery; SLA is ${LIMITS.slaMinutes} min. Alerts in ~30 s vs. ~2.5 min by eye`],
                ["Base SLA compliance", `${Math.round(MANUAL.slaCompliance * 100)}%`, `${Math.round(AI.slaCompliance * 100)}%`, "Share served within the SLA; drops a few points at peak load"],
                ["Walk-away rate", `${Math.round(MANUAL.walkawayRate * 100)}%`, `${Math.round(AI.walkawayRate * 100)}%`, "Parties lost at the door, rises with load"],
                ["Dining time / party size", `${MEAL_AVG_MINUTES} min / 2.6`, `${MEAL_AVG_MINUTES} min / 2.6`, `Meals take ${MEAL_MINUTES[0]}–${MEAL_MINUTES[1]} min. Held constant: model credits operational speed only`],
              ].map((r) => (
                <tr key={r[0]} className="border-t border-black/[0.06]">
                  <td className="py-2 font-semibold text-zinc-900">{r[0]}</td>
                  <td className="py-2 text-right font-mono text-zinc-600">{r[1]}</td>
                  <td className="py-2 text-right font-mono font-bold text-teal-700">{r[2]}</td>
                  <td className="py-2 pl-5 text-zinc-500">{r[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
