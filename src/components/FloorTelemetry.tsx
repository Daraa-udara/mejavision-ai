"use client";

import { memo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChefHat, Ticket, Users, Utensils } from "lucide-react";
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
import { getPrimaryManualEvent, TABLE_ACTION_META } from "@/lib/dashboard/uxHelpers";
import type { Settings, TableState } from "@/lib/types";

const TableCard = memo(function TableCard({
  t,
  clock,
  settings,
  queueDepth,
  compact = false,
  selected = false,
  onSelect,
  onActionDone,
}: {
  t: TableState;
  clock: number;
  settings: Settings;
  queueDepth: number;
  compact?: boolean;
  selected?: boolean;
  onSelect?: (id: string) => void;
  onActionDone?: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const disp = getDisplayStatus(t, clock, settings, queueDepth);
  const m = getStatusMeta(disp);
  const ms = activeTimerMs(t, clock);
  const waiting = t.status === "WAITING" || t.status === "URGENT";
  const slaMs = settings.slaSeconds * 1000;
  const pct = waiting ? Math.min(100, (ms / slaMs) * 100) : 0;
  const primaryEvent = getPrimaryManualEvent(t.status);
  const actionMeta = TABLE_ACTION_META[primaryEvent];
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
      className={`relative flex flex-col justify-between rounded-xl border transition-colors ${
        compact ? "p-2.5" : "p-3"
      } ${
        selected
          ? "border-[#18181B] bg-white ring-2 ring-[#18181B]/15"
          : isUrgent
            ? "border-red-600/75 bg-red-50/85"
            : isLowYield
              ? "border-amber-500/65 bg-amber-50/75"
              : "border-black/[0.08] bg-white hover:border-black/25"
      }`}
    >
      <div
        role={onSelect ? "button" : undefined}
        tabIndex={onSelect ? 0 : undefined}
        aria-pressed={onSelect ? selected : undefined}
        onClick={onSelect ? () => onSelect(t.id) : undefined}
        onKeyDown={
          onSelect
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(t.id);
                }
              }
            : undefined
        }
        className={onSelect ? "cursor-pointer rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]" : undefined}
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className={`whitespace-nowrap font-display font-bold text-zinc-900 ${compact ? "text-xs" : "text-sm"}`}>
            {t.name}
          </div>
          <span
            className={`chip border ${compact ? "!px-1.5 !py-0.5 !text-[10px]" : ""} ${
              isUrgent
                ? "border-red-600/40 bg-red-100 text-red-800"
                : isLowYield
                  ? "border-amber-500/40 bg-amber-100 text-amber-900"
                  : "border-black/[0.07] bg-[#F6F6F4] text-zinc-700"
            }`}
          >
            {isUrgent ? (
              <AlertTriangle className="h-2.5 w-2.5 text-[#DC2626]" />
            ) : (
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.hex }} />
            )}
            {isLowYield ? "Low spend" : m.label}
          </span>
        </div>

        <div className={`flex items-end justify-between gap-1 ${compact ? "mt-1.5" : "mt-2"}`}>
          <div>
            <div
              className={`font-mono font-bold tabular-nums tracking-tight ${compact ? "text-[15px] leading-tight" : "text-lg"}`}
              style={{ color: m.hex }}
            >
              {isLowYield ? `${dwellMins}m` : formatClock(ms)}
            </div>
            {waiting && (
              <div className="font-mono text-[10px] font-medium text-zinc-600">
                Target {formatMinutes(slaMs)}
              </div>
            )}
            {overdue && (
              <div className="text-[10px] font-semibold text-red-700">
                Reset overdue (&gt;{LIMITS.resetTargetMinutes}m)
              </div>
            )}
            {t.posBillIdr > 0 && (
              <div className="font-mono text-[10px] font-medium tabular-nums text-zinc-600">
                {t.posEstimated ? "Est. " : "Bill "}
                {formatIdrShort(t.posBillIdr)}
              </div>
            )}
          </div>
          <div className="text-right text-[10px] leading-tight text-zinc-500">
            <div className="font-semibold text-zinc-700">Zone {t.zone}</div>
            <div className="mt-0.5 flex items-center justify-end gap-1 font-mono tabular-nums">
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
              <span className="chip border border-emerald-300 bg-emerald-50 text-emerald-800">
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

      <button
        type="button"
        disabled={busy}
        className={`w-full rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 ${
          compact ? "mt-2 min-h-[34px] py-1" : "mt-2.5 min-h-[38px] py-1.5"
        } ${
          isUrgent
            ? "bg-[#DC2626] text-white hover:bg-red-700"
            : "border border-black/12 bg-[#F6F6F4] text-zinc-800 hover:bg-[#18181B] hover:text-white"
        }`}
        onClick={(e) => {
          e.stopPropagation();
          if (busy) return;
          setBusy(true);
          sendCommand({ kind: "table", tableId: t.id, event: primaryEvent, actor: "manager" });
          onActionDone?.(actionMeta.completedFeedback(t.name));
          setTimeout(() => setBusy(false), 260);
        }}
        title={actionMeta.consequence}
      >
        {actionMeta.label}
      </button>
    </div>
  );
});

export default function FloorTelemetry({
  layout = "default",
  selectedTableId,
  onSelectTable,
  embedded = false,
}: {
  layout?: "default" | "side";
  selectedTableId?: string | null;
  onSelectTable?: (id: string) => void;
  embedded?: boolean;
}) {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const source = useFloorStore((s) => s.source);
  const [feedback, setFeedback] = useState<string | null>(null);
  const isSide = layout === "side";

  const wrapperClass = embedded
    ? "flex flex-col"
    : isSide
      ? "panel flex flex-col p-3.5 sm:p-4 lg:h-full"
      : "panel p-4";

  return (
    <section className={wrapperClass} aria-label="All tables">
      <div className="mb-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-zinc-800">
              All tables · fixed order
            </h2>
          </div>
          <span className="rounded-full border border-black/[0.07] bg-[#F6F6F4] px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-700">
            {tables.length} tables
          </span>
        </div>
        <p className="text-[11px] text-zinc-500">
          Table order stays fixed so cards never jump while you work. Buttons record manual status updates directly (they do not dispatch staff).
        </p>
        <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] font-medium text-zinc-600">
          {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_META[k].hex }} />
              {STATUS_META[k].label}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: LOW_YIELD_META.hex }} />
            Low spend
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="mb-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>{feedback}</span>
        </div>
      )}

      {tables.length === 0 ? (
        <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-black/15 bg-[#F6F6F4] p-8 text-center text-sm text-zinc-500">
          {source === "sim"
            ? "No tables configured."
            : "No table zones mapped yet — use Auto-Snap or Add Table on the camera view."}
        </div>
      ) : (
        <div
          className={
            isSide
              ? "grid flex-1 content-start grid-cols-1 gap-2 sm:grid-cols-2 lg:max-h-[600px] lg:overflow-y-auto lg:pr-0.5"
              : "grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4"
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
              selected={selectedTableId === t.id}
              onSelect={onSelectTable}
              onActionDone={(msg) => setFeedback(msg)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
