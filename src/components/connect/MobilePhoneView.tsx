"use client";

import { useState } from "react";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Footprints,
  Gift,
  Receipt,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UtensilsCrossed,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { formatIdr } from "@/lib/economics";
import {
  COPILOT_ENGINE_LABEL,
  computeVoucherAmountIdr,
  formatCompletionVerb,
  getRequestKindMeta,
  isOpenServiceStatus,
} from "@/lib/connect/planner";
import {
  CONNECT_CONSTANTS,
  type CommandResult,
  type ConnectCommandPayload,
  type ConnectRoomView,
  type ConnectionState,
  type JoinableRole,
  type RequestKind,
  type VoucherPercent,
} from "@/lib/connect/types";
import { formatElapsedCompact } from "./ConnectFloorAdapter";

interface Props {
  view: ConnectRoomView;
  connectionState: ConnectionState;
  nowMs: number;
  isVirtualFrame?: boolean;
  virtualRole?: JoinableRole;
  onChangeVirtualRole?: (role: JoinableRole) => void;
  onSendCommand: (
    payload: ConnectCommandPayload,
    expectedVersion?: number,
  ) => Promise<CommandResult>;
  onRetryConnection?: () => void;
  onLeave?: () => void;
}

const PRESET_REQUESTS: { kind: RequestKind; label: string; sub: string }[] = [
  { kind: "late_order", label: "Where's my order?", sub: "Check kitchen status & priority" },
  { kind: "bill", label: "Request the bill", sub: "Bring table check (no real charge)" },
  { kind: "assistance", label: "Call waiter", sub: "Routine table assistance" },
  { kind: "missing_item", label: "Missing item", sub: "Report an item missing from order" },
];

