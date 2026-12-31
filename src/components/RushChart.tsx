"use client";

// A/B over time for the 2D rush: the same guests, with and without
// MejaVision AI. Two small multiples on one shared time axis (never two
// y-scales on one chart): money lost to walk-aways so far, and parties
// waiting at the door. The A/B table under the charts is their table view.

import { memo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useFloorStore } from "@/store/useFloorStore";
import { formatClock, formatIdrShort } from "@/lib/economics";
import type { SimSample } from "@/lib/types";

/** Same entity colours as the analytics page (validated pair, light surface). */
export const C_AI = "#0D9488";
export const C_MANUAL = "#EA580C";
const GRID = "rgba(24, 24, 27, 0.07)";
const AXIS = { stroke: "#71717A", fontSize: 10.5, tickLine: false, axisLine: false } as const;

type Key = { ai: keyof SimSample; manual: keyof SimSample };

function Panel({
  title,
  data,
  keys,
  fmt,
  summary,
}: {
  title: string;
  data: SimSample[];
  keys: Key;
  fmt: (v: number) => string;
  summary: string;
}) {
  const last = data.length - 1;
  // Direct label at the end of each line: the latest value, in text ink. The
  // higher line is labelled above its end, the lower one below, so the two
  // never sit on top of each other (on a tie only one number is needed).
  const aEnd = Number(data[last]?.[keys.ai] ?? 0);
  const mEnd = Number(data[last]?.[keys.manual] ?? 0);
  const endLabel =
    (color: string, above: boolean, show = true) =>
    ({ x, y, index, value }: { x?: number | string; y?: number | string; index?: number; value?: unknown }) =>
      index === last && x !== undefined && y !== undefined ? (
        <g>
          <circle cx={Number(x)} cy={Number(y)} r={3.5} fill={color} stroke="#fff" strokeWidth={2} />
          {show && (
            <text x={Number(x) - 7} y={Number(y) + (above ? -8 : 15)} textAnchor="end" fontSize={10.5} fontWeight={700} fill="#27272A">
              {fmt(Number(value))}
            </text>
          )}
        </g>
      ) : (
        <g />
      );

  return (
    <div className="rounded-xl border border-black/[0.07] bg-white p-3" role="img" aria-label={summary}>
      <div className="mb-1 text-[11px] font-semibold text-zinc-700">{title}</div>
      <div className="h-[140px]">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 16, right: 10, left: -6, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => formatClock(v * 1000)} tickCount={5} {...AXIS} />
            <YAxis tickFormatter={fmt} width={64} allowDecimals={false} {...AXIS} />
            <Tooltip
              cursor={{ stroke: "#18181B", strokeOpacity: 0.25, strokeWidth: 1 }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[11px] shadow-lg">
                    <div className="mb-0.5 font-mono font-semibold text-zinc-900">Sim time {formatClock(Number(label) * 1000)}</div>
                    {payload.map((p) => (
                      <div key={String(p.dataKey)} className="flex items-center gap-1.5 text-zinc-700">
                        <span className="inline-block h-0.5 w-3 rounded" style={{ background: p.color }} />
                        {p.name}
                        <span className="ml-auto pl-3 font-mono font-semibold text-zinc-900">{fmt(Number(p.value))}</span>
                      </div>
                    ))}
                  </div>
                ) : null
              }
            />
            <Line
              type="monotone"
              dataKey={keys.ai}
              name="With MejaVision AI"
              stroke={C_AI}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }}
              isAnimationActive={false}
              label={endLabel(C_AI, aEnd >= mEnd)}
            />
            <Line
              type="monotone"
              dataKey={keys.manual}
              name="Without AI (Manual)"
              stroke={C_MANUAL}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }}
              isAnimationActive={false}
              label={endLabel(C_MANUAL, mEnd > aEnd, mEnd !== aEnd)}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function RushChart() {
  const history = useFloorStore((s) => s.sim.history);
  const last = history[history.length - 1];

  return (
    <div className="panel-subtle p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="panel-title !text-[13px] !text-zinc-600">Over the rush · same guests, two ways</span>
        <div className="flex items-center gap-3 text-[11px] font-medium text-zinc-700" aria-hidden>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: C_AI }} />
            With MejaVision AI
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: C_MANUAL }} />
            Without AI (Manual)
          </span>
        </div>
      </div>
      {history.length < 2 || !last ? (
        <div className="rounded-xl border border-dashed border-black/10 bg-white/60 px-3 py-6 text-center text-xs text-zinc-500">
          Run the rush: the two worlds are drawn here as they pull apart.
        </div>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2">
          <Panel
            title="Money lost to walk-aways, so far"
            data={history}
            keys={{ ai: "aiLost", manual: "manualLost" }}
            fmt={(v) => formatIdrShort(v)}
            summary={`Money lost to walk-aways after ${formatClock(last.t * 1000)}: ${formatIdrShort(last.aiLost)} with MejaVision AI, ${formatIdrShort(last.manualLost)} without.`}
          />
          <Panel
            title="Parties waiting at the door"
            data={history}
            keys={{ ai: "aiQueue", manual: "manualQueue" }}
            fmt={(v) => String(Math.round(v))}
            summary={`Parties waiting at the door at ${formatClock(last.t * 1000)}: ${last.aiQueue} with MejaVision AI, ${last.manualQueue} without.`}
          />
        </div>
      )}
    </div>
  );
}

export default memo(RushChart);
