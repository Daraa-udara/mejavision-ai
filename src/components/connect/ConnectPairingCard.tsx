"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Maximize2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  UserMinus,
  Users,
  X,
} from "lucide-react";
import { JOINABLE_TABLE_IDS } from "@/lib/connect/fixture";
import {
  buildJoinInviteUrl,
  generateQrSvg,
  type ReachableOriginCheck,
} from "@/lib/connect/qr";
import type {
  ConnectRoomView,
  InviteInfo,
  JoinableTableId,
} from "@/lib/connect/types";

interface Props {
  view: ConnectRoomView;
  invite: InviteInfo | null;
  originCheck: ReachableOriginCheck | null;
  nowMs: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSelectTable: (tableId: JoinableTableId) => void;
  onRefreshInvite: () => void;
  onResolveRole: (participantId: string, allow: boolean, staffId?: string) => void;
  onRemoveParticipant: (participantId: string) => void;
}

function formatSecCountdown(targetMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export default function ConnectPairingCard({
  view,
  invite,
  originCheck,
  nowMs,
  collapsed,
  onToggleCollapsed,
  onSelectTable,
  onRefreshInvite,
  onResolveRole,
  onRemoveParticipant,
}: Props) {
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const [copied, setCopied] = useState(false);

  const joinUrl =
    invite && originCheck
      ? buildJoinInviteUrl(originCheck.origin, invite.roomId, invite.inviteToken)
      : null;
  const inviteExpired = invite ? nowMs >= invite.expiresAtMs : false;

  useEffect(() => {
    let cancelled = false;
    if (!joinUrl || !originCheck?.reachableByPhone || inviteExpired) {
      setQrSvg(null);
      return;
    }
    void generateQrSvg(joinUrl).then((svg) => {
      if (!cancelled) setQrSvg(svg);
    });
    return () => {
      cancelled = true;
    };
  }, [joinUrl, originCheck?.reachableByPhone, inviteExpired]);

  const pendingApprovals = view.participants.filter((p) => p.approvalStatus === "pending");
  const remoteParticipants = view.participants.filter(
    (p) => p.role !== "host" && p.approvalStatus === "approved",
  );

  const copyLink = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
      {/* Header Row with Collapse / Add Device button */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-[#EA580C]" />
          <span className="font-display text-sm font-bold text-[#18181B]">
            Device Pairing
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#262321]">
            <Users className="h-3 w-3" />
            {remoteParticipants.length} paired
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleCollapsed}
          className="rounded-lg border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-1 text-xs font-semibold text-[#18181B] hover:border-[#6E6761]"
        >
          {collapsed ? "Add device" : "Hide QR"}
        </button>
      </div>

      {/* Pending Waiter/Manager Pairing Phrase Approval Queue (ALWAYS visible even when QR collapsed!) */}
      {pendingApprovals.length > 0 && (
        <div className="space-y-2 rounded-xl border-2 border-[#EA580C]/50 bg-[#FFF4EC] p-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#9A3412]">
            <ShieldAlert className="h-4 w-4 text-[#EA580C]" />
            <span>Approve elevated role request</span>
          </div>
          {pendingApprovals.map((p) => (
            <div
              key={p.id}
              className="space-y-2 rounded-xl border border-[#EA580C]/30 bg-white p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#18181B]">
                  Phone requested <strong className="uppercase">{p.requestedRole}</strong>
                </span>
                {p.pairingPhrase && (
                  <span className="rounded-lg bg-[#18181B] px-2 py-0.5 font-mono text-xs font-bold text-white">
                    {p.pairingPhrase}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#4E4844]">
                Confirm the matching phrase appears on the phone before granting access.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onResolveRole(p.id, true)}
                  className="flex-1 rounded-lg bg-[#EA580C] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#C2410C]"
                >
                  Allow {p.requestedRole}
                </button>
                <button
                  type="button"
                  onClick={() => onResolveRole(p.id, false)}
                  className="rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4E4844] hover:border-[#6E6761]"
                >
                  Deny
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Expanded QR + Table Selector */}
      {!collapsed && (
        <div className="space-y-2.5">
          {/* Table Selector */}
          <div>
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6761]">
              Invitation table (invalidates prior unused QR)
            </div>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Invitation table">
              {JOINABLE_TABLE_IDS.map((tid) => {
                const tbl = view.tables.find((t) => t.id === tid);
                const active = view.room.inviteTableId === tid;
                return (
                  <button
                    key={tid}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectTable(tid)}
                    className={`rounded-xl border px-2 py-1.5 text-center text-xs font-semibold transition-colors ${
                      active
                        ? "border-[#18181B] bg-[#18181B] text-white"
                        : "border-[#DFDAD2] bg-[#F6F6F4] text-[#262321] hover:border-[#6E6761]"
                    }`}
                  >
                    <div>{tbl?.name ?? tid}</div>
                    <div className="text-[10px] opacity-80">Zone {tbl?.zone}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scannable QR OR Honest Localhost Explanation */}
          {originCheck?.reachableByPhone && qrSvg && !inviteExpired ? (
            <div className="flex flex-col items-center rounded-xl border border-[#DFDAD2] bg-white p-3">
              <div
                className="h-44 w-44 rounded-lg bg-white p-1"
                aria-label={`QR code to join ${invite?.tableName ?? "table"}`}
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
              <div className="mt-2 flex items-center gap-2 text-[11px] text-[#4E4844]">
                <span>
                  Scan with phone camera for{" "}
                  <strong className="text-[#18181B]">{invite?.tableName}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setEnlarged(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#DFDAD2] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#18181B] hover:bg-[#F6F6F4]"
                >
                  <Maximize2 className="h-3 w-3" />
                  Enlarge
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <div className="font-bold">
                {inviteExpired
                  ? "2-minute invitation expired"
                  : "Phone QR paused on loopback address"}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed">
                {inviteExpired
                  ? "Generate a fresh single-use invitation below."
                  : originCheck?.reason}
              </p>
            </div>
          )}

          {/* Invite Expiry + Refresh + Copy Link */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-[#6E6761]">
              {invite && !inviteExpired
                ? `Single-use · expires in ${formatSecCountdown(invite.expiresAtMs, nowMs)}`
                : "Refresh to issue a new invite"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onRefreshInvite}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#18181B] hover:border-[#6E6761]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Refresh</span>
              </button>
              {joinUrl && !inviteExpired && (
                <>
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#EA580C]"
                  >
                    {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copied ? "Copied" : "Copy invite link"}</span>
                  </button>
                  {!originCheck?.reachableByPhone && (
                    <a
                      href={joinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#EA580C] bg-[#FFF4EC] px-2.5 py-1 text-[11px] font-semibold text-[#9A3412] hover:bg-[#EA580C] hover:text-white"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open phone tab</span>
                    </a>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Connected Remote Devices List */}
      {remoteParticipants.length > 0 && (
        <div className="space-y-1 border-t border-[#EFECE7] pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
            Joined devices
          </div>
          {remoteParticipants.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-[#EFECE7] bg-[#F6F6F4] px-2.5 py-1.5 text-xs"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    p.connected ? "bg-emerald-500" : "bg-amber-400"
                  }`}
                />
                <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#4E4844]" />
                <span className="truncate font-semibold text-[#18181B]">{p.label}</span>
                <span className="text-[10.5px] text-[#6E6761]">
                  ({p.connected ? "Connected" : "Reconnecting"})
                </span>
              </div>
              <button
                type="button"
                onClick={() => onRemoveParticipant(p.id)}
                title="Remove device from room"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 hover:bg-red-50"
              >
                <UserMinus className="h-3 w-3" />
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Enlarge QR Modal */}
      {enlarged && qrSvg && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged QR code"
          onClick={() => setEnlarged(false)}
        >
          <div
            className="flex max-w-sm flex-col items-center rounded-2xl border border-[#DFDAD2] bg-white p-6 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex w-full items-center justify-between">
              <span className="font-display text-base font-bold text-[#18181B]">
                Scan to join {invite?.tableName}
              </span>
              <button
                type="button"
                onClick={() => setEnlarged(false)}
                aria-label="Close enlarged QR"
                className="rounded-lg p-1 text-[#6E6761] hover:bg-[#F6F6F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div
              className="h-72 w-72 rounded-xl bg-white p-2"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <p className="mt-3 text-xs text-[#4E4844]">
              Single-use invitation · No app install or sign-in required.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
