// Real WebSocket relay transport for MejaVision Connect.
// Talks to the Cloudflare Worker + SQLite Durable Object relay with first-message
// authentication, heartbeat presence, bounded backoff reconnection, tab-scoped
// sessionStorage resume credentials, and authoritative snapshot reconciliation.

import {
  CONNECT_CONSTANTS,
  CONNECT_PROTOCOL_VERSION,
  type CommandResult,
  type ConnectCommand,
  type ConnectCommandPayload,
  type ConnectRoomView,
  type ConnectTransport,
  type ConnectionState,
  type InviteInfo,
  type JoinableRole,
  type JoinableTableId,
} from "./types";

const RESUME_KEY_PREFIX = "mv_connect_resume_v1:";

export interface StoredResumeSession {
  relayOrigin: string;
  roomId: string;
  participantId: string;
  resumeToken: string;
  role: "host" | JoinableRole;
  expiresAtMs: number;
}

export interface CreateRoomResponse {
  roomId: string;
  hostParticipantId: string;
  hostToken: string;
  expiresAtMs: number;
  invite: InviteInfo;
}

export interface RedeemInviteResponse {
  roomId: string;
  participantId: string;
  resumeToken: string;
  role: JoinableRole;
  approvalStatus: "approved" | "pending";
  tableId: JoinableTableId | null;
  pairingPhrase: string | null;
  expiresAtMs: number;
}

export function getConfiguredRelayOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_CONNECT_RELAY_ORIGIN?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function getConfiguredPublicAppOrigin(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN?.trim();
  return raw ? raw.replace(/\/+$/, "") : undefined;
}

export function toWebSocketUrl(httpOrigin: string, path: string): string {
  const u = new URL(path, httpOrigin);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.toString();
}

