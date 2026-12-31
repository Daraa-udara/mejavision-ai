"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Info,
  Send,
  Users,
  X,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import {
  formatTableDiagnosis,
  getPrimaryManualEvent,
  TABLE_ACTION_META,
} from "@/lib/dashboard/uxHelpers";
import { formatClock, formatIdr } from "@/lib/economics";
import { activeTimerMs } from "@/lib/stateMachine";
import { STATUS_META } from "@/lib/status";
import type { ManualEvent, TableState } from "@/lib/types";
import { sendCommand, useFloorStore } from "@/store/useFloorStore";

interface TableDetailProps {
  table: TableState;
  onClose: () => void;
  onAskAi: (table: TableState, diagnosis: string) => void;
  /** When true, renders as an accessible dialog sheet for mobile/tablet. */
  asSheet?: boolean;
}

export default function TableDetailCard({
  table,
  onClose,
  onAskAi,
  asSheet = false,
}: TableDetailProps) {
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const source = useFloorStore((s) => s.source);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const alerts = useFloorStore((s) => s.alerts);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setFeedback(null);
    setSubmitting(false);
  }, [table.id]);

  useEffect(() => {
    if (!asSheet) return;
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [asSheet, onClose]);

  const meta = STATUS_META[table.status];
  const timerMs = activeTimerMs(table, clock);
  const diag = formatTableDiagnosis(table, clock, settings, queueDepth, source);
  const primaryEvent = getPrimaryManualEvent(table.status);
  const primaryAction = TABLE_ACTION_META[primaryEvent];

  const openAlert = alerts.find(
    (a) => a.tableId === table.id && (a.status === "open" || a.status === "dispatched"),
  );

  const runManualAction = (event: ManualEvent) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      sendCommand({ kind: "table", tableId: table.id, event, actor: "manager" });
      setFeedback(TABLE_ACTION_META[event].completedFeedback(table.name));
    } finally {
      setTimeout(() => setSubmitting(false), 260);
    }
  };

  const runDispatchAlert = () => {
    if (!openAlert || openAlert.status === "dispatched" || submitting) return;
    setSubmitting(true);
    try {
      floorEngine.alertAction(openAlert.id, "dispatch");
      setFeedback(`Staff task sent for ${table.name}. Visible in Staff Queue.`);
    } finally {
      setTimeout(() => setSubmitting(false), 260);
    }
  };

  const content = (
    <div className="rounded-xl border border-[#18181B]/20 bg-white p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: meta.hex }} aria-hidden />
            <h3 className="font-display text-sm font-bold text-[#18181B]">{table.name}</h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.bgLight} ${meta.textLight}`}
            >
              {meta.label}
            </span>
            <span className="text-[11px] text-zinc-500">
              Zone {table.zone} · {table.seats} seats
            </span>
          </div>
          <p className="mt-1.5 text-xs font-medium leading-relaxed text-zinc-900">{diag.diagnosis}</p>
        </div>

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={`Close ${table.name} details`}
          className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Live stats strip */}
      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-zinc-200 bg-[#F6F6F4] p-2 text-[11px]">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">Timer</div>
          <div className="mt-0.5 flex items-center gap-1 font-mono font-bold tabular-nums text-zinc-900">
            <Clock className="h-3 w-3 text-zinc-500" />
            {formatClock(timerMs)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">Seated</div>
          <div className="mt-0.5 flex items-center gap-1 font-semibold tabular-nums text-zinc-900">
            <Users className="h-3 w-3 text-zinc-500" />
            {table.guests}/{table.seats}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">
            {source === "sim" ? "Sim Bill" : table.posEstimated ? "Est. Bill" : "POS Bill"}
          </div>
          <div className="mt-0.5 font-mono font-bold tabular-nums text-zinc-900">
            {table.posBillIdr > 0 ? formatIdr(table.posBillIdr) : "—"}
          </div>
        </div>
      </div>

      {/* Active badges (kitchen priority, voucher, upsell, VIP) */}
      {(table.kitchenPriority !== "normal" || table.voucher || table.softUpsell || table.vipExempt) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {table.kitchenPriority !== "normal" && (
            <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 ring-1 ring-orange-200">
              Kitchen priority: {table.kitchenPriority}
            </span>
          )}
          {table.voucher && (
            <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
              Recovery voucher: {table.voucher.pct}% (cap {formatIdr(table.voucher.maxIdr)})
            </span>
          )}
          {table.softUpsell && (
            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              Upsell sent: {table.softUpsell.offer}
            </span>
          )}
          {table.vipExempt && (
            <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-700 ring-1 ring-zinc-300">
              VIP exempt
            </span>
          )}
        </div>
      )}

      {/* Provenance / uncertainty disclosure */}
      {diag.uncertaintyNote && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-zinc-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span>{diag.uncertaintyNote}</span>
        </p>
      )}

      {/* Real staff dispatch (ONLY available when an active camera SLA alert supports dispatch) */}
      {openAlert && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50/70 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-red-900">
              <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
              {openAlert.status === "dispatched"
                ? "Staff task sent to floor runner"
                : openAlert.kind === "WAIT_SLA"
                  ? "Service target exceeded"
                  : "Cleanup target exceeded"}
            </div>
            {openAlert.status === "dispatched" ? (
              <Link
                href="/staff"
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                View in Staff Queue
              </Link>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={runDispatchAlert}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#EA580C] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Send staff
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-red-800/90">
            {openAlert.status === "dispatched"
              ? "A task is open in Staff Queue. Wait for staff completion or mark the status manually below."
              : "Creates an actionable task in Staff Queue for the nearest runner without changing table state yet."}
          </p>
        </div>
      )}

      {/* Clear manual status override section */}
      <div className="mt-3 space-y-2 border-t border-zinc-200 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            Manual status update
          </span>
          <span className="text-[10.5px] text-zinc-500">Records status now · does not send staff</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => runManualAction(primaryEvent)}
            className={`min-h-[40px] flex-1 justify-center text-xs ${
              table.status === "URGENT" ? "btn-danger" : "btn-primary"
            }`}
          >
            {primaryAction.label}
          </button>

          <button
            type="button"
            onClick={() => onAskAi(table, diag.diagnosis)}
            className="btn-ghost min-h-[40px] px-3 text-xs"
          >
            <Bot className="h-3.5 w-3.5 text-[#EA580C]" />
            Ask AI
          </button>
        </div>

        <p className="text-[11px] text-zinc-600">{primaryAction.consequence}</p>
      </div>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>{feedback}</span>
        </div>
      )}
    </div>
  );

  if (!asSheet) return content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-2 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${table.name} details`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[86vh] overflow-y-auto">{content}</div>
    </div>
  );
}
