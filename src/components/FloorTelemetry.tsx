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
import { guestsNow } from "@/lib/tableSnapshot";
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
  compact = false,
}: {
  t: TableState;
  clock: number;
  settings: Settings;
  queueDepth: number;
  compact?: boolean;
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
  const hasTags =
    t.kitchenPriority !== "normal" ||
    Boolean(t.voucher) ||
    Boolean(t.lastObs?.tablewareLabels.length);

  return (
    <div
      className={`fade-up relative flex flex-col justify-between rounded-xl border transition-shadow hover:shadow-md ${
        compact ? "p-2" : "p-3"
      } ${
        isUrgent
          ? "urgent-pulse border-red-600/80 bg-red-50/90"
          : isLowYield
            ? "border-violet-500/65 bg-violet-50/80"
            : "border-black/[0.08] bg-white"
      }`}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className={`whitespace-nowrap font-display font-bold text-zinc-900 ${compact ? "text-[11.5px]" : "text-xs"}`}>
            {t.name}
          </div>
          <span
            className={`chip border ${compact ? "!px-1.5 !py-0.5 !text-[9px]" : ""} ${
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

        <div className={`flex items-end justify-between gap-1 ${compact ? "mt-1" : "mt-1.5"}`}>
          <div>
            <div
              className={`font-mono font-bold tabular-nums tracking-tight ${compact ? "text-[15px] leading-tight" : "text-lg"}`}
              style={{ color: m.hex }}
            >
              {isLowYield ? `${dwellMins}m` : formatClock(ms)}
            </div>
            {waiting && (
              <div className="font-mono text-[9.5px] font-semibold text-zinc-600">
                SLA {formatMinutes(slaMs)}
              </div>
            )}
            {overdue && (
              <div className="text-[9.5px] font-bold text-red-700">Reset overdue ({">"}{LIMITS.resetTargetMinutes}m)</div>
            )}
            {t.posBillIdr > 0 && (
              <div className="font-mono text-[9.5px] font-semibold text-zinc-600">
                POS {t.posEstimated && <span title="No till connected: guests × average check">est. </span>}
                {formatIdrShort(t.posBillIdr)}
              </div>
            )}
          </div>
          <div className="text-right text-[9.5px] leading-tight text-zinc-500">
            <div className="font-semibold text-zinc-700">Zone {t.zone}</div>
            <div className="mt-0.5 flex items-center justify-end gap-1 font-mono">
              <Users className="h-3 w-3 text-zinc-400" />
              {guestsNow(t) || "-"}/{t.seats}
            </div>
          </div>
        </div>

        {waiting && (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/[0.08]">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                isUrgent ? "bg-[#DC2626]" : "bg-[#F59E0B]"
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        )}

        {(hasTags || !compact) && (
          <div className={`flex flex-wrap gap-1 ${compact ? "mt-1.5" : "mt-2 min-h-[20px]"}`}>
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
            {t.lastObs?.tablewareLabels.slice(0, compact ? 2 : 3).map((l) => (
              <span key={l} className="chip border border-black/[0.06] bg-[#F6F6F4] text-zinc-600">
                <Utensils className="h-2.5 w-2.5 text-zinc-400" />
                {l}
              </span>
            ))}
          </div>
        )}
      </div>

      {next && (
        <button
          className={`w-full rounded-lg text-[10.5px] font-semibold transition-colors active:scale-[0.98] ${
            compact ? "mt-1.5 py-1" : "mt-2 py-1.5"
          } ${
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

export default function FloorTelemetry({ layout = "default" }: { layout?: "default" | "side" }) {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const source = useFloorStore((s) => s.source);
  const isSide = layout === "side";

  return (
    <section className={isSide ? "panel flex flex-col p-3.5 sm:p-4 lg:h-full" : "panel p-4"}>
      <div className={isSide ? "mb-2.5 space-y-1.5" : "mb-3 flex flex-wrap items-center justify-between gap-2"}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#10B981]" />
            <h2 className="panel-title !text-zinc-800">Live Floor Telemetry</h2>
          </div>
          <span className="chip border border-black/[0.07] bg-[#F6F6F4] font-mono text-zinc-700">
            {tables.length} tables
          </span>
        </div>
        <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[9.5px] font-medium text-zinc-600">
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
        <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-black/15 bg-[#F6F6F4] p-8 text-center text-sm text-zinc-500">
          {source === "sim"
            ? "No tables."
            : "No table zones locked yet — run Auto-Scan or draw zones on the video."}
        </div>
      ) : (
        <div
          className={
            isSide
              ? "grid flex-1 content-start grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:max-h-[780px] lg:grid-cols-2 lg:overflow-y-auto lg:pr-0.5"
              : "grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4"
          }
        >
          {tables.map((t) => (
            <TableCard
              key={t.id}
              t={t}
              clock={clock}
              settings={settings}
              queueDepth={queueDepth}
              compact={isSide}
            />
          ))}
        </div>
      )}
    </section>
  );
}
