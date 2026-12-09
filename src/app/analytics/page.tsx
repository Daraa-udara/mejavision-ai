"use client";

import { useMemo, useState } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Table2, TrendingUp } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  AI, MANUAL, formatClock, formatIdr, formatIdrShort, hourlySeries, monthlySeries, summarize, turnMinutes,
} from "@/lib/economics";

// Validated (dataviz validator, dark surface #18181b): CVD ΔE 27.5, normal ΔE 33.3, both ≥3:1.
const C_AI = "#338ced";
const C_MANUAL = "#e76624";
const GRID = "#27272a";
const AXIS = { stroke: "#52525b", fontSize: 11, tickLine: false, axisLine: false } as const;
const TOOLTIP = {
  contentStyle: { background: "#09090b", border: "1px solid #3f3f46", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "#e4e4e7" },
  itemStyle: { color: "#d4d4d8" },
  cursor: { fill: "rgba(255,255,255,0.04)", stroke: "#52525b" },
};

function ChartCard({
  title, sub, children, rows, cols,
}: { title: string; sub: string; children: React.ReactNode; rows: (string | number)[][]; cols: string[] }) {
  const [table, setTable] = useState(false);
  return (
    <section className="panel p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
          <p className="text-xs text-zinc-500">{sub}</p>
        </div>
        <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setTable(!table)} aria-pressed={table}>
          <Table2 className="h-3.5 w-3.5" />{table ? "Chart" : "Table"}
        </button>
      </div>
      {table ? (
        <div className="max-h-[260px] overflow-auto">
          <table className="w-full text-xs">
            <thead><tr>{cols.map((c) => <th key={c} className="py-1 text-left font-medium text-zinc-400">{c}</th>)}</tr></thead>
            <tbody className="font-mono tabular-nums text-zinc-300">
              {rows.map((r, i) => <tr key={i} className="border-t border-zinc-800">{r.map((v, j) => <td key={j} className="py-1">{v}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-[260px]">{children}</div>
      )}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="panel p-4">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-zinc-50">{value}</div>
      <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>
    </div>
  );
}

export default function AnalyticsPage() {
  const settings = useStore((s) => s.settings);
  const simAi = useStore((s) => s.sim.ai);
  const simManual = useStore((s) => s.sim.manual);
  const [tables, setTables] = useState<number | null>(null);
  const [check, setCheck] = useState<number | null>(null);
  const input = useMemo(
    () => ({ tables: tables ?? settings.tableCount * 2, avgCheckIdr: check ?? settings.avgCheckIdr }),
    [tables, check, settings.tableCount, settings.avgCheckIdr],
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

  const measured = simAi.simMs > 30_000;
  const sla = (s: typeof simAi) => (s.slaTotal ? Math.round((s.slaMet / s.slaTotal) * 100) : 0);

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Economic &amp; SLA Analytics</h1>
          <p className="text-sm text-zinc-500">Manual operations vs. MejaVision AI · modelled projection with every assumption listed below.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-2 text-zinc-400">
            Tables
            <input type="range" min={4} max={60} value={input.tables} onChange={(e) => setTables(Number(e.target.value))} className="accent-sky-500" />
            <span className="w-6 font-mono text-zinc-200">{input.tables}</span>
          </label>
          <label className="flex items-center gap-2 text-zinc-400">
            Avg check
            <input type="range" min={25_000} max={400_000} step={5_000} value={input.avgCheckIdr} onChange={(e) => setCheck(Number(e.target.value))} className="accent-sky-500" />
            <span className="w-20 font-mono text-zinc-200">{formatIdrShort(input.avgCheckIdr)}</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Projected monthly revenue uplift" value={formatIdrShort(sum.monthlyUplift)} sub={`${formatIdr(sum.dailyUplift)} per day at full adoption`} />
        <Stat label="Table turns / table / day" value={`${sum.manualTurnsPerTable.toFixed(1)} → ${sum.aiTurnsPerTable.toFixed(1)}`} sub={`turn time ${turnMinutes(MANUAL, input)} → ${turnMinutes(AI, input)} min`} />
        <Stat label="Service SLA compliance" value={`${sum.manualSla.toFixed(0)}% → ${sum.aiSla.toFixed(0)}%`} sub="daily average, load-adjusted" />
        <Stat label="Idle dirty minutes saved / day" value={Math.round(sum.dirtyMinsSavedPerDay).toLocaleString("id-ID")} sub={`≈${sum.recoveredWalkawaysPerDay.toFixed(1)} walk-away parties recovered / day`} />
      </div>

      {measured && (
        <section className="panel border-sky-500/30 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-sky-200"><TrendingUp className="h-4 w-4" />Measured in your simulator session ({formatClock(simAi.simMs)} sim time)</div>
          <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
            <div><div className="text-zinc-500">Revenue AI / Manual</div><div className="font-mono text-zinc-200">{formatIdrShort(simAi.revenueIdr)} / {formatIdrShort(simManual.revenueIdr)}</div></div>
            <div><div className="text-zinc-500">Lost revenue AI / Manual</div><div className="font-mono text-zinc-200">{formatIdrShort(simAi.lostRevenueIdr)} / {formatIdrShort(simManual.lostRevenueIdr)}</div></div>
            <div><div className="text-zinc-500">SLA AI / Manual</div><div className="font-mono text-zinc-200">{sla(simAi)}% / {sla(simManual)}%</div></div>
            <div><div className="text-zinc-500">Avg dirty idle AI / Manual</div><div className="font-mono text-zinc-200">{formatClock(simAi.dirtyCount ? simAi.dirtyIdleMs / simAi.dirtyCount : 0)} / {formatClock(simManual.dirtyCount ? simManual.dirtyIdleMs / simManual.dirtyCount : 0)}</div></div>
          </div>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Table turnover rate by hour"
          sub="Parties served per table per hour"
          cols={["Hour", "Manual", "MejaVision AI"]}
          rows={hours.map((h) => [h.hour, h.manualTurnover.toFixed(2), h.aiTurnover.toFixed(2)])}
        >
          <ResponsiveContainer>
            <BarChart data={hours} barGap={2} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="hour" {...AXIS} />
              <YAxis {...AXIS} />
              <Tooltip {...TOOLTIP} formatter={(v) => Number(v).toFixed(2)} />
              <Legend wrapperStyle={{ fontSize: 12, color: "#a1a1aa" }} />
              <Bar dataKey="manualTurnover" name="Manual" fill={C_MANUAL} radius={[4, 4, 0, 0]} />
              <Bar dataKey="aiTurnover" name="MejaVision AI" fill={C_AI} radius={[4, 4, 0, 0]} />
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
              <Legend wrapperStyle={{ fontSize: 12, color: "#a1a1aa" }} />
              <Line dataKey="manualSla" name="Manual" stroke={C_MANUAL} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: "#18181b" }} />
              <Line dataKey="aiSla" name="MejaVision AI" stroke={C_AI} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: "#18181b" }} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Idle dirty minutes saved (cumulative)"
          sub={`Table-minutes recovered across ${input.tables} tables: dirty idle ${MANUAL.dirtyIdleMins} → ${AI.dirtyIdleMins} min per turn`}
          cols={["Hour", "Cumulative minutes saved"]}
          rows={dirtySaved.map((d) => [d.hour, d.saved])}
        >
          <ResponsiveContainer>
            <AreaChart data={dirtySaved} margin={{ top: 4, right: 8, left: -6, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="hour" {...AXIS} />
              <YAxis {...AXIS} />
              <Tooltip {...TOOLTIP} formatter={(v) => [`${v} min`, "Saved"]} />
              <Area dataKey="saved" name="Minutes saved" stroke={C_AI} strokeWidth={2} fill={C_AI} fillOpacity={0.18} />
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
            <BarChart data={months} barGap={2} margin={{ top: 10, right: 8, left: -4, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="month" {...AXIS} />
              <YAxis {...AXIS} tickFormatter={(v: number) => `${Math.round(v / 1e6)} jt`} width={56} />
              <Tooltip {...TOOLTIP} formatter={(v) => formatIdr(Number(v))} />
              <Legend wrapperStyle={{ fontSize: 12, color: "#a1a1aa" }} />
              <Bar dataKey="manual" name="Manual" fill={C_MANUAL} radius={[4, 4, 0, 0]} />
              <Bar dataKey="ai" name="MejaVision AI" fill={C_AI} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <section className="panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Model assumptions</h2>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-zinc-500">
              <th className="py-1 text-left font-normal">Parameter</th>
              <th className="py-1 text-right font-normal">Manual</th>
              <th className="py-1 text-right font-normal">MejaVision AI</th>
              <th className="py-1 pl-4 text-left font-normal">Basis</th>
            </tr>
          </thead>
          <tbody className="text-zinc-300">
            {[
              ["Dirty idle per turn", `${MANUAL.dirtyIdleMins} min`, `${AI.dirtyIdleMins} min`, "Busser alerted the moment guests leave vs. noticed on a walk-by"],
              ["Seat → first service", `${MANUAL.waitToServeMins} min`, `${AI.waitToServeMins} min`, "Kitchen priority bumps + waiter alerts at SLA risk"],
              ["Base SLA compliance", `${MANUAL.slaCompliance * 100}%`, `${AI.slaCompliance * 100}%`, "Degraded under peak load in both cases"],
              ["Peak walk-away rate", `${MANUAL.walkawayRate * 100}%`, `${AI.walkawayRate * 100}%`, "Recovery vouchers + faster resets"],
              ["Dining time / party size", "48 min / 2.6", "48 min / 2.6", "Held constant: the model only credits operational speed"],
            ].map((r) => (
              <tr key={r[0]} className="border-t border-zinc-800">
                <td className="py-1.5">{r[0]}</td>
                <td className="py-1.5 text-right font-mono">{r[1]}</td>
                <td className="py-1.5 text-right font-mono">{r[2]}</td>
                <td className="py-1.5 pl-4 text-zinc-500">{r[3]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-zinc-500">
          These are modelled projections, not measured customer results. The live simulator A/B above (Command Center → Floor Simulator) measures the same mechanism on identical guest arrivals.
        </p>
      </section>
    </div>
  );
}