export default function MobilePhoneView({
  view,
  connectionState,
  nowMs,
  isVirtualFrame = false,
  virtualRole,
  onChangeVirtualRole,
  onSendCommand,
  onRetryConnection,
  onLeave,
}: Props) {
  const [sendingKind, setSendingKind] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [voucherPctDrafts, setVoucherPctDrafts] = useState<Record<string, VoucherPercent>>({});

  const role = view.viewer.role;
  const isOffline = connectionState === "reconnecting" || connectionState === "offline";

  const runAction = async (
    key: string,
    payload: ConnectCommandPayload,
    expectedVersion?: number,
  ) => {
    if (sendingKind || isOffline) return;
    setSendingKind(key);
    setFeedbackError(null);
    try {
      const res = await onSendCommand(payload, expectedVersion);
      if (!res.ok && res.code !== "DUPLICATE") {
        setFeedbackError(res.message ?? "Action could not be completed.");
      }
    } finally {
      setSendingKind(null);
    }
  };

  const connectionBadge = (() => {
    if (connectionState === "local_demo") {
      return { text: "Single-device demo", tone: "bg-[#EFECE7] text-[#262321] border-[#DFDAD2]" };
    }
    if (connectionState === "paired") {
      return { text: "Paired device", tone: "bg-emerald-50 text-emerald-800 border-emerald-300" };
    }
    if (connectionState === "reconnecting" || connectionState === "offline") {
      return { text: "Reconnecting", tone: "bg-amber-50 text-amber-900 border-amber-300" };
    }
    return { text: "Connecting", tone: "bg-[#EFECE7] text-[#4E4844] border-[#DFDAD2]" };
  })();

  const roleBadgeLabel =
    role === "customer"
      ? view.customerTable
        ? `${view.customerTable.name} · Customer`
        : "Customer"
      : role === "waiter"
        ? view.viewer.label
        : "Manager";

  return (
    <div
      className={
        isVirtualFrame
          ? "flex flex-col overflow-hidden rounded-[26px] border-2 border-[#18181B] bg-[#F6F6F4] shadow-[0_10px_28px_rgba(24,23,22,0.12)]"
          : "mx-auto flex min-h-screen max-w-md flex-col bg-[#F6F6F4] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      }
    >
      {/* Top Status Strip */}
      <div className="border-b border-[#DFDAD2] bg-white px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Smartphone className="h-4 w-4 shrink-0 text-[#EA580C]" />
            <span className="truncate font-display text-sm font-bold text-[#18181B]">
              {roleBadgeLabel}
            </span>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${connectionBadge.tone}`}
          >
            {isOffline ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            {connectionBadge.text}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-[#6E6761]">
          <span>Simulated restaurant · No real orders or payments</span>
          {onLeave && !isVirtualFrame && (
            <button
              type="button"
              onClick={onLeave}
              className="font-semibold text-[#4E4844] underline hover:text-[#18181B]"
            >
              Leave
            </button>
          )}
        </div>

        {/* One-screen Virtual Phone Role Switcher (never resets room or leaks data) */}
        {isVirtualFrame && virtualRole && onChangeVirtualRole && (
          <div
            className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-1"
            role="tablist"
            aria-label="Preview phone role"
          >
            {(
              [
                { id: "customer", label: "Customer" },
                { id: "waiter", label: "Waiter" },
                { id: "manager", label: "Manager" },
              ] as const
            ).map((tab) => {
              const active = virtualRole === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeVirtualRole(tab.id)}
                  className={`min-h-[36px] rounded-lg px-2 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
                    active
                      ? "bg-[#18181B] text-white"
                      : "text-[#4E4844] hover:text-[#18181B]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Reconnecting Banner */}
      {isOffline && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900"
        >
          <span>Connection lost — showing last confirmed state. Actions paused until synced.</span>
          {onRetryConnection && (
            <button
              type="button"
              onClick={onRetryConnection}
              className="shrink-0 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-950"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {feedbackError && (
        <div
          role="alert"
          className="mx-3 mt-3 flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
        >
          <span className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {feedbackError}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            aria-label="Dismiss error"
            className="text-red-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ROLE BODY */}
      <div className="flex-1 space-y-3 p-3.5">
        {/* ==================== CUSTOMER VIEW ==================== */}
        {role === "customer" && view.customerTable && (
          <>
            {/* Table Context Card */}
            <div className="rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#EA580C]">
                    You’re at {view.customerTable.name}
                  </div>
                  <div className="mt-0.5 text-xs text-[#4E4844]">
                    Zone {view.customerTable.zone} · {view.customerTable.guests} guests
                    {view.customerTable.seededWaitMinutes !== null
                      ? ` · ${view.customerTable.seededWaitMinutes}m waiting (${view.customerTable.seededTag.toLowerCase()})`
                      : view.customerTable.billIdr !== null
                        ? ` · Simulated bill ${formatIdr(view.customerTable.billIdr)}`
                        : ""}
                  </div>
                </div>
                <span className="rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-0.5 text-[10px] font-semibold text-[#6E6761]">
                  {view.customerTable.seededTag}
                </span>
              </div>
            </div>

            {/* Active / Recent Requests for THIS Table ONLY */}
            {view.customerRequests.map((req) => {
              const isOpen = isOpenServiceStatus(req.serviceStatus);
              const statusTitle = (() => {
                switch (req.serviceStatus) {
                  case "needs_assignment":
                    return "Request received — assigning a waiter";
                  case "assigned":
                    return `Request received · Assigned to ${req.assignedStaffName ?? "staff"}`;
                  case "on_the_way":
                    return `${req.assignedStaffName ?? "Waiter"} is on the way`;
                  case "awaiting_customer":
                    return `${formatCompletionVerb(req.completionAction)} — did everything arrive?`;
                  case "resolved":
                    return "Resolved — thank you for confirming";
                  case "cancelled":
                    return "Request cancelled";
                }
              })();

              const badgeStyle =
                req.serviceStatus === "resolved"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : req.serviceStatus === "on_the_way" || req.serviceStatus === "awaiting_customer"
                    ? "border-[#EA580C]/40 bg-[#FFF4EC] text-[#9A3412]"
                    : req.serviceStatus === "cancelled"
                      ? "border-[#DFDAD2] bg-[#F6F6F4] text-[#6E6761]"
                      : "border-[#DFDAD2] bg-white text-[#18181B]";

              return (
                <div key={req.id} className={`rounded-2xl border p-3.5 ${badgeStyle}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10.5px] font-bold opacity-75">
                          {req.id}
                        </span>
                        <span className="text-xs font-bold">{req.kindLabel}</span>
                      </div>
                      <p className="mt-1 text-sm font-bold leading-snug">{statusTitle}</p>
                    </div>
                    {isOpen && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#18181B]">
                        <Clock className="h-3 w-3" />
                        {formatElapsedCompact(req.createdAtMs, nowMs)}
                      </span>
                    )}
                  </div>

                  {/* Distinct Assigned vs On the way Progress Bar */}
                  {req.serviceStatus !== "cancelled" && (
                    <div className="mt-2.5 grid grid-cols-3 gap-1 text-center text-[10px] font-semibold">
                      <div className="rounded-lg bg-white/90 px-1.5 py-1 text-[#18181B]">
                        1. Assigned
                      </div>
                      <div
                        className={`rounded-lg px-1.5 py-1 ${
                          req.serviceStatus === "on_the_way" ||
                          req.serviceStatus === "awaiting_customer" ||
                          req.serviceStatus === "resolved"
                            ? "bg-[#18181B] text-white"
                            : "bg-white/50 text-[#6E6761]"
                        }`}
                      >
                        2. On the way
                      </div>
                      <div
                        className={`rounded-lg px-1.5 py-1 ${
                          req.serviceStatus === "resolved"
                            ? "bg-emerald-700 text-white"
                            : req.serviceStatus === "awaiting_customer"
                              ? "bg-[#EA580C] text-white"
                              : "bg-white/50 text-[#6E6761]"
                        }`}
                      >
                        3. Confirmed
                      </div>
                    </div>
                  )}

                  {/* Approved Offer Card (ONLY visible after explicit manager approval!) */}
                  {req.approvedOffer && (
                    <div className="mt-2.5 rounded-xl border border-emerald-300 bg-emerald-50 p-2.5 text-emerald-950">
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <Gift className="h-4 w-4 text-emerald-700" />
                        <span>Manager approved a courtesy offer</span>
                      </div>
                      <p className="mt-0.5 text-xs font-semibold">
                        {req.approvedOffer.text}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-emerald-800">
                        Simulated demo voucher · No real discount or charge issued
                      </p>
                    </div>
                  )}

                  {/* Customer Confirmation Buttons (only after waiter marks done) */}
                  {req.serviceStatus === "awaiting_customer" && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={Boolean(sendingKind) || isOffline}
                        onClick={() =>
                          void runAction(`confirm_${req.id}`, {
                            type: "CUSTOMER_CONFIRM",
                            requestId: req.id,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>All good</span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          Boolean(sendingKind) ||
                          isOffline ||
                          req.reopenCount >= CONNECT_CONSTANTS.maxFollowUpReopens
                        }
                        onClick={() =>
                          void runAction(`help_${req.id}`, {
                            type: "CUSTOMER_NEEDS_HELP",
                            requestId: req.id,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] transition-colors hover:bg-[#EFECE7] disabled:opacity-50"
                      >
                        <span>
                          {req.reopenCount >= CONNECT_CONSTANTS.maxFollowUpReopens
                            ? "Follow-up sent"
                            : "Still need help"}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Cancel before waiter acceptance */}
                  {(req.serviceStatus === "assigned" ||
                    req.serviceStatus === "needs_assignment") && (
                    <button
                      type="button"
                      disabled={Boolean(sendingKind) || isOffline}
                      onClick={() =>
                        void runAction(`cancel_${req.id}`, {
                          type: "CANCEL_REQUEST",
                          requestId: req.id,
                        })
                      }
                      className="mt-2.5 w-full min-h-[40px] rounded-xl border border-[#DFDAD2] bg-white px-3 py-1.5 text-xs font-semibold text-[#4E4844] hover:border-[#6E6761] hover:text-[#18181B]"
                    >
                      Cancel request
                    </button>
                  )}
                </div>
              );
            })}

            {/* Dominant Preset Request Actions */}
            <div className="space-y-2 rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6761]">
                Send a table request
              </div>
              {PRESET_REQUESTS.sort((a, b) =>
                a.kind === view.customerTable?.recommendedRequest
                  ? -1
                  : b.kind === view.customerTable?.recommendedRequest
                    ? 1
                    : 0,
              ).map((preset) => {
                const isRecommended = preset.kind === view.customerTable?.recommendedRequest;
                const openSameKind = view.customerRequests.find(
                  (r) => r.kind === preset.kind && isOpenServiceStatus(r.serviceStatus),
                );
                const isSending = sendingKind === `req_${preset.kind}`;
                return (
                  <button
                    key={preset.kind}
                    type="button"
                    disabled={Boolean(sendingKind) || isOffline || Boolean(openSameKind)}
                    onClick={() =>
                      void runAction(`req_${preset.kind}`, {
                        type: "CREATE_REQUEST",
                        kind: preset.kind,
                        tableId: view.customerTable?.id,
                      })
                    }
                    className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B] disabled:cursor-not-allowed disabled:opacity-60 ${
                      isRecommended
                        ? "bg-[#EA580C] text-white hover:bg-[#C2410C]"
                        : "border border-[#DFDAD2] bg-[#F6F6F4] text-[#18181B] hover:border-[#6E6761]"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold leading-tight">
                        {isSending
                          ? "Sending…"
                          : openSameKind
                            ? `${preset.label} (Active)`
                            : preset.label}
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          isRecommended ? "text-white/90" : "text-[#6E6761]"
                        }`}
                      >
                        {preset.sub}
                      </div>
                    </div>
                    {preset.kind === "bill" ? (
                      <Receipt className="h-4 w-4 shrink-0" />
                    ) : preset.kind === "late_order" ? (
                      <UtensilsCrossed className="h-4 w-4 shrink-0" />
                    ) : (
                      <Bell className="h-4 w-4 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* ==================== WAITER VIEW ==================== */}
        {role === "waiter" && (
          <>
            <div className="rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#EA580C]">
                    Assigned Waiter Queue
                  </div>
                  <div className="mt-0.5 text-xs text-[#4E4844]">
                    {view.waiterTasks.filter((t) => isOpenServiceStatus(t.serviceStatus)).length} open{" "}
                    {view.waiterTasks.filter((t) => isOpenServiceStatus(t.serviceStatus)).length === 1
                      ? "task"
                      : "tasks"}{" "}
                    assigned to you
                  </div>
                </div>
                <UserCheck className="h-5 w-5 text-[#18181B]" />
              </div>
            </div>

            {view.waiterTasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DFDAD2] bg-white p-5 text-center text-xs text-[#4E4844]">
                No tasks assigned to you yet. Tap a guest request or use{" "}
                <strong className="text-[#18181B]">Create sample guest request</strong> on the host
                screen.
              </div>
            ) : (
              view.waiterTasks.map((task) => {
                const kindMeta = getRequestKindMeta(task.kind);
                return (
                  <div
                    key={task.id}
                    className={`rounded-2xl border bg-white p-3.5 ${
                      task.urgency === "urgent" && isOpenServiceStatus(task.serviceStatus)
                        ? "border-red-300"
                        : "border-[#DFDAD2]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-display text-sm font-bold text-[#18181B]">
                            {task.tableName} · Zone {task.zone}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              task.urgency === "urgent"
                                ? "bg-red-50 text-red-700"
                                : "bg-[#EFECE7] text-[#4E4844]"
                            }`}
                          >
                            {task.urgency}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-[#262321]">
                          {task.id} · {task.kindLabel}
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#6E6761]">
                        {formatElapsedCompact(task.createdAtMs, nowMs)}
                      </span>
                    </div>

                    <p className="mt-2 rounded-xl bg-[#F6F6F4] p-2 text-[11.5px] leading-snug text-[#4E4844]">
                      {task.assignmentReason}
                    </p>

                    {task.priorAttemptNote && (
                      <p className="mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
                        {task.priorAttemptNote}
                      </p>
                    )}

                    <div className="mt-3">
                      {task.serviceStatus === "assigned" && (
                        <button
                          type="button"
                          disabled={Boolean(sendingKind) || isOffline}
                          onClick={() =>
                            void runAction(
                              `accept_${task.id}`,
                              { type: "WAITER_ACCEPT", requestId: task.id },
                              task.serviceVersion,
                            )
                          }
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#C2410C] disabled:opacity-50"
                        >
                          <Footprints className="h-4 w-4" />
                          <span>On my way</span>
                        </button>
                      )}

                      {task.serviceStatus === "on_the_way" && (
                        <button
                          type="button"
                          disabled={Boolean(sendingKind) || isOffline}
                          onClick={() =>
                            void runAction(
                              `complete_${task.id}`,
                              { type: "WAITER_COMPLETE", requestId: task.id },
                              task.serviceVersion,
                            )
                          }
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#18181B] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#EA580C] disabled:opacity-50"
                        >
                          <Check className="h-4 w-4" />
                          <span>{kindMeta.completionLabel}</span>
                        </button>
                      )}

                      {task.serviceStatus === "awaiting_customer" && (
                        <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-center text-xs font-semibold text-[#4E4844]">
                          Marked done — waiting for guest confirmation
                        </div>
                      )}

                      {task.serviceStatus === "resolved" && (
                        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-800">
                          Confirmed by guest
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {/* ==================== MANAGER VIEW ==================== */}
        {role === "manager" && (
          <>
            <div className="rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#EA580C]">
                    Manager Recovery Approvals
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#4E4844]">
                    {COPILOT_ENGINE_LABEL}
                  </div>
                </div>
                <ShieldCheck className="h-5 w-5 text-[#18181B]" />
              </div>
            </div>

            {view.requests.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DFDAD2] bg-white p-5 text-center text-xs text-[#4E4844]">
                No guest incidents yet. Send a late-order request from Meja 1 or tap{" "}
                <strong className="text-[#18181B]">Create sample guest request</strong> on the host
                console.
              </div>
            ) : (
              view.requests.map((req) => {
                const tbl = view.tables.find((t) => t.id === req.tableId);
                const selectedPct: VoucherPercent =
                  voucherPctDrafts[req.id] ?? req.voucher.proposedPct ?? 10;
                const previewCost = tbl ? computeVoucherAmountIdr(tbl, selectedPct) : req.voucher.proposedAmountIdr;

                return (
                  <div
                    key={req.id}
                    className="space-y-2.5 rounded-2xl border border-[#DFDAD2] bg-white p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-[#18181B]">
                          {req.tableName} · {req.kindLabel}
                        </div>
                        <div className="text-[11px] text-[#6E6761]">
                          {req.id} · Service: <strong className="text-[#18181B]">{req.serviceStatus.replace(/_/g, " ")}</strong>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-[#18181B]">
                        {formatIdr(req.voucher.committedAmountIdr)}
                      </span>
                    </div>

                    <p className="rounded-xl bg-[#F6F6F4] p-2 text-[11.5px] text-[#4E4844]">
                      {req.assignmentReason}
                    </p>

                    {req.voucher.status === "pending" && (
                      <div className="space-y-2 rounded-xl border border-[#EA580C]/40 bg-[#FFF4EC]/60 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#9A3412]">
                            Pending recovery voucher
                          </span>
                          <span className="font-mono text-xs font-bold text-[#18181B]">
                            Est. {formatIdr(previewCost)}
                          </span>
                        </div>
                        {req.voucher.internalReason && (
                          <p className="text-[11px] text-[#4E4844]">{req.voucher.internalReason}</p>
                        )}
                        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Voucher percentage">
                          {CONNECT_CONSTANTS.voucherChoices.map((pct) => {
                            const active = selectedPct === pct;
                            const amt = tbl ? computeVoucherAmountIdr(tbl, pct) : 0;
                            return (
                              <button
                                key={pct}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setVoucherPctDrafts((prev) => ({ ...prev, [req.id]: pct }))
                                }
                                className={`min-h-[44px] rounded-xl border px-2 py-1.5 text-center transition-colors ${
                                  active
                                    ? "border-[#18181B] bg-[#18181B] text-white"
                                    : "border-[#DFDAD2] bg-white text-[#18181B]"
                                }`}
                              >
                                <div className="text-xs font-bold">{pct}%</div>
                                <div className="font-mono text-[10px] opacity-80">
                                  {formatIdr(amt)}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            disabled={Boolean(sendingKind) || isOffline}
                            onClick={() =>
                              void runAction(
                                `approve_${req.id}`,
                                {
                                  type: "MANAGER_DECIDE_VOUCHER",
                                  requestId: req.id,
                                  decision: "approve",
                                  pct: selectedPct,
                                },
                                req.voucher.version,
                              )
                            }
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#EA580C] px-3 py-2 text-xs font-bold text-white hover:bg-[#C2410C] disabled:opacity-50"
                          >
                            Approve {selectedPct}%
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(sendingKind) || isOffline}
                            onClick={() =>
                              void runAction(
                                `reject_${req.id}`,
                                {
                                  type: "MANAGER_DECIDE_VOUCHER",
                                  requestId: req.id,
                                  decision: "reject",
                                },
                                req.voucher.version,
                              )
                            }
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] hover:bg-[#EFECE7] disabled:opacity-50"
                          >
                            Reject (Rp0)
                          </button>
                        </div>
                      </div>
                    )}

                    {req.voucher.status === "approved" && (
                      <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                        Approved {req.voucher.approvedPct}% ({formatIdr(req.voucher.committedAmountIdr)} committed)
                      </div>
                    )}

                    {req.voucher.status === "rejected" && (
                      <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs font-semibold text-[#4E4844]">
                        Voucher rejected (Rp0 committed) — service remains active
                      </div>
                    )}

                    {req.voucher.status === "void" && (
                      <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs text-[#6E6761]">
                        Offer voided: {req.voucher.voidReason}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </div>
  );
}
