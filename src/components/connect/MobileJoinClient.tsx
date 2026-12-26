"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Clock,
  QrCode,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from "lucide-react";
import { parseInviteFromHash } from "@/lib/connect/qr";
import {
  RelayConnectTransport,
  clearResumeSession,
  getConfiguredRelayOrigin,
  loadResumeSession,
  previewRelayInvite,
  redeemRelayInvite,
  saveResumeSession,
} from "@/lib/connect/relayTransport";
import type {
  CommandResult,
  ConnectCommandPayload,
  ConnectRoomView,
  ConnectionState,
  InviteInfo,
  JoinableRole,
} from "@/lib/connect/types";
import MobilePhoneView from "./MobilePhoneView";

type JoinPhase = "loading" | "invalid" | "preview" | "joining" | "pending_approval" | "joined" | "ended";

export default function MobileJoinClient() {
  const [phase, setPhase] = useState<JoinPhase>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);
  const [pendingPhrase, setPendingPhrase] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<JoinableRole | null>(null);
  const [view, setView] = useState<ConnectRoomView | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const transportRef = useRef<RelayConnectTransport | null>(null);
  const relayOrigin = getConfiguredRelayOrigin();

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const connectWithToken = useCallback(
    (origin: string, roomId: string, resumeToken: string) => {
      transportRef.current?.disconnect();
      const transport = new RelayConnectTransport({
        relayOrigin: origin,
        roomId,
        token: resumeToken,
        isHost: false,
        onAuthRejected: (reason) => {
          clearResumeSession("mobile");
          setErrorMessage(reason);
          setPhase("ended");
        },
      });
      transportRef.current = transport;
      setConnectionState(transport.getConnectionState());

      return transport.subscribe(() => {
        const nextView = transport.getView();
        const nextState = transport.getConnectionState();
        setConnectionState(nextState);
        if (!nextView) return;

        setView(nextView);

        if (nextView.room.ended) {
          clearResumeSession("mobile");
          setErrorMessage(nextView.room.endedReason ?? "The host ended this demo session.");
          setPhase("ended");
          return;
        }

        if (nextView.viewer.approvalStatus === "denied" || nextView.viewer.approvalStatus === "revoked") {
          clearResumeSession("mobile");
          setErrorMessage(
            nextView.viewer.approvalStatus === "denied"
              ? "The host declined the elevated role request. Scan a fresh QR to rejoin."
              : "Your device was removed from the room by the host.",
          );
          setPhase("ended");
          return;
        }

        if (nextView.viewer.approvalStatus === "pending") {
          setPendingPhrase(nextView.viewer.pairingPhrase);
          setPendingRole(nextView.viewer.requestedRole);
          setPhase("pending_approval");
          return;
        }

        setPhase("joined");
      });
    },
    [],
  );

  // On mount: read #invite=<roomId>.<token> fragment, immediately scrub it from the URL bar, or resume sessionStorage
  useEffect(() => {
    let unsub: (() => void) | undefined;
    let cancelled = false;

    const hashInvite = parseInviteFromHash(window.location.hash);
    if (window.location.hash) {
      // Remove invitation token from address bar immediately
      window.history.replaceState(null, "", window.location.pathname);
    }

    if (!relayOrigin) {
      setErrorMessage(
        "The real-time relay is not configured on this deployment. You can try the full experience on one screen instead.",
      );
      setPhase("invalid");
      return;
    }

    if (hashInvite) {
      void previewRelayInvite(relayOrigin, hashInvite.roomId, hashInvite.inviteToken)
        .then((info) => {
          if (cancelled) return;
          setInviteInfo(info);
          setPhase("preview");
        })
        .catch((err) => {
          if (cancelled) return;
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "This invitation is invalid or has expired. Ask the host for a fresh QR code.",
          );
          setPhase("invalid");
        });
    } else {
      const saved = loadResumeSession("mobile");
      if (saved && saved.role !== "host") {
        unsub = connectWithToken(saved.relayOrigin, saved.roomId, saved.resumeToken);
      } else {
        setErrorMessage(
          "No active invitation found. Scan a fresh QR code on the host laptop at /connect, or try the one-screen demo.",
        );
        setPhase("invalid");
      }
    }

    return () => {
      cancelled = true;
      unsub?.();
      transportRef.current?.disconnect();
    };
  }, [connectWithToken, relayOrigin]);

  const handleJoinAs = async (role: JoinableRole) => {
    if (!inviteInfo || !relayOrigin) return;
    setPhase("joining");
    setErrorMessage(null);
    try {
      const redeemed = await redeemRelayInvite(
        relayOrigin,
        inviteInfo.roomId,
        inviteInfo.inviteToken,
        role,
      );
      saveResumeSession("mobile", {
        relayOrigin,
        roomId: redeemed.roomId,
        participantId: redeemed.participantId,
        resumeToken: redeemed.resumeToken,
        role: redeemed.role,
        expiresAtMs: redeemed.expiresAtMs,
      });
      if (redeemed.approvalStatus === "pending") {
        setPendingPhrase(redeemed.pairingPhrase);
        setPendingRole(redeemed.role);
        setPhase("pending_approval");
      }
      connectWithToken(relayOrigin, redeemed.roomId, redeemed.resumeToken);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to join this invitation. Scan a fresh QR code.",
      );
      setPhase("invalid");
    }
  };

  const handleSendCommand = async (
    payload: ConnectCommandPayload,
    expectedVersion?: number,
  ): Promise<CommandResult> => {
    if (!transportRef.current) {
      return { ok: false, code: "INVALID_STATE", message: "Not connected.", revision: 0 };
    }
    return transportRef.current.sendCommand(payload, expectedVersion);
  };

  const handleLeave = () => {
    transportRef.current?.disconnect();
    clearResumeSession("mobile");
    setView(null);
    setErrorMessage("You left the demo room. Scan a fresh QR code anytime to rejoin.");
    setPhase("ended");
  };

  // Joined & approved -> clean full-screen mobile view
  if (phase === "joined" && view) {
    return (
      <MobilePhoneView
        view={view}
        connectionState={connectionState}
        nowMs={nowMs}
        onSendCommand={handleSendCommand}
        onRetryConnection={() => transportRef.current?.retryNow()}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-between px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div>
        {/* Minimal Mobile Header */}
        <div className="mb-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#18181B] text-white">
              <Smartphone className="h-4 w-4 text-[#EA580C]" />
            </span>
            <div>
              <div className="font-display text-sm font-bold text-[#18181B]">
                MejaVision Connect
              </div>
              <div className="text-[11px] text-[#6E6761]">
                Simulated restaurant · No real orders or payments
              </div>
            </div>
          </div>
        </div>

        {/* LOADING */}
        {(phase === "loading" || phase === "joining") && (
          <div className="rounded-2xl border border-[#DFDAD2] bg-white p-6 text-center">
            <Clock className="mx-auto h-6 w-6 text-[#EA580C]" />
            <h1 className="mt-3 font-display text-lg font-bold text-[#18181B]">
              {phase === "joining" ? "Joining room…" : "Checking invitation…"}
            </h1>
            <p className="mt-1 text-xs text-[#4E4844]">
              Connecting to the real-time demo room.
            </p>
          </div>
        )}

        {/* INVITE PREVIEW (Before Redeeming) */}
        {phase === "preview" && inviteInfo && (
          <div className="space-y-4 rounded-2xl border border-[#DFDAD2] bg-white p-5">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF4EC] px-2.5 py-0.5 text-[11px] font-bold text-[#EA580C]">
                Zone {inviteInfo.zone} · Single-use invitation
              </span>
              <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#18181B]">
                You’re at {inviteInfo.tableName}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
                Tap below to join this live simulated restaurant room. Your actions will appear on
                the host laptop immediately.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleJoinAs("customer")}
              className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-3 text-base font-bold text-white transition-colors hover:bg-[#C2410C]"
            >
              <span>Join as customer</span>
              <ArrowRight className="h-4 w-4" />
            </button>

            <div className="border-t border-[#EFECE7] pt-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#6E6761]">
                Demo staff roles (host approval required)
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleJoinAs("waiter")}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs font-bold text-[#18181B] hover:border-[#6E6761]"
                >
                  <UserCheck className="h-4 w-4 text-[#EA580C]" />
                  <span>Join as waiter</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleJoinAs("manager")}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-3 py-2 text-xs font-bold text-[#18181B] hover:border-[#6E6761]"
                >
                  <ShieldCheck className="h-4 w-4 text-[#18181B]" />
                  <span>Join as manager</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PENDING HOST APPROVAL (Pairing Phrase Verification) */}
        {phase === "pending_approval" && (
          <div className="space-y-4 rounded-2xl border-2 border-[#EA580C]/45 bg-white p-5 text-center">
            <ShieldCheck className="mx-auto h-7 w-7 text-[#EA580C]" />
            <div>
              <h1 className="font-display text-xl font-bold text-[#18181B]">
                Waiting for host approval
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
                Confirm this matching pairing phrase on the host laptop to unlock{" "}
                <strong className="capitalize text-[#18181B]">{pendingRole ?? "staff"}</strong>{" "}
                controls:
              </p>
            </div>
            {pendingPhrase && (
              <div className="rounded-xl bg-[#18181B] px-4 py-3 font-mono text-xl font-bold tracking-wide text-white">
                {pendingPhrase}
              </div>
            )}
            <button
              type="button"
              onClick={handleLeave}
              className="w-full min-h-[44px] rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] px-4 py-2 text-xs font-semibold text-[#4E4844]"
            >
              Cancel &amp; leave
            </button>
          </div>
        )}

        {/* INVALID / EXPIRED / ENDED FALLBACK */}
        {(phase === "invalid" || phase === "ended") && (
          <div className="space-y-4 rounded-2xl border border-[#DFDAD2] bg-white p-5">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
              <div>
                <h1 className="font-display text-lg font-bold text-[#18181B]">
                  {phase === "ended" ? "Session ended" : "Scan a fresh QR code"}
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
                  {errorMessage ??
                    "Open MejaVision Connect on a laptop, click Connect a phone, and scan the single-use QR code."}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#EFECE7] bg-[#F6F6F4] p-3 text-[11.5px] text-[#4E4844]">
              <div className="flex items-center gap-1.5 font-semibold text-[#18181B]">
                <QrCode className="h-3.5 w-3.5 text-[#EA580C]" />
                How to connect
              </div>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>Open <code className="font-mono">/connect</code> on your laptop.</li>
                <li>Click <strong>Connect a phone</strong> to generate a fresh 2-minute QR.</li>
                <li>Point your phone camera at the QR — no app install needed.</li>
              </ol>
            </div>

            <Link
              href="/connect"
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#18181B] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#EA580C]"
            >
              <span>Try the one-screen demo</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </div>

      <footer className="mt-6 text-center text-[11px] text-[#6E6761]">
        MejaVision AI · Simulated restaurant demo
      </footer>
    </div>
  );
}