export function saveResumeSession(scope: "host" | "mobile", session: StoredResumeSession) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${RESUME_KEY_PREFIX}${scope}`, JSON.stringify(session));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadResumeSession(scope: "host" | "mobile"): StoredResumeSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${RESUME_KEY_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredResumeSession;
    if (!parsed?.roomId || !parsed?.resumeToken || !parsed?.relayOrigin) return null;
    if (Date.now() >= parsed.expiresAtMs) {
      window.sessionStorage.removeItem(`${RESUME_KEY_PREFIX}${scope}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearResumeSession(scope: "host" | "mobile") {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(`${RESUME_KEY_PREFIX}${scope}`);
  } catch {
    // ignore
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Relay error (HTTP ${res.status})`);
  }
  return data;
}

export async function createRelayRoom(
  relayOrigin: string,
  tableId: JoinableTableId = "T1",
): Promise<CreateRoomResponse> {
  return fetchJson<CreateRoomResponse>(`${relayOrigin}/rooms`, {
    method: "POST",
    body: JSON.stringify({ tableId }),
  });
}

export async function mintRelayInvite(
  relayOrigin: string,
  roomId: string,
  hostToken: string,
  tableId: JoinableTableId,
): Promise<InviteInfo> {
  return fetchJson<InviteInfo>(`${relayOrigin}/rooms/${encodeURIComponent(roomId)}/invite`, {
    method: "POST",
    headers: { Authorization: `Bearer ${hostToken}` },
    body: JSON.stringify({ tableId }),
  });
}

export async function previewRelayInvite(
  relayOrigin: string,
  roomId: string,
  inviteToken: string,
): Promise<InviteInfo> {
  return fetchJson<InviteInfo>(
    `${relayOrigin}/rooms/${encodeURIComponent(roomId)}/invite/preview`,
    {
      method: "POST",
      body: JSON.stringify({ inviteToken }),
    },
  );
}

export async function redeemRelayInvite(
  relayOrigin: string,
  roomId: string,
  inviteToken: string,
  role: JoinableRole,
): Promise<RedeemInviteResponse> {
  return fetchJson<RedeemInviteResponse>(
    `${relayOrigin}/rooms/${encodeURIComponent(roomId)}/invite/redeem`,
    {
      method: "POST",
      body: JSON.stringify({ inviteToken, role }),
    },
  );
}

type ServerMessage =
  | { v: 1; type: "SNAPSHOT"; view: ConnectRoomView }
  | { v: 1; type: "ACK"; commandId: string; result: CommandResult }
  | { v: 1; type: "PONG"; serverNowMs: number }
  | { v: 1; type: "ERROR"; code: string; message: string };

interface PendingAck {
  resolve: (r: CommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
  cmd: ConnectCommand;
}

function makeCommandId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `cmd_${rand}`;
}

export class RelayConnectTransport implements ConnectTransport {
  readonly mode = "relay" as const;
  private ws: WebSocket | null = null;
  private view: ConnectRoomView | null = null;
  private state: ConnectionState = "connecting";
  private listeners = new Set<() => void>();
  private pendingAcks = new Map<string, PendingAck>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closedManually = false;
  private lastError: string | null = null;

  constructor(
    private readonly opts: {
      relayOrigin: string;
      roomId: string;
      token: string;
      isHost: boolean;
      onAuthRejected?: (reason: string) => void;
    },
  ) {
    this.connect();
  }

  getConnectionState(): ConnectionState {
    return this.state;
  }

  getView(): ConnectRoomView | null {
    return this.view;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  private deriveConnectedState(view: ConnectRoomView | null): ConnectionState {
    if (view?.room.ended) return "ended";
    if (!this.opts.isHost) return "paired";
    const remoteConnected =
      view?.participants.some(
        (p) => p.role !== "host" && p.connected && p.approvalStatus !== "revoked" && p.approvalStatus !== "denied",
      ) ?? false;
    return remoteConnected ? "paired" : "waiting_for_phone";
  }

  private connect() {
    if (this.closedManually) return;
    this.clearTimers();

    const wsUrl = toWebSocketUrl(
      this.opts.relayOrigin,
      `/rooms/${encodeURIComponent(this.opts.roomId)}/socket`,
    );

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.lastError = "Unable to open WebSocket connection to relay.";
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      // Authenticate on first message — never place credentials in URL query parameters
      socket.send(
        JSON.stringify({
          v: CONNECT_PROTOCOL_VERSION,
          type: "AUTH",
          token: this.opts.token,
        }),
      );
      this.heartbeatTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "PING" }));
        }
      }, CONNECT_CONSTANTS.heartbeatIntervalMs);
    };

    socket.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }

      if (msg.type === "SNAPSHOT") {
        this.reconnectAttempts = 0;
        this.lastError = null;
        this.view = msg.view;
        this.state = this.deriveConnectedState(msg.view);
        if (msg.view.room.ended || msg.view.viewer.approvalStatus === "revoked") {
          this.closedManually = true;
          this.state = "ended";
        }
        this.emit();
        return;
      }

      if (msg.type === "ACK") {
        const pending = this.pendingAcks.get(msg.commandId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingAcks.delete(msg.commandId);
          pending.resolve(msg.result);
        }
        return;
      }

      if (msg.type === "ERROR") {
        this.lastError = msg.message;
        if (
          msg.code === "UNAUTHORIZED" ||
          msg.code === "ROOM_ENDED" ||
          msg.code === "ROOM_EXPIRED" ||
          msg.code === "REVOKED"
        ) {
          this.closedManually = true;
          this.state = "ended";
          this.opts.onAuthRejected?.(msg.message);
        }
        this.emit();
      }
    };

    socket.onclose = (ev) => {
      this.clearTimers();
      this.rejectAllPending("Connection interrupted; reconnecting to reconcile state.");
      if (this.closedManually) {
        this.emit();
        return;
      }
      if (ev.code === 4401 || ev.code === 4403 || ev.code === 4410) {
        this.closedManually = true;
        this.state = "ended";
        this.lastError = ev.reason || "Session is no longer active.";
        this.opts.onAuthRejected?.(this.lastError);
        this.emit();
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose handles backoff & UI state transition
    };
  }

  private scheduleReconnect() {
    if (this.closedManually) return;
    this.reconnectAttempts += 1;
    this.state = this.reconnectAttempts > 6 ? "offline" : "reconnecting";
    this.emit();

    const baseMs = Math.min(8_000, 500 * Math.pow(1.7, Math.min(this.reconnectAttempts - 1, 6)));
    const jitter = Math.round(Math.random() * 350);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, baseMs + jitter);
  }

  retryNow() {
    if (this.closedManually) return;
    this.reconnectAttempts = 0;
    this.state = "reconnecting";
    this.emit();
    this.connect();
  }

  async sendCommand(
    payload: ConnectCommandPayload,
    expectedVersion?: number,
    existingCommandId?: string,
  ): Promise<CommandResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.view) {
      return {
        ok: false,
        code: "INVALID_STATE",
        message: "Connection is reconnecting — wait for sync before sending new actions.",
        revision: this.view?.room.revision ?? 0,
      };
    }

    const commandId = existingCommandId ?? makeCommandId();
    const cmd: ConnectCommand = {
      ...payload,
      v: CONNECT_PROTOCOL_VERSION,
      commandId,
      runId: this.view.room.runId,
      expectedVersion,
    };

    return new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(commandId);
        // Request a fresh authoritative snapshot to reconcile uncertain state
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "SYNC" }));
        }
        resolve({
          ok: false,
          code: "INVALID_STATE",
          message: "Confirmation timed out — synced latest room state.",
          revision: this.view?.room.revision ?? 0,
        });
      }, 6_000);

      this.pendingAcks.set(commandId, { resolve, timer, cmd });
      this.ws!.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "COMMAND", command: cmd }));
    });
  }

  private rejectAllPending(message: string) {
    for (const [id, p] of this.pendingAcks.entries()) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, code: "INVALID_STATE", message, revision: this.view?.room.revision ?? 0 });
      this.pendingAcks.delete(id);
    }
  }

  private clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  disconnect() {
    this.closedManually = true;
    this.clearTimers();
    this.rejectAllPending("Disconnected.");
    try {
      this.ws?.close(1000, "Client left");
    } catch {
      // ignore
    }
    this.ws = null;
  }
}
