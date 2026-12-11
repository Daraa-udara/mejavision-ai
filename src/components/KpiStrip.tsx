"use client";

import { useFloorStore } from "@/store/useFloorStore";
import { isTableLowYield, tableOpportunityCostIdr } from "@/lib/status";
import { formatClock, formatIdrShort } from "@/lib/economics";

function Kpi({
  label,
  value,
  sub,
  tone,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  tone: string;
  accent: string;
}) {
  return (
    <div className="panel relative overflow-hidden !rounded-xl px-3 py-2 transition-shadow hover:shadow-md">
      <div className={`absolute inset-x-0 top-0 h-[3px] ${accent}`} />
      <div className="truncate text-[9.5px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
        {label}
      </div>
      <div className={`mt-0.5 font-mono text-[15px] font-bold tabular-nums tracking-tight ${tone}`}>
        {value}
      </div>
      {sub && <div className="truncate text-[10px] text-zinc-500">{sub}</div>}
    </div>
  );
}

export default function KpiStrip() {
  const k = useFloorStore((s) => s.kpis);
  const ledger = useFloorStore((s) => s.ledger);
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const source = useFloorStore((s) => s.source);
  const allTurns = useFloorStore((s) => s.turns);

  const sla = k.slaTotal ? Math.round((k.slaMet / k.slaTotal) * 100) : null;
  const avgDirty = k.dirtyCleanCount ? k.dirtyIdleMsTotal / k.dirtyCleanCount : 0;
  const cost = ledger.reduce((a, l) => a + l.costIdr, 0);
  const prot = ledger.reduce((a, l) => a + l.protectedIdr, 0);
  const lowYieldCount = tables.filter((t) => isTableLowYield(t, clock, settings, queueDepth)).length;
  const oppCost = tables.reduce(
    (acc, t) => acc + tableOpportunityCostIdr(t, clock, settings, queueDepth),
    0,
  );
  // Camera: completed turns measured from the video (this source only).
  const turns = source === "sim" ? [] : allTurns.filter((t) => t.source === source);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const served = turns.filter((t) => t.served);
  const cleaned = turns.filter((t) => t.cleaningSec > 0);
  const breached = turns.filter((t) => t.slaBreached).length;

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi
        label="Session Revenue"
        value={formatIdrShort(k.revenueIdr)}
        sub={source === "sim" ? `${k.turns} turns · live store` : `${k.turns} turns · est. from avg check`}
        tone="text-emerald-700"
        accent="bg-[#10B981]"
      />
      <Kpi
        label="Walk-Away Loss"
        value={formatIdrShort(k.lostRevenueIdr)}
        sub={`${k.walkaways} walk-aways`}
        tone="text-red-700"
        accent="bg-[#DC2626]"
      />
      <Kpi
        label="SLA Compliance"
        value={sla === null ? "—" : `${sla}%`}
        sub={`${k.slaMet}/${k.slaTotal} served in SLA`}
        tone={sla === null || sla >= 85 ? "text-cyan-700" : "text-amber-700"}
        accent={sla === null || sla >= 85 ? "bg-[#06B6D4]" : "bg-[#F59E0B]"}
      />
      <Kpi
        label="Low-Yield Opp. Cost"
        value={formatIdrShort(oppCost)}
        sub={`${lowYieldCount} overtime table(s)`}
        tone="text-violet-700"
        accent="bg-[#7C3AED]"
      />
      {turns.length ? (
        <Kpi
          label="Camera Turns"
          value={`${turns.length} turn${turns.length === 1 ? "" : "s"}`}
          sub={`avg wait ${formatClock(avg(served.map((t) => t.waitSec * 1000)))} · dine ${formatClock(avg(served.map((t) => t.diningSec * 1000)))} · clean ${formatClock(avg(cleaned.map((t) => t.cleaningSec * 1000)))} · ${breached} past SLA`}
          tone={breached ? "text-amber-800" : "text-emerald-700"}
          accent={breached ? "bg-[#D97706]" : "bg-[#10B981]"}
        />
      ) : (
        <Kpi
          label="Avg Dirty Idle"
          value={formatClock(avgDirty)}
          sub={`${k.dirtyCleanCount} resets logged`}
          tone="text-amber-800"
          accent="bg-[#D97706]"
        />
      )}
      <Kpi
        label="Agent HITL ROI"
        value={cost ? `${(prot / cost).toFixed(1)}×` : prot > 0 ? "∞" : "—"}
        sub={`${formatIdrShort(cost)} → ${formatIdrShort(prot)}`}
        tone="text-zinc-900"
        accent="bg-[#18181B]"
      />
    </div>
  );
}
