"use client";

import { useStore } from "@/lib/store";
import { formatClock, formatIdrShort } from "@/lib/economics";

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`font-mono text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
      {sub && <div className="text-[10px] text-zinc-500">{sub}</div>}
    </div>
  );
}

export default function KpiStrip() {
  const k = useStore((s) => s.kpis);
  const ledger = useStore((s) => s.ledger);
  const sla = k.slaTotal ? Math.round((k.slaMet / k.slaTotal) * 100) : null;
  const avgWait = k.slaTotal ? k.waitMsTotal / k.slaTotal : 0;
  const avgDirty = k.dirtyCleanCount ? k.dirtyIdleMsTotal / k.dirtyCleanCount : 0;
  const cost = ledger.reduce((a, l) => a + l.costIdr, 0);
  const prot = ledger.reduce((a, l) => a + l.protectedIdr, 0);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi label="Revenue (session)" value={formatIdrShort(k.revenueIdr)} sub={`${k.turns} table turns`} tone="text-emerald-300" />
      <Kpi label="Lost revenue" value={formatIdrShort(k.lostRevenueIdr)} sub={`${k.walkaways} walk-aways`} tone="text-rose-300" />
      <Kpi label="SLA compliance" value={sla === null ? "—" : `${sla}%`} sub={`${k.slaMet}/${k.slaTotal} served in SLA`} tone={sla === null || sla >= 85 ? "text-cyan-300" : "text-amber-300"} />
      <Kpi label="Avg wait → food" value={formatClock(avgWait)} sub="seated to first plate" tone="text-amber-200" />
      <Kpi label="Avg dirty idle" value={formatClock(avgDirty)} sub={`${k.dirtyCleanCount} resets`} tone="text-purple-300" />
      <Kpi label="Agent ROI" value={cost ? `${(prot / cost).toFixed(1)}×` : "—"} sub={`${formatIdrShort(cost)} → ${formatIdrShort(prot)}`} tone="text-zinc-100" />
    </div>
  );
}
