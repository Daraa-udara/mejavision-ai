"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Clock,
  Info,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import FloorScene, { toSceneRoi } from "@/components/FloorScene";
import { getStatusMeta } from "@/lib/status";
import { JOINABLE_TABLE_IDS } from "@/lib/connect/fixture";
import { LocalConnectSession } from "@/lib/connect/localTransport";
import { isOpenServiceStatus } from "@/lib/connect/planner";
import { resolveJoinAppOrigin, type ReachableOriginCheck } from "@/lib/connect/qr";
import {
  RelayConnectTransport,
  clearResumeSession,
  createRelayRoom,
  getConfiguredPublicAppOrigin,
  getConfiguredRelayOrigin,
  loadResumeSession,
  mintRelayInvite,
  saveResumeSession,
} from "@/lib/connect/relayTransport";
import type {
  CommandResult,
  ConnectCommandPayload,
  ConnectRoomView,
  ConnectionState,
  InviteInfo,
  JoinableRole,
  JoinableTableId,
} from "@/lib/connect/types";
import { adaptConnectFloor } from "./ConnectFloorAdapter";
import ConnectIncidentPanel from "./ConnectIncidentPanel";
import ConnectPairingCard from "./ConnectPairingCard";
import MobilePhoneView from "./MobilePhoneView";

type ConsoleMode = "chooser" | "local" | "relay";

