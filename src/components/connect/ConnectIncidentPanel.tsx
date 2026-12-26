"use client";

import { useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Footprints,
  PlusCircle,
  Power,
  RotateCcw,
  ShieldCheck,
  UserCheck,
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
  type ServiceRequest,
  type VoucherPercent,
} from "@/lib/connect/types";
import { formatElapsedCompact } from "./ConnectFloorAdapter";

interface Props {
  view: ConnectRoomView;
  nowMs: number;
  selectedRequestId: string | null;
  onSelectRequest: (id: string) => void;
  onSendCommand: (
    payload: ConnectCommandPayload,
    expectedVersion?: number,
  ) => Promise<CommandResult>;
  onEndSession: () => void;
}

function formatDurationMs(startMs: number, endMs: number | null): string | null {
  if (endMs === null) return null;
  const sec = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${m}m ${rem}s`;
}

export default function ConnectIncidentPanel({
  view,
  nowMs,
  selectedRequestId,
  onSelectRequest,
  onSendCommand,
  onEndSession,
}: Props) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [voucherPctDrafts, setVoucherPctDrafts] = useState<Record<string, VoucherPercent>>({});

  const focused: ServiceRequest | null =
    view.requests.find((r) => r.id === selectedRequestId) ?? view.requests[0] ?? null;

  const focusedTable = focused ? view.tables.find((t) => t.id === focused.tableId) ?? null : null;

  const hasConnectedWaiterForFocused = Boolean(
    focused?.assignedStaffId &&
      view.staff.find((s) => s.id === focused.assignedStaffId)?.connectedParticipantId,
  );

  const run = async (key: string, payload: ConnectCommandPayload, expectedVersion?: number) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await onSendCommand(payload, expectedVersion);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[#EA580C]">
            <ShieldCheck className="h-3.5 w-3.5" />
            {COPILOT_ENGINE_LABEL}
          </span>
          <h2 className="mt-0.5 font-display text-base font-bold text-[#18181B]">
            {focused ? `${focused.tableName} · ${focused.kindLabel}` : "Ready for guest request"}
          </h2>
        </div>

        {/* Sample Guest Trigger (keeps Waiter/Manager-first sessions immediately playable) */}
        <button
          type="button"
          disabled={Boolean(busyKey)}
          onClick={() => {
            const tbl = view.tables.find((t) => t.id === view.room.inviteTableId);
            void run("sample_req", {
              type: "CREATE_REQUEST",
              tableId: view.room.inviteTableId,
              kind: tbl?.recommendedRequest ?? "late_order",
              asSampleGuest: true,
            });
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-1.5 text-[11px] font-semibold text-[#18181B] hover:border-[#6E6761]"
        >
          <PlusCircle className="h-3.5 w-3.5 text-[#EA580C]" />
          <span>Create sample guest request</span>
        </button>
      </div>

      {/* Multi-request selector pills when > 1 request exists */}
      {view.requests.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {view.requests.map((r) => {
            const active = focused?.id === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectRequest(r.id)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                  active
                    ? "border-[#18181B] bg-[#18181B] text-white"
                    : "border-[#DFDAD2] bg-[#F6F6F4] text-[#4E4844]"
                }`}
              >
                {r.id} · {r.tableName}
              </button>
            );
          })}
        </div>
      )}

      {/* Empty State */}
      {!focused ? (
        <div className="rounded-xl border border-dashed border-[#DFDAD2] bg-[#F6F6F4] p-4 text-xs leading-relaxed text-[#4E4844]">
          Tap <strong className="text-[#18181B]">Where&apos;s my order?</strong> on the phone (or
          click <strong className="text-[#18181B]">Create sample guest request</strong> above) to
          watch MejaVision explain the urgency, dispatch a waiter, and draft a recovery decision.
        </div>
      ) : (
        <>
          {/* Focused Request Metadata + Evidence Explanation */}
          <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-[#18181B] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-white">
                  {focused.id}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase ${
                    focused.urgency === "urgent"
                      ? "bg-red-50 text-red-700"
                      : "bg-white text-[#4E4844]"
                  }`}
                >
                  {focused.urgency}
                </span>
                <span className="rounded-full border border-[#DFDAD2] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#4E4844]">
                  {focused.source === "paired_phone"
                    ? "Paired phone"
                    : focused.source === "virtual_phone"
                      ? "Virtual phone"
                      : "Simulated guest"}
                </span>
              </div>
              {isOpenServiceStatus(focused.serviceStatus) && (
                <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#18181B]">
                  <Clock className="h-3.5 w-3.5 text-[#EA580C]" />
                  {formatElapsedCompact(focused.createdAtMs, nowMs)}
                </span>
              )}
            </div>

            <p className="text-xs leading-relaxed text-[#262321]">{focused.assignmentReason}</p>

            {focused.priorAttemptNote && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                {focused.priorAttemptNote}
              </p>
            )}
          </div>

          {/* Service Task Status & Waiter Controls (clearly labeled when host acts for simulated waiter) */}
          {isOpenServiceStatus(focused.serviceStatus) && (
            <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#18181B]">
                  <UserCheck className="h-4 w-4 text-[#EA580C]" />
                  {focused.assignedStaffName
                    ? `Waiter task: ${focused.assignedStaffName}${
                        hasConnectedWaiterForFocused ? " (paired phone)" : " (simulated waiter)"
                      }`
                    : "Needs assignment"}
                </span>
                <span className="rounded-full bg-[#EFECE7] px-2 py-0.5 text-[10.5px] font-semibold capitalize text-[#262321]">
                  {focused.serviceStatus.replace(/_/g, " ")}
                </span>
              </div>

              {focused.serviceStatus === "needs_assignment" && (
                <div className="flex flex-wrap gap-1.5">
                  {view.staff.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void run(`assign_${s.id}`, {
                          type: "HOST_ASSIGN_WAITER",
                          requestId: focused.id,
                          staffId: s.id,
                        })
                      }
                      className="rounded-xl bg-[#EA580C] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#C2410C]"
                    >
                      Assign {s.name} (Zone {s.zone})
                    </button>
                  ))}
                </div>
              )}

              {focused.serviceStatus === "assigned" && (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void run(
                      `host_accept_${focused.id}`,
                      { type: "WAITER_ACCEPT", requestId: focused.id },
                      focused.serviceVersion,
                    )
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3 py-2 text-xs font-bold text-white hover:bg-[#EA580C] disabled:opacity-50"
                >
                  <Footprints className="h-3.5 w-3.5" />
                  <span>
                    {hasConnectedWaiterForFocused
                      ? `Host override: mark ${focused.assignedStaffName} on the way`
                      : `Simulated waiter (${focused.assignedStaffName}): On my way`}
                  </span>
                </button>
              )}

              {focused.serviceStatus === "on_the_way" && (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void run(
                      `host_complete_${focused.id}`,
                      { type: "WAITER_COMPLETE", requestId: focused.id },
                      focused.serviceVersion,
                    )
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3 py-2 text-xs font-bold text-white hover:bg-[#EA580C] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {hasConnectedWaiterForFocused
                      ? `Host override: ${getRequestKindMeta(focused.kind).completionLabel}`
                      : `Simulated waiter (${focused.assignedStaffName}): ${getRequestKindMeta(focused.kind).completionLabel}`}
                  </span>
                </button>
              )}

              {focused.serviceStatus === "awaiting_customer" && (
                <div className="rounded-lg bg-[#FFF4EC] px-2.5 py-1.5 text-[11.5px] font-medium text-[#9A3412]">
                  {formatCompletionVerb(focused.completionAction)} — waiting for customer on the
                  phone to tap <strong>All good</strong> or <strong>Still need help</strong>.
                </div>
              )}
            </div>
          )}

          {/* Separate Manager Recovery Voucher Proposal */}
          {focused.voucher.status === "pending" && focusedTable && (
            <div className="space-y-2 rounded-xl border-2 border-[#EA580C]/45 bg-[#FFF4EC]/60 p-3">
              {(() => {
                const chosenPct: VoucherPercent =
                  voucherPctDrafts[focused.id] ?? focused.voucher.proposedPct ?? 10;
                const estAmount = computeVoucherAmountIdr(focusedTable, chosenPct);
                const modified = chosenPct !== focused.voucher.proposedPct;

                return (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#EA580C]">
                          Manager Approval · Recovery Voucher
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-snug text-[#262321]">
                          {focused.voucher.internalReason}
                        </p>
                      </div>
                      <div className="shrink-0 rounded-lg border border-[#DFDAD2] bg-white px-2 py-1 text-right">
                        <div className="text-[9.5px] font-semibold uppercase text-[#6E6761]">
                          Pending est.
                        </div>
                        <div className="font-mono text-xs font-bold text-[#18181B]">
                          {formatIdr(estAmount)}
                        </div>
                      </div>
                    </div>

                    {/* 5% / 10% / 15% selector */}
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Select voucher percentage">
                      {CONNECT_CONSTANTS.voucherChoices.map((pct) => {
                        const active = chosenPct === pct;
                        const amt = computeVoucherAmountIdr(focusedTable, pct);
                        return (
                          <button
                            key={pct}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setVoucherPctDrafts((prev) => ({ ...prev, [focused.id]: pct }))
                            }
                            className={`rounded-xl border px-2 py-1.5 text-center transition-colors ${
                              active
                                ? "border-[#18181B] bg-[#18181B] text-white"
                                : "border-[#DFDAD2] bg-white text-[#18181B] hover:border-[#6E6761]"
                            }`}
                          >
                            <div className="text-xs font-bold">{pct}%</div>
                            <div className="font-mono text-[10.5px] opacity-80">
                              {formatIdr(amt)}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          void run(
                            `host_approve_${focused.id}`,
                            {
                              type: "MANAGER_DECIDE_VOUCHER",
                              requestId: focused.id,
                              decision: "approve",
                              pct: chosenPct,
                            },
                            focused.voucher.version,
                          )
                        }
                        className="inline-flex items-center justify-center rounded-xl bg-[#EA580C] px-3 py-2 text-xs font-bold text-white hover:bg-[#C2410C] disabled:opacity-50"
                      >
                        {modified
                          ? `Approve ${chosenPct}% (${formatIdr(estAmount)})`
                          : `Approve ${chosenPct}% (${formatIdr(estAmount)})`}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          void run(
                            `host_reject_${focused.id}`,
                            {
                              type: "MANAGER_DECIDE_VOUCHER",
                              requestId: focused.id,
                              decision: "reject",
                            },
                            focused.voucher.version,
                          )
                        }
                        className="inline-flex items-center justify-center rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] hover:bg-[#EFECE7] disabled:opacity-50"
                      >
                        Reject (Rp0)
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Compact Service Receipt (shown once resolved/cancelled OR when voucher already decided) */}
          {(focused.serviceStatus === "resolved" ||
            focused.serviceStatus === "cancelled" ||
            focused.voucher.status === "approved" ||
            focused.voucher.status === "rejected" ||
            focused.voucher.status === "void") && (
            <div className="space-y-1.5 rounded-xl border border-emerald-300/70 bg-emerald-50/50 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-emerald-950">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                  Service Receipt · {focused.id}
                </span>
                <span className="font-mono text-xs font-bold text-[#18181B]">
                  Committed: {formatIdr(focused.voucher.committedAmountIdr)}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                <dt className="text-[#6E6761]">Service outcome</dt>
                <dd className="text-right font-semibold capitalize text-[#18181B]">
                  {focused.serviceStatus === "resolved"
                    ? `${formatCompletionVerb(focused.completionAction)} · Confirmed`
                    : focused.serviceStatus.replace(/_/g, " ")}
                </dd>

                <dt className="text-[#6E6761]">Voucher status</dt>
                <dd className="text-right font-semibold text-[#18181B]">
                  {focused.voucher.status === "approved"
                    ? `Approved ${focused.voucher.approvedPct}% (${formatIdr(focused.voucher.committedAmountIdr)})`
                    : focused.voucher.status === "rejected"
                      ? "Rejected (Rp0)"
                      : focused.voucher.status === "void"
                        ? "Voided (Rp0)"
                        : focused.voucher.status === "pending"
                          ? "Pending manager review"
                          : "None needed"}
                </dd>

                {formatDurationMs(focused.createdAtMs, focused.acknowledgedAtMs) && (
                  <>
                    <dt className="text-[#6E6761]">Time to acknowledge</dt>
                    <dd className="text-right font-mono font-semibold text-[#18181B]">
                      {formatDurationMs(focused.createdAtMs, focused.acknowledgedAtMs)}
                    </dd>
                  </>
                )}

                {formatDurationMs(focused.createdAtMs, focused.resolvedAtMs) && (
                  <>
                    <dt className="text-[#6E6761]">Time to resolve</dt>
                    <dd className="text-right font-mono font-semibold text-[#18181B]">
                      {formatDurationMs(focused.createdAtMs, focused.resolvedAtMs)}
                    </dd>
                  </>
                )}
              </dl>

              {focused.voucher.voidReason && (
                <p className="text-[10.5px] text-[#4E4844]">
                  Note: {focused.voucher.voidReason}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {/* Room Lifecycle Actions: Try another request / Restart scenario / End session */}
      <div className="grid grid-cols-2 gap-2 border-t border-[#EFECE7] pt-2.5">
        <button
          type="button"
          disabled={Boolean(busyKey)}
          onClick={() => void run("restart", { type: "HOST_RESTART_SCENARIO" })}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs font-semibold text-[#18181B] hover:border-[#6E6761]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Restart scenario</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busyKey)}
          onClick={onEndSession}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
        >
          <Power className="h-3.5 w-3.5" />
          <span>End session</span>
        </button>
      </div>
    </div>
  );
}
