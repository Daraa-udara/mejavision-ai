"use client";

import { memo } from "react";
import { ChefHat, Ticket, Users, Utensils } from "lucide-react";
import { useStore } from "@/lib/store";
import { STATUS_META } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import { floorEngine } from "@/lib/floorEngine";
import type { ManualEvent, TableState } from "@/lib/types";

const NEXT: Partial<Record<TableState["status"], { ev: ManualEvent; label: string }>> = {
  AVAILABLE: { ev: "seat", label: "Seat" },
  WAITING: { ev: "serve", label: "Serve" },
  URGENT: { ev: "serve", label: "Serve now" },
  DINING: { ev: "leave", label: "Guests left" },
  DIRTY: { ev: "clean", label: "Cleaned" },
};

const TableCard = memo(function TableCard({ t, clock, slaMs }: { t: TableState; clock: number; slaMs: number }) {
  const m = STATUS_META[t.status];
  const ms = activeTimerMs(t, clock);
  const waiting = t.status === "WAITING" || t.status === "URGENT";
  const pct = waiting ? Math.min(100, (ms / slaMs) * 100) : 0;
  const next = NEXT[t.status];
  return (
    <div className={`fade-up relative rounded-lg border ${m.border} ${m.bg} p-2.5 ${t.status === "URGENT" ? "urgent-pulse" : ""}`}>
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold text-zinc-100">{t.name}</div>
        <span className={`chip ${m.text} bg-zinc-950/60`}>
          <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
          {m.label}
        </span>
      </div>
      <div className="mt-1 flex items-end justify-between">
        <div className={`font-mono text-xl font-semibold tabular-nums ${m.text}`}>{formatClock(ms)}</div>
        <div className="text-right text-[10px] leading-tight text-zinc-400">
          <div>Zone {t.zone}</div>
          <div className="flex items-center justify-end gap-1">
            <Users className="h-3 w-3" />
            {t.guests || "-"}/{t.seats}
          </div>
        </div>
      </div>
      {waiting && (
        <div className="mt-1.5 h-1 overflow-hidden rounded bg-zinc-800">
          <div className={`h-full ${t.status === "URGENT" ? "bg-rose-500" : "bg-amber-400"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="mt-1.5 flex min-h-[18px] flex-wrap gap-1">
        {t.kitchenPriority !== "normal" && (
          <span className="chip bg-orange-500/15 text-orange-300"><ChefHat className="h-3 w-3" />{t.kitchenPriority}</span>
        )}
        {t.voucher && <span className="chip bg-fuchsia-500/15 text-fuchsia-300"><Ticket className="h-3 w-3" />{t.voucher.pct}%</span>}
        {t.lastObs?.tablewareLabels.slice(0, 3).map((l) => (
          <span key={l} className="chip bg-zinc-800 text-zinc-400"><Utensils className="h-2.5 w-2.5" />{l}</span>
        ))}
      </div>
      {next && (
        <button
          className="mt-1.5 w-full rounded-md border border-zinc-700/80 bg-zinc-950/50 py-1 text-[11px] text-zinc-300 hover:border-zinc-500 hover:text-white"
          onClick={() => floorEngine.tableEvent(t.id, next.ev, "manager")}
          title="Manual override (logged to the audit trail)"
        >
          {next.label}
        </button>
      )}
    </div>
  );
});

export default function FloorTelemetry() {
  const tables = useStore((s) => s.tables);
  const clock = useStore((s) => s.clock);
  const sla = useStore((s) => s.settings.slaSeconds);
  const source = useStore((s) => s.source);

  return (
    <section className="panel p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="panel-title">Live Floor Telemetry</h2>
        <div className="flex gap-2 text-[10px] text-zinc-500">
          {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className={`h-2 w-2 rounded-full ${STATUS_META[k].dot}`} />
              {STATUS_META[k].label}
            </span>
          ))}
        </div>
      </div>
      {tables.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-700 p-6 text-center text-sm text-zinc-500">
          {source === "sim" ? "No tables." : "No table zones locked yet — run Auto-Scan or draw zones on the video."}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {tables.map((t) => (
            <TableCard key={t.id} t={t} clock={clock} slaMs={sla * 1000} />
          ))}
        </div>
      )}
    </section>
  );
}