export default function ConnectConsole() {
  const [mode, setMode] = useState<ConsoleMode>("chooser");
  const [virtualRole, setVirtualRole] = useState<JoinableRole>("customer");
  const [mobilePane, setMobilePane] = useState<"restaurant" | "phone">("restaurant");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [qrCollapsed, setQrCollapsed] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);
  const [originCheck, setOriginCheck] = useState<ReachableOriginCheck | null>(null);

  // Relay credentials held in refs/state (tab-scoped sessionStorage for refresh recovery)
  const [hostToken, setHostToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteInfo | null>(null);

  // Deterministic preview session shown in chooser state (zero Date.now() during SSR -> zero hydration mismatch)
  const previewSessionRef = useRef<LocalConnectSession | null>(null);
  if (!previewSessionRef.current) {
    previewSessionRef.current = new LocalConnectSession("T1", 0);
  }

  const localSessionRef = useRef<LocalConnectSession | null>(null);
  const relayTransportRef = useRef<RelayConnectTransport | null>(null);

  const [hostView, setHostView] = useState<ConnectRoomView>(() =>
    previewSessionRef.current!.getHostView(0),
  );
  const [virtualPhoneView, setVirtualPhoneView] = useState<ConnectRoomView>(() =>
    previewSessionRef.current!.getPhoneView("customer", 0),
  );
  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");

  // Track attention indicator on narrow screens in local demo
  const [lastSeenMobileRev, setLastSeenMobileRev] = useState<number>(1);
  const [lastSeenHostRev, setLastSeenHostRev] = useState<number>(1);

  const relayOrigin = getConfiguredRelayOrigin();

  // Compute reachable origin and start client clock after mount (prevents SSR/client timestamp mismatch)
  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    setOriginCheck(resolveJoinAppOrigin(window.location.origin, getConfiguredPublicAppOrigin()));
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const attachRelayTransport = useCallback(
    (origin: string, roomId: string, token: string) => {
      relayTransportRef.current?.disconnect();
      const transport = new RelayConnectTransport({
        relayOrigin: origin,
        roomId,
        token,
        isHost: true,
        onAuthRejected: (reason) => {
          clearResumeSession("host");
          setRelayError(reason);
        },
      });
      relayTransportRef.current = transport;
      setConnectionState(transport.getConnectionState());

      return transport.subscribe(() => {
        const nextView = transport.getView();
        const nextConn = transport.getConnectionState();
        setConnectionState(nextConn);
        if (nextView) {
          setHostView(nextView);
          // Auto-collapse QR behind "Add device" once a remote device connects
          const hasRemote = nextView.participants.some(
            (p) => p.role !== "host" && p.connected && p.approvalStatus === "approved",
          );
          if (hasRemote) {
            setQrCollapsed((prev) => prev || true);
          }
          if (nextView.room.ended) {
            clearResumeSession("host");
          }
        }
      });
    },
    [],
  );

  // Resume an active host relay session cleanly after browser refresh
  useEffect(() => {
    const saved = loadResumeSession("host");
    if (!saved || saved.role !== "host") return;

    setMode("relay");
    setHostToken(saved.resumeToken);
    const unsub = attachRelayTransport(saved.relayOrigin, saved.roomId, saved.resumeToken);
    void mintRelayInvite(saved.relayOrigin, saved.roomId, saved.resumeToken, "T1")
      .then((inv) => setInvite(inv))
      .catch(() => {});

    return () => {
      unsub();
      relayTransportRef.current?.disconnect();
    };
  }, [attachRelayTransport]);

  // Clean up relay WebSocket on unmount
  useEffect(() => {
    return () => {
      relayTransportRef.current?.disconnect();
    };
  }, []);

  // Subscribe to LocalConnectSession when in single-device mode
  useEffect(() => {
    if (mode !== "local" || !localSessionRef.current) return;
    const sess = localSessionRef.current;
    const sync = () => {
      setHostView(sess.getHostView());
      setVirtualPhoneView(sess.getPhoneView(virtualRole));
    };
    sync();
    return sess.subscribe(sync);
  }, [mode, virtualRole]);

  // Keep virtualPhoneView synced when switching virtual roles
  useEffect(() => {
    if (mode === "local" && localSessionRef.current) {
      setVirtualPhoneView(localSessionRef.current.getPhoneView(virtualRole));
    }
  }, [mode, virtualRole]);

  const startSingleDeviceDemo = useCallback(() => {
    relayTransportRef.current?.disconnect();
    relayTransportRef.current = null;
    clearResumeSession("host");
    setRelayError(null);
    setInvite(null);
    setHostToken(null);
    const sess = new LocalConnectSession("T1");
    localSessionRef.current = sess;
    setVirtualRole("customer");
    setSelectedRequestId(null);
    setMode("local");
    setConnectionState("local_demo");
    setHostView(sess.getHostView());
    setVirtualPhoneView(sess.getPhoneView("customer"));
    setLastSeenHostRev(1);
    setLastSeenMobileRev(1);
    setLiveAnnouncement("Single-device demo started with virtual phone beside the restaurant view.");
  }, []);

  const startPairedPhoneSession = useCallback(async () => {
    if (!relayOrigin) {
      setRelayError(
        "No real-time relay is configured (NEXT_PUBLIC_CONNECT_RELAY_ORIGIN is unset). Start the local Cloudflare Worker relay or use Try on this screen right now.",
      );
      return;
    }

    setCreatingRoom(true);
    setRelayError(null);
    try {
      const created = await createRelayRoom(relayOrigin, "T1");
      setHostToken(created.hostToken);
      setInvite(created.invite);
      setQrCollapsed(false);
      setSelectedRequestId(null);
      saveResumeSession("host", {
        relayOrigin,
        roomId: created.roomId,
        participantId: created.hostParticipantId,
        resumeToken: created.hostToken,
        role: "host",
        expiresAtMs: created.expiresAtMs,
      });
      setMode("relay");
      attachRelayTransport(relayOrigin, created.roomId, created.hostToken);
      setLiveAnnouncement("Paired room created on relay. Waiting for a phone to scan or open the invitation.");
    } catch (err) {
      setRelayError(
        err instanceof Error
          ? `Phone pairing relay is unreachable: ${err.message}. You can still use Try on this screen immediately.`
          : "Phone pairing relay is unavailable right now. Use Try on this screen immediately.",
      );
    } finally {
      setCreatingRoom(false);
    }
  }, [attachRelayTransport, relayOrigin]);

  const sendHostCommand = useCallback(
    async (payload: ConnectCommandPayload, expectedVersion?: number): Promise<CommandResult> => {
      if (mode === "local" && localSessionRef.current) {
        const res = localSessionRef.current.sendAsHost(payload, expectedVersion);
        if (res.ok && res.requestId) setSelectedRequestId(res.requestId);
        return res;
      }
      if (mode === "relay" && relayTransportRef.current) {
        const res = await relayTransportRef.current.sendCommand(payload, expectedVersion);
        if (res.ok && res.requestId) setSelectedRequestId(res.requestId);
        return res;
      }
      return { ok: false, code: "INVALID_STATE", message: "No active room.", revision: 0 };
    },
    [mode],
  );

  const sendVirtualPhoneCommand = useCallback(
    async (payload: ConnectCommandPayload, expectedVersion?: number): Promise<CommandResult> => {
      if (mode === "local" && localSessionRef.current) {
        const res = localSessionRef.current.sendAsPhone(virtualRole, payload, expectedVersion);
        if (res.ok && res.requestId) setSelectedRequestId(res.requestId);
        return res;
      }
      return { ok: false, code: "INVALID_STATE", message: "Virtual phone not active.", revision: 0 };
    },
    [mode, virtualRole],
  );

  const handleSelectInviteTable = useCallback(
    async (tableId: JoinableTableId) => {
      if (mode === "local") {
        await sendHostCommand({ type: "HOST_SET_INVITE_TABLE", tableId });
        return;
      }
      if (mode === "relay" && relayOrigin && hostToken && hostView.room.roomId) {
        try {
          const fresh = await mintRelayInvite(relayOrigin, hostView.room.roomId, hostToken, tableId);
          setInvite(fresh);
          setRelayError(null);
        } catch (err) {
          setRelayError(err instanceof Error ? err.message : "Failed to update invitation table.");
        }
      }
    },
    [hostToken, hostView.room.roomId, mode, relayOrigin, sendHostCommand],
  );

  const handleRefreshInvite = useCallback(async () => {
    if (mode !== "relay" || !relayOrigin || !hostToken) return;
    try {
      const fresh = await mintRelayInvite(
        relayOrigin,
        hostView.room.roomId,
        hostToken,
        hostView.room.inviteTableId,
      );
      setInvite(fresh);
      setRelayError(null);
    } catch (err) {
      setRelayError(err instanceof Error ? err.message : "Unable to refresh invitation.");
    }
  }, [hostToken, hostView.room.inviteTableId, hostView.room.roomId, mode, relayOrigin]);

  const handleEndSession = useCallback(async () => {
    if (mode === "relay" && relayTransportRef.current) {
      await relayTransportRef.current.sendCommand({ type: "HOST_END_SESSION" });
      relayTransportRef.current.disconnect();
      relayTransportRef.current = null;
      clearResumeSession("host");
    }
    localSessionRef.current = null;
    setHostToken(null);
    setInvite(null);
    setSelectedRequestId(null);
    setMode("chooser");
    setConnectionState("idle");
    setHostView(previewSessionRef.current!.getHostView());
    setLiveAnnouncement("Demo session ended.");
  }, [mode]);

  // Announce key state changes cleanly
  const prevTopEventRef = useRef<string | null>(null);
  useEffect(() => {
    const latest = hostView.events[0];
    if (latest && latest.id !== prevTopEventRef.current) {
      prevTopEventRef.current = latest.id;
      if (mode !== "chooser") {
        setLiveAnnouncement(latest.summary);
      }
    }
  }, [hostView.events, mode]);

  const adapted = useMemo(
    () => adaptConnectFloor(hostView.tables, hostView.staff, hostView.requests, nowMs),
    [hostView.requests, hostView.staff, hostView.tables, nowMs],
  );

  const pulseActive =
    Boolean(hostView.room.lastPulseTableId && hostView.room.lastPulseAtMs) &&
    nowMs - (hostView.room.lastPulseAtMs ?? 0) < 2500;

  const statusPill = (() => {
    switch (connectionState) {
      case "paired":
        return { text: "Paired device", tone: "border-emerald-300 bg-emerald-50 text-emerald-900", icon: Wifi };
      case "waiting_for_phone":
        return { text: "Waiting for phone", tone: "border-amber-300 bg-amber-50 text-amber-900", icon: Clock };
      case "reconnecting":
      case "offline":
        return { text: "Reconnecting", tone: "border-red-300 bg-red-50 text-red-900", icon: WifiOff };
      case "local_demo":
        return { text: "Single-device demo", tone: "border-[#DFDAD2] bg-[#EFECE7] text-[#18181B]", icon: MonitorSmartphone };
      default:
        return { text: "Ready to connect", tone: "border-[#DFDAD2] bg-white text-[#4E4844]", icon: Smartphone };
    }
  })();

  const StatusIcon = statusPill.icon;

  // Narrow-screen attention cue between Restaurant and Phone in local mode
  const otherPaneNeedsAttention =
    mode === "local" &&
    ((mobilePane === "restaurant" && hostView.room.revision > lastSeenMobileRev) ||
      (mobilePane === "phone" && hostView.room.revision > lastSeenHostRev));

  const remainingSessionMins = Math.max(
    0,
    Math.ceil((hostView.room.expiresAtMs - nowMs) / 60_000),
  );

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6 sm:py-5">
      {/* Restrained accessible announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Header */}
      <header className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2 md:hidden">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulated restaurant · No real orders or payments
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#18181B] sm:text-[28px]">
            Tap your phone. Watch the restaurant respond.
          </h1>
          <p className="mt-0.5 text-sm text-[#4E4844]">
            Join as a customer, dispatch a waiter, or approve a service recovery. Try the whole
            experience in under a minute.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${statusPill.tone}`}
          >
            <StatusIcon className="h-3.5 w-3.5" />
            <span>{statusPill.text}</span>
          </span>

          {mode === "relay" && remainingSessionMins <= 10 && !hostView.room.ended && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-900">
              {remainingSessionMins}m left
            </span>
          )}
        </div>
      </header>

      {/* Relay Disconnected / Error Banner */}
      {relayError && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <span className="flex items-start gap-2 font-medium">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{relayError}</span>
          </span>
          <div className="flex items-center gap-2">
            {mode === "relay" && relayTransportRef.current && (
              <button
                type="button"
                onClick={() => relayTransportRef.current?.retryNow()}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-amber-950"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry relay
              </button>
            )}
            <button
              type="button"
              onClick={startSingleDeviceDemo}
              className="rounded-xl bg-[#18181B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#EA580C]"
            >
              Try on this screen
            </button>
          </div>
        </div>
      )}

      {/* Narrow-screen Restaurant / Phone Switcher (Single-device demo) */}
      {mode === "local" && (
        <div
          className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-[#DFDAD2] bg-white p-1 lg:hidden"
          role="tablist"
          aria-label="Switch between Restaurant and Phone view"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === "restaurant"}
            onClick={() => {
              setMobilePane("restaurant");
              setLastSeenHostRev(hostView.room.revision);
            }}
            className={`relative min-h-[42px] rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              mobilePane === "restaurant"
                ? "bg-[#18181B] text-white"
                : "text-[#4E4844]"
            }`}
          >
            Restaurant
            {mobilePane === "phone" && otherPaneNeedsAttention && (
              <span
                className="ml-1.5 inline-block h-2 w-2 rounded-full bg-[#EA580C]"
                aria-label="Needs attention"
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === "phone"}
            onClick={() => {
              setMobilePane("phone");
              setLastSeenMobileRev(hostView.room.revision);
            }}
            className={`relative min-h-[42px] rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              mobilePane === "phone" ? "bg-[#EA580C] text-white" : "text-[#4E4844]"
            }`}
          >
            Phone
            {mobilePane === "restaurant" && otherPaneNeedsAttention && (
              <span
                className="ml-1.5 inline-block h-2 w-2 rounded-full bg-[#EA580C]"
                aria-label="Needs attention"
              />
            )}
          </button>
        </div>
      )}

      {/* Main Layout */}
      <div
        className={`grid grid-cols-1 items-start gap-3.5 ${
          mode === "local"
            ? "lg:grid-cols-[minmax(0,1fr)_345px] xl:grid-cols-[minmax(0,1.1fr)_365px_325px]"
            : "lg:grid-cols-[minmax(0,1fr)_410px]"
        }`}
      >
        {/* LEFT: Café Floor + Roster/Table Strip + Incident Panel (in local mode) + Event Timeline */}
        <section
          className={`flex min-w-0 flex-col gap-3 ${
            mode === "local" && mobilePane === "phone" ? "hidden lg:flex" : "flex"
          }`}
          aria-label="Simulated restaurant command view"
        >
          {/* Café Floor Card */}
          <div className="overflow-hidden rounded-2xl border border-[#DFDAD2] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE7] bg-[#FAF9F7] px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-xs font-bold text-[#18181B]">
                  Simulated Café Floor
                </span>
                {/* Table Quick Selector in Single-Device Mode */}
                {mode === "local" && (
                  <div className="inline-flex rounded-lg border border-[#DFDAD2] bg-white p-0.5 text-[11px] font-semibold">
                    {JOINABLE_TABLE_IDS.map((tid) => {
                      const active = hostView.room.inviteTableId === tid;
                      const tbl = hostView.tables.find((t) => t.id === tid);
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => void handleSelectInviteTable(tid)}
                          className={`rounded-md px-2 py-0.5 transition-colors ${
                            active
                              ? "bg-[#18181B] text-white"
                              : "text-[#4E4844] hover:text-[#18181B]"
                          }`}
                        >
                          {tbl?.name ?? tid}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Compact Demo Roster Chips (host can toggle availability to test fallback / needs assignment) */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Users className="h-3.5 w-3.5 text-[#6E6761]" />
                {hostView.staff.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={mode === "chooser"}
                    onClick={() =>
                      void sendHostCommand({
                        type: "HOST_TOGGLE_STAFF_AVAILABILITY",
                        staffId: s.id,
                        available: !s.available,
                      })
                    }
                    title={`Click to mark ${s.name} ${s.available ? "busy/unavailable" : "available"}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition-colors disabled:cursor-default ${
                      s.available
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                        : "border-[#DFDAD2] bg-[#EFECE7] text-[#6E6761] line-through"
                    }`}
                  >
                    <span>
                      {s.name} ({s.zone})
                    </span>
                    {s.connectedParticipantId && (
                      <span className="rounded bg-emerald-700 px-1 text-[9px] text-white">
                        Phone
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Illustrated Floor with Persistent Active Request Markers & One Brief Pulse */}
            <div className="relative w-full overflow-x-auto bg-[#D9D4CC]/40">
              <div className="relative min-w-[720px] sm:min-w-0">
                <FloorScene
                  tables={adapted.sceneTables}
                  scene={adapted.scene}
                  queueDepth={0}
                  aiMode={true}
                  selected={hostView.room.inviteTableId}
                  onTable={(id) => {
                    if (id === "T1" || id === "T3" || id === "T6") {
                      if (mode !== "chooser") {
                        void handleSelectInviteTable(id);
                      }
                    }
                    const openForTable = hostView.requests.find(
                      (r) => r.tableId === id && isOpenServiceStatus(r.serviceStatus),
                    );
                    if (openForTable) setSelectedRequestId(openForTable.id);
                  }}
                />

                {/* Persistent Request Markers + Single Brief Pulse on Active Table */}
                {hostView.tables.map((tb) => {
                  const activeReq = adapted.activeRequestByTable[tb.id];
                  if (!activeReq) return null;
                  const sRoi = toSceneRoi(tb.roi);
                  const isPulsing = pulseActive && hostView.room.lastPulseTableId === tb.id;
                  return (
                    <div
                      key={tb.id}
                      style={{
                        left: `${(sRoi.x + sRoi.w / 2) * 100}%`,
                        top: `${sRoi.y * 100}%`,
                      }}
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                    >
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border border-white bg-[#EA580C] px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow-sm ${
                          isPulsing ? "motion-safe:animate-ping-once ring-4 ring-[#EA580C]/40" : ""
                        }`}
                      >
                        {activeReq.id}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Floor Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE7] bg-[#FAF9F7] px-3.5 py-2 text-[11px] text-[#4E4844]">
              <div className="flex flex-wrap items-center gap-3">
                {(["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY"] as const).map((st) => {
                  const meta = getStatusMeta(st);
                  return (
                    <span key={st} className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: meta.hex }}
                        aria-hidden
                      />
                      <span>{meta.label}</span>
                    </span>
                  );
                })}
              </div>
              <span className="text-[10.5px] text-[#6E6761]">
                Configurable fixtures: Meja 1 · Meja 3 · Meja 6 (frozen context)
              </span>
            </div>
          </div>

          {/* In Local Mode below xl, show Incident panel under floor; on xl it sits in the dedicated middle column above the fold */}
          {mode === "local" && (
            <div className="xl:hidden">
              <ConnectIncidentPanel
                view={hostView}
                nowMs={nowMs}
                selectedRequestId={selectedRequestId}
                onSelectRequest={setSelectedRequestId}
                onSendCommand={sendHostCommand}
                onEndSession={() => void handleEndSession()}
              />
            </div>
          )}

          {/* Bounded Event Log with Request References */}
          <div className="rounded-2xl border border-[#DFDAD2] bg-white px-3.5 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6761]">
                <Info className="h-3 w-3" />
                Live Room Timeline (rev {hostView.room.revision})
              </span>
              <span className="font-mono text-[10.5px] text-[#6E6761]">
                Simulated · No real orders
              </span>
            </div>
            <ul className="space-y-1 text-xs">
              {hostView.events.slice(0, 5).map((ev) => (
                <li key={ev.id} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-[#262321]">
                    {ev.requestId && (
                      <span className="mr-1.5 rounded bg-[#EFECE7] px-1 py-0.5 font-mono text-[10px] font-bold text-[#18181B]">
                        {ev.requestId}
                      </span>
                    )}
                    {ev.summary}
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] text-[#6E6761]">
                    {mounted && ev.atMs > 0
                      ? new Date(ev.atMs).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })
                      : "Ready"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* MIDDLE COLUMN (xl Local Mode only): Host Incident & Decision Panel right beside Floor & Phone */}
        {mode === "local" && (
          <section className="hidden min-w-0 xl:block" aria-label="Copilot incident and decision panel">
            <ConnectIncidentPanel
              view={hostView}
              nowMs={nowMs}
              selectedRequestId={selectedRequestId}
              onSelectRequest={setSelectedRequestId}
              onSendCommand={sendHostCommand}
              onEndSession={() => void handleEndSession()}
            />
          </section>
        )}

        {/* RIGHT COLUMN: Chooser Cards OR Virtual Phone (Local) OR Pairing + Incident Panel (Relay) */}
        <aside
          className={`min-w-0 space-y-3 ${
            mode === "local" && mobilePane === "restaurant" ? "hidden lg:block" : "block"
          }`}
          aria-label="Pairing and phone interaction panel"
        >
          {/* ENTRY CHOOSER: Two equally discoverable paths */}
          {mode === "chooser" && (
            <div className="space-y-3">
              {/* Path 1: Connect a Real Phone */}
              <div className="rounded-2xl border-2 border-[#EA580C]/45 bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#EA580C]">
                      Option 1 · Multi-Device
                    </span>
                    <h2 className="mt-0.5 font-display text-lg font-bold text-[#18181B]">
                      Connect a phone
                    </h2>
                  </div>
                  <QrCode className="h-5 w-5 text-[#EA580C]" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
                  Opens a real shared room on the Cloudflare WebSocket relay. Scan the QR with your
                  phone camera to join Meja 1 as a customer, waiter, or manager — no app or sign-in.
                </p>
                <button
                  type="button"
                  disabled={creatingRoom}
                  onClick={() => void startPairedPhoneSession()}
                  className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#C2410C] disabled:opacity-60"
                >
                  <QrCode className="h-4 w-4" />
                  <span>{creatingRoom ? "Creating room…" : "Connect a phone"}</span>
                </button>
                {!relayOrigin && (
                  <p className="mt-2 text-[11px] text-[#6E6761]">
                    Requires <code className="font-mono">NEXT_PUBLIC_CONNECT_RELAY_ORIGIN</code>.
                    Use Option 2 below to try immediately with zero setup.
                  </p>
                )}
              </div>

              {/* Path 2: Try on This Screen */}
              <div className="rounded-2xl border border-[#18181B]/25 bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#4E4844]">
                      Option 2 · Instant Demo
                    </span>
                    <h2 className="mt-0.5 font-display text-lg font-bold text-[#18181B]">
                      Try on this screen
                    </h2>
                  </div>
                  <MonitorSmartphone className="h-5 w-5 text-[#18181B]" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
                  Launches an interactive virtual phone beside the restaurant using the exact same
                  copilot rules and role permissions. Switch freely between Customer, Waiter, and
                  Manager.
                </p>
                <button
                  type="button"
                  onClick={startSingleDeviceDemo}
                  className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#18181B] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#EA580C]"
                >
                  <Smartphone className="h-4 w-4" />
                  <span>Try on this screen</span>
                </button>
              </div>

              {/* Opening Fixtures Summary */}
              <div className="rounded-2xl border border-[#DFDAD2] bg-white p-3.5 text-xs">
                <div className="font-semibold text-[#18181B]">Three ready-to-test table scenarios</div>
                <ul className="mt-1.5 space-y-1 text-[11.5px] text-[#4E4844]">
                  <li>
                    <strong className="text-[#18181B]">Meja 1 (Zone A):</strong> 3 guests, 14m wait
                    (past 12m target) — late order, urgent dispatch &amp; recovery voucher.
                  </li>
                  <li>
                    <strong className="text-[#18181B]">Meja 3 (Zone B):</strong> 4 guests dining,
                    simulated bill Rp340.000 — bill delivery without charging.
                  </li>
                  <li>
                    <strong className="text-[#18181B]">Meja 6 (Zone B):</strong> 2 guests, 9m wait —
                    routine assistance with zero automatic voucher.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* SINGLE-DEVICE MODE: Interactive Virtual Phone */}
          {mode === "local" && (
            <MobilePhoneView
              view={virtualPhoneView}
              connectionState="local_demo"
              nowMs={nowMs}
              isVirtualFrame
              virtualRole={virtualRole}
              onChangeVirtualRole={setVirtualRole}
              onSendCommand={sendVirtualPhoneCommand}
            />
          )}

          {/* PAIRED RELAY MODE: Pairing Card + Incident/Decision Panel */}
          {mode === "relay" && (
            <>
              <ConnectPairingCard
                view={hostView}
                invite={invite}
                originCheck={originCheck}
                nowMs={nowMs}
                collapsed={qrCollapsed}
                onToggleCollapsed={() => setQrCollapsed((v) => !v)}
                onSelectTable={(tid) => void handleSelectInviteTable(tid)}
                onRefreshInvite={() => void handleRefreshInvite()}
                onResolveRole={(pid, allow, staffId) =>
                  void sendHostCommand({
                    type: "HOST_RESOLVE_ROLE_REQUEST",
                    participantId: pid,
                    allow,
                    staffId,
                  })
                }
                onRemoveParticipant={(pid) =>
                  void sendHostCommand({
                    type: "HOST_REMOVE_PARTICIPANT",
                    participantId: pid,
                  })
                }
              />

              <ConnectIncidentPanel
                view={hostView}
                nowMs={nowMs}
                selectedRequestId={selectedRequestId}
                onSelectRequest={setSelectedRequestId}
                onSendCommand={sendHostCommand}
                onEndSession={() => void handleEndSession()}
              />
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
