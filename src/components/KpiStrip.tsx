"use client";

import { useFloorStore } from "@/store/useFloorStore";
import { formatClock, formatIdrShort } from "@/lib/economics";
import { formatMinutes } from "@/lib/timing";

// Four plain-language numbers. Colour only says good (green) or bad
// (red/amber); a number with nothing measured yet stays grey.
function Kpi({ label, value, sub, tone = "text-zinc-900" }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="panel !rounded-xl px-3.5 py-2.5">
      <div className="truncate text-xs font-medium text-zinc-500">{label}</div>
      <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums tracking-tight ${tone}`}>{value}</div>
      <div className="line-clamp-2 text-[11px] leading-snug text-zinc-500 lg:truncate" title={sub}>
        {sub}
      </div>
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function KpiStrip() {
  const k = useFloorStore((s) => s.kpis);
  const ledger = useFloorStore((s) => s.ledger);
  const settings = useFloorStore((s) => s.settings);
  const source = useFloorStore((s) => s.source);
  const allTurns = useFloorStore((s) => s.turns);

  const sla = k.slaTotal ? Math.round((k.slaMet / k.slaTotal) * 100) : null;
  const cost = ledger.reduce((a, l) => a + l.costIdr, 0);
  const prot = ledger.reduce((a, l) => a + l.protectedIdr, 0);
  // Camera: completed visits measured from the video (this source only).
  const turns = source === "sim" ? [] : allTurns.filter((t) => t.source === source);
  const dine = turns.filter((t) => t.served).map((t) => t.diningSec * 1000);
  const avgDine = dine.length ? dine.reduce((a, b) => a + b, 0) / dine.length : 0;

  const served =
    source === "sim"
      ? plural(k.turns, "table") + " served"
      : `${plural(k.turns, "table")} served · estimated from avg bill${dine.length ? ` · avg meal ${formatClock(avgDine)}` : ""}`;

  return (
    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      <Kpi label="Revenue this session" value={formatIdrShort(k.revenueIdr)} sub={served} />
      <Kpi
        label="Lost to walk-outs"
        value={formatIdrShort(k.lostRevenueIdr)}
        sub={k.walkaways ? `${plural(k.walkaways, "group")} left without a table` : "Nobody has left without a table"}
        tone={k.lostRevenueIdr > 0 ? "text-red-700" : "text-zinc-900"}
      />
      <Kpi
        label="Served on time"
        value={sla === null ? "—" : `${sla}%`}
        sub={
          k.slaTotal
            ? `${k.slaMet} of ${k.slaTotal} tables got food within ${formatMinutes(settings.slaSeconds * 1000)}`
            : `Target: food within ${formatMinutes(settings.slaSeconds * 1000)}`
        }
        tone={sla === null ? "text-zinc-400" : sla >= 85 ? "text-emerald-700" : "text-amber-700"}
      />
      <Kpi
        label="Saved by the AI agent"
        value={ledger.length ? formatIdrShort(prot) : "—"}
        sub={
          ledger.length
            ? `${plural(ledger.length, "action")}${cost ? ` · cost ${formatIdrShort(cost)}` : " · no cost"}`
            : "Run the AI agent below to see savings"
        }
        tone={ledger.length ? (prot > cost ? "text-emerald-700" : "text-zinc-900") : "text-zinc-400"}
      />
    </div>
  );
}
