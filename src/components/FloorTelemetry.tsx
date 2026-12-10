"use client";

import { memo } from "react";
import { AlertTriangle, ChefHat, Ticket, Users, Utensils } from "lucide-react";
import { useFloorStore, sendCommand } from "@/store/useFloorStore";
import {
  LOW_YIELD_META,
  STATUS_META,
  getDisplayStatus,
  getStatusMeta,
  tableDwellMinutes,
} from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { LIMITS, formatMinutes, isResetOverdue } from "@/lib/timing";
import { formatClock, formatIdrShort } from "@/lib/economics";
import type { ManualEvent, Settings, TableState } from "@/lib/types";

const NEXT: Partial<Record<TableState["status"], { ev: ManualEvent; label: string }>> = {
  AVAILABLE: { ev: "seat", label: "Seat Guests" },
  WAITING: { ev: "serve", label: "Serve Food" },
  URGENT: { ev: "serve", label: "Serve Now" },
  DINING: { ev: "leave", label: "Guests Left" },
  DIRTY: { ev: "clean", label: "Clean Table" },
};

const TableCard = memo(function TableCard({
  t,
  clock,
  settings,
  queueDepth,
}: {
  t: TableState;
  clock: number;
  settings: Settings;
  queueDepth: number;
}) {
  const disp = getDisplayStatus(t, clock, settings, queueDepth);
  const m = getStatusMeta(disp);
  const ms = activeTimerMs(t, clock);
  const waiting = t.status === "WAITING" || t.status === "URGENT";
  const slaMs = settings.slaSeconds * 1000;
  const pct = waiting ? Math.min(100, (ms / slaMs) * 100) : 0;
  const next = NEXT[t.status];
  const isUrgent = disp === "URGENT";
  const isLowYield = disp === "LOW_YIELD";
  const dwellMins = tableDwellMinutes(t, clock, settings);
  const overdue = isResetOverdue(t, clock);

  return (
    <div
      className={`fade-up relative rounded-xl border p-3 transition-shadow hover:shadow-md ${
        isUrgent
          ? "urgent-pulse border-red-600/80 bg-red-50/90"
          : isLowYield
            ? "border-violet-500/65 bg-violet-50/80"
            : "border-black/[0.08] bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="whitespace-nowrap font-display text-sm font-bold text-zinc-900">{t.name}</div>
        <span
          className={`chip border ${
            isUrgent
              ? "border-red-600/40 bg-red-100 text-red-800"
              : isLowYield
                ? "border-violet-500/40 bg-violet-100 text-violet-800"
                : "border-black/[0.07] bg-[#F6F6F4] text-zinc-700"
          }`}
        >
          {isUrgent ? (
            <span className="relative flex h-2.5 w-2.5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#DC2626] opacity-75" />
              <AlertTriangle className="relative h-2.5 w-2.5 text-[#DC2626]" />
            </span>
          ) : (
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.hex }} />
          )}
          {isLowYield ? "Low-Yield" : m.label}
        </span>
      </div>

      <div className="mt-1.5 flex items-end justify-between">
        <div>
          <div className="font-mono text-xl font-bold tabular-nums tracking-tight" style={{ color: m.hex }}>
            {isLowYield ? `${dwellMins}m` : formatClock(ms)}
          </div>
          {waiting && (
            <div className="font-mono text-[10px] font-semibold text-zinc-600">
              SLA {formatMinutes(slaMs)}
            </div>
          )}
          {overdue && (
            <div className="text-[10px] font-bold text-red-700">Reset overdue ({">"}{LIMITS.resetTargetMinutes} min)</div>
          )}
          {t.posBillIdr > 0 && (
            <div className="font-mono text-[10px] font-semibold text-zinc-600">
              POS {t.posEstimated && <span title="No till connected: guests × average check">est. </span>}
              {formatIdrShort(t.posBillIdr)}
            </div>
          )}
        </div>
        <div className="text-right text-[10px] leading-tight text-zinc-500">
          <div className="font-semibold text-zinc-700">Zone {t.zone}</div>
          <div className="mt-0.5 flex items-center justify-end gap-1 font-mono">
            <Users className="h-3 w-3 text-zinc-400" />
            {t.guests || "-"}/{t.seats}
          </div>
        </div>
      </div>

      {waiting && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[0.08]">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              isUrgent ? "bg-[#DC2626]" : "bg-[#F59E0B]"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      <div className="mt-2 flex min-h-[20px] flex-wrap gap-1">
        {t.kitchenPriority !== "normal" && (
          <span className="chip border border-orange-300 bg-orange-50 text-orange-800">
            <ChefHat className="h-3 w-3" />
            {t.kitchenPriority}
          </span>
        )}
        {t.voucher && (
          <span className="chip border border-fuchsia-300 bg-fuchsia-50 text-fuchsia-800">
            <Ticket className="h-3 w-3" />
            {t.voucher.pct}%
          </span>
        )}
        {t.lastObs?.tablewareLabels.slice(0, 3).map((l) => (
          <span key={l} className="chip border border-black/[0.06] bg-[#F6F6F4] text-zinc-600">
            <Utensils className="h-2.5 w-2.5 text-zinc-400" />
            {l}
          </span>
        ))}
      </div>

      {next && (
        <button
          className={`mt-2 w-full rounded-lg py-1.5 text-[11px] font-semibold transition-colors active:scale-[0.98] ${
            isUrgent
              ? "bg-[#DC2626] text-white hover:bg-red-700"
              : "border border-black/10 bg-[#F6F6F4] text-zinc-800 hover:bg-[#18181B] hover:text-white"
          }`}
          onClick={() => sendCommand({ kind: "table", tableId: t.id, event: next.ev, actor: "manager" })}
          title="Manual override (logged to the audit trail)"
        >
          {next.label}
        </button>
      )}
    </div>
  );
});

export default function FloorTelemetry() {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const source = useFloorStore((s) => s.source);

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="panel-title !text-zinc-800">Live Floor Telemetry</h2>
          <span className="chip border border-black/[0.07] bg-[#F6F6F4] font-mono text-zinc-700">
            {tables.length} tables
          </span>
        </div>
        <div className="flex flex-wrap gap-2.5 text-[10px] font-medium text-zinc-600">
          {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_META[k].hex }} />
              {STATUS_META[k].label}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: LOW_YIELD_META.hex }} />
            Low-Yield
          </span>
        </div>
      </div>

      {tables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/15 bg-[#F6F6F4] p-8 text-center text-sm text-zinc-500">
          {source === "sim"
            ? "No tables."
            : "No table zones locked yet — run Auto-Scan or draw zones on the video."}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {tables.map((t) => (
            <TableCard
              key={t.id}
              t={t}
              clock={clock}
              settings={settings}
              queueDepth={queueDepth}
            />
          ))}
        </div>
      )}
    </section>
  );
}
