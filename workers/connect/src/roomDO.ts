// SQLite-backed Durable Object for a single MejaVision Connect demo room.
// Uses Cloudflare WebSocket Hibernation API, atomic synchronous SQLite persistence
// before broadcast, SHA-256 hashed credentials, single-use 2-min invitations,
// pairing-phrase role grants, and alarm-driven cleanup.

import { DurableObject } from "cloudflare:workers";
import { createInitialRoomState, isJoinableTableId } from "../../../src/lib/connect/fixture";
import { projectRoomForParticipant } from "../../../src/lib/connect/projections";
import { applyConnectCommand } from "../../../src/lib/connect/reducer";
import {
  CONNECT_CONSTANTS,
  CONNECT_PROTOCOL_VERSION,
  type CommandActor,
  type ConnectCommand,
  type InviteInfo,
  type JoinableRole,
  type JoinableTableId,
  type RoomState,
} from "../../../src/lib/connect/types";

export interface RelayEnv {
  CONNECT_ROOMS: DurableObjectNamespace<ConnectRoomDO>;
  ALLOWED_ORIGINS: string;
}

interface SocketAttachment {
  authenticated: boolean;
  participantId: string | null;
  connectedAtMs: number;
  lastSeenAtMs: number;
  msgCount: number;
  windowStartMs: number;
}

const PAIRING_ADJECTIVES = [
  "Amber", "Cedar", "Coral", "Golden", "Ivory", "Jade", "Linen", "Maple",
  "Olive", "Pebble", "Saffron", "Warm", "Velvet", "Citrus", "Breeze", "Timber",
];
const PAIRING_NOUNS = [
  "Lotus", "Kettle", "Lantern", "Bistro", "Roast", "Table", "Mint", "Ginger",
  "Cinnamon", "Teacup", "Mocha", "Bamboo", "Clove", "Plate", "Nutmeg", "Aroma",
];

const MAX_MESSAGE_BYTES = 8 * 1024;
const UNAUTH_TIMEOUT_MS = 6_000;
const RATE_WINDOW_MS = 10_000;
const MAX_MSGS_PER_WINDOW = 35;

function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomPairingPhrase(): string {
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  return `${PAIRING_ADJECTIVES[bytes[0] % PAIRING_ADJECTIVES.length]} ${PAIRING_NOUNS[bytes[1] % PAIRING_NOUNS.length]}`;
}

async function sha256Hex(raw: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isJoinableRole(v: unknown): v is JoinableRole {
  return v === "customer" || v === "waiter" || v === "manager";
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export class ConnectRoomDO extends DurableObject<RelayEnv> {
  constructor(ctx: DurableObjectState, env: RelayEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          state_json TEXT NOT NULL,
          host_token_hash TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS invites (
          token_hash TEXT PRIMARY KEY,
          table_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          redeemed_at INTEGER,
          invalidated INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS credentials (
          token_hash TEXT PRIMARY KEY,
          participant_id TEXT NOT NULL,
          role TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0
        );
      `);
    });
  }

  private loadRoomMeta(): { state: RoomState; hostTokenHash: string; expiresAt: number } | null {
    const rows = this.ctx.storage.sql
      .exec<{ state_json: string; host_token_hash: string; expires_at: number }>(
        "SELECT state_json, host_token_hash, expires_at FROM room_meta WHERE id = 1",
      )
      .toArray();
    if (rows.length === 0) return null;
    return {
      state: JSON.parse(rows[0].state_json) as RoomState,
      hostTokenHash: rows[0].host_token_hash,
      expiresAt: rows[0].expires_at,
    };
  }

  private saveState(state: RoomState, hostTokenHash: string) {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO room_meta (id, state_json, host_token_hash, expires_at) VALUES (1, ?, ?, ?)",
      JSON.stringify(state),
      hostTokenHash,
      state.expiresAtMs,
    );
  }

  private async scheduleNextAlarm(expiresAtMs: number) {
    const now = Date.now();
    const sockets = this.ctx.getWebSockets();
    const nextCheck =
      sockets.length > 0 ? Math.min(expiresAtMs, now + 15_000) : expiresAtMs;
    await this.ctx.storage.setAlarm(Math.max(now + 1_000, nextCheck));
  }

  private async createFreshInvite(roomId: string, tableId: JoinableTableId, nowMs: number): Promise<InviteInfo> {
    // Invalidate previous unredeemed invitations whenever a fresh invite is minted
    this.ctx.storage.sql.exec("UPDATE invites SET invalidated = 1 WHERE redeemed_at IS NULL");
    const inviteToken = randomBase64Url(24);
    const tokenHash = await sha256Hex(inviteToken);
    const expiresAtMs = nowMs + CONNECT_CONSTANTS.inviteTtlMs;
    this.ctx.storage.sql.exec(
      "INSERT INTO invites (token_hash, table_id, expires_at, redeemed_at, invalidated) VALUES (?, ?, ?, NULL, 0)",
      tokenHash,
      tableId,
      expiresAtMs,
    );
    const meta = this.loadRoomMeta();
    const tbl = meta?.state.tables[tableId];
    return {
      inviteToken,
      roomId,
      tableId,
      tableName: tbl?.name ?? tableId,
      zone: tbl?.zone ?? "A",
      expiresAtMs,
      active: true,
    };
  }

  private purgeAllRoomData(closeCode: number, reason: string) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(closeCode, reason);
      } catch {
        // ignore
      }
    }
    this.ctx.storage.sql.exec("DELETE FROM invites; DELETE FROM credentials; DELETE FROM room_meta;");
  }

  private broadcastSnapshots(state: RoomState, nowMs: number) {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.authenticated || !att.participantId) continue;
      const view = projectRoomForParticipant(state, att.participantId, nowMs);
      try {
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "SNAPSHOT", view }));
      } catch {
        // Socket closing; handled on close
      }
    }
  }

  private closeSocketsForParticipant(participantId: string, code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.participantId === participantId) {
        try {
          ws.close(code, reason);
        } catch {
          // ignore
        }
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const nowMs = Date.now();

    // 1. Initialize room (called by Worker entry on POST /rooms)
    if (request.method === "POST" && url.pathname === "/init") {
      const body = (await request.json().catch(() => ({}))) as {
        roomId?: string;
        tableId?: unknown;
      };
      const roomId = body.roomId?.trim();
      if (!roomId) return jsonResponse({ error: "Missing roomId" }, 400);
      const tableId: JoinableTableId = isJoinableTableId(body.tableId) ? body.tableId : "T1";

      const hostParticipantId = `host_${randomBase64Url(8)}`;
      const hostToken = randomBase64Url(32);
      const hostTokenHash = await sha256Hex(hostToken);

      const state = createInitialRoomState({
        roomId,
        runId: `run_${nowMs.toString(36)}_1`,
        nowMs,
        mode: "relay",
        hostParticipantId,
        inviteTableId: tableId,
      });

      this.saveState(state, hostTokenHash);
      const invite = await this.createFreshInvite(roomId, tableId, nowMs);
      await this.scheduleNextAlarm(state.expiresAtMs);

      return jsonResponse({
        roomId,
        hostParticipantId,
        hostToken,
        expiresAtMs: state.expiresAtMs,
        invite,
      });
    }

    // Load & validate existing room for all subsequent endpoints
    const meta = this.loadRoomMeta();
    if (!meta) {
      return jsonResponse({ error: "Demo room not found or already closed." }, 404);
    }
    if (meta.state.ended || nowMs >= meta.expiresAt) {
      this.purgeAllRoomData(4410, "Demo session expired.");
      return jsonResponse({ error: "Demo session has expired or ended." }, 410);
    }

    // 2. Host mints/rotates invitation
    if (request.method === "POST" && url.pathname === "/invite") {
      const authHeader = request.headers.get("Authorization") ?? "";
      const rawToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      if (!rawToken || (await sha256Hex(rawToken)) !== meta.hostTokenHash) {
        return jsonResponse({ error: "Unauthorized host credential." }, 401);
      }

      const body = (await request.json().catch(() => ({}))) as { tableId?: unknown };
      const tableId: JoinableTableId = isJoinableTableId(body.tableId)
        ? body.tableId
        : meta.state.inviteTableId;

      if (tableId !== meta.state.inviteTableId) {
        meta.state.inviteTableId = tableId;
        meta.state.revision += 1;
        this.saveState(meta.state, meta.hostTokenHash);
        this.broadcastSnapshots(meta.state, nowMs);
      }

      const invite = await this.createFreshInvite(meta.state.roomId, tableId, nowMs);
      return jsonResponse(invite);
    }

    // 3. Safe invite preview (read-only; NEVER redeems the invitation)
    if (request.method === "POST" && url.pathname === "/invite/preview") {
      const body = (await request.json().catch(() => ({}))) as { inviteToken?: string };
      const raw = body.inviteToken?.trim();
      if (!raw) return jsonResponse({ error: "Missing invitation token." }, 400);

      const tokenHash = await sha256Hex(raw);
      const rows = this.ctx.storage.sql
        .exec<{ table_id: string; expires_at: number; redeemed_at: number | null; invalidated: number }>(
          "SELECT table_id, expires_at, redeemed_at, invalidated FROM invites WHERE token_hash = ?",
          tokenHash,
        )
        .toArray();
      if (rows.length === 0) {
        return jsonResponse({ error: "Invitation not found. Ask the host for a fresh QR code." }, 404);
      }
      const inv = rows[0];
      if (inv.invalidated || inv.redeemed_at !== null) {
        return jsonResponse({ error: "This invitation was already used or replaced. Scan a fresh QR code." }, 410);
      }
      if (nowMs >= inv.expires_at) {
        return jsonResponse({ error: "This 2-minute invitation has expired. Ask the host to refresh the QR code." }, 410);
      }
      const tbl = meta.state.tables[inv.table_id];
      const info: InviteInfo = {
        inviteToken: raw,
        roomId: meta.state.roomId,
        tableId: inv.table_id as JoinableTableId,
        tableName: tbl?.name ?? inv.table_id,
        zone: tbl?.zone ?? "A",
        expiresAtMs: inv.expires_at,
        active: true,
      };
      return jsonResponse(info);
    }

    // 4. Redeem single-use invite on explicit Join click
    if (request.method === "POST" && url.pathname === "/invite/redeem") {
      const body = (await request.json().catch(() => ({}))) as {
        inviteToken?: string;
        role?: unknown;
      };
      const raw = body.inviteToken?.trim();
      if (!raw || !isJoinableRole(body.role)) {
        return jsonResponse({ error: "Valid invitation token and role are required." }, 400);
      }

      const activeMembers = Object.values(meta.state.participants).filter(
        (p) => p.approvalStatus !== "revoked" && p.approvalStatus !== "denied",
      ).length;
      if (activeMembers >= CONNECT_CONSTANTS.maxParticipants) {
        return jsonResponse({ error: "This demo room has reached its participant limit." }, 429);
      }

      const tokenHash = await sha256Hex(raw);
      const rows = this.ctx.storage.sql
        .exec<{ table_id: string; expires_at: number; redeemed_at: number | null; invalidated: number }>(
          "SELECT table_id, expires_at, redeemed_at, invalidated FROM invites WHERE token_hash = ?",
          tokenHash,
        )
        .toArray();
      if (rows.length === 0) {
        return jsonResponse({ error: "Invitation not found." }, 404);
      }
      const inv = rows[0];
      if (inv.invalidated || inv.redeemed_at !== null) {
        return jsonResponse({ error: "This invitation was already used or replaced." }, 410);
      }
      if (nowMs >= inv.expires_at) {
        return jsonResponse({ error: "This invitation has expired." }, 410);
      }

      const tableId = inv.table_id as JoinableTableId;
      const role: JoinableRole = body.role;
      const participantId = `p_${randomBase64Url(8)}`;
      const resumeToken = randomBase64Url(32);
      const resumeHash = await sha256Hex(resumeToken);

      // Customer joins immediately for their invited table; Waiter/Manager require Host approval + pairing phrase
      const needsApproval = role === "waiter" || role === "manager";
      const pairingPhrase = needsApproval ? randomPairingPhrase() : null;
      const tableName = meta.state.tables[tableId]?.name ?? tableId;

      // Mark invite single-use redeemed atomically alongside participant & credential creation
      this.ctx.storage.sql.exec(
        "UPDATE invites SET redeemed_at = ? WHERE token_hash = ?",
        nowMs,
        tokenHash,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO credentials (token_hash, participant_id, role, expires_at, revoked) VALUES (?, ?, ?, ?, 0)",
        resumeHash,
        participantId,
        role,
        meta.state.expiresAtMs,
      );

      meta.state.participants[participantId] = {
        id: participantId,
        role: needsApproval ? "customer" : "customer",
        requestedRole: needsApproval ? role : null,
        tableId: role === "customer" ? tableId : null,
        staffId: null,
        label:
          role === "customer"
            ? `Guest Phone (${tableName})`
            : role === "waiter"
              ? "Waiter Phone (Pending)"
              : "Manager Phone (Pending)",
        connected: false, // Becomes true ONLY when WebSocket authenticates!
        simulated: false,
        pairingPhrase,
        approvalStatus: needsApproval ? "pending" : "approved",
        joinedAtMs: nowMs,
        lastSeenAtMs: nowMs,
      };
      meta.state.revision += 1;
      meta.state.nextEventSeq += 1;
      meta.state.events.unshift({
        id: `ev_${meta.state.nextEventSeq}`,
        revision: meta.state.revision,
        atMs: nowMs,
        requestId: null,
        tableId: role === "customer" ? tableId : null,
        actorLabel: "MejaVision Connect",
        summary: needsApproval
          ? `Phone requested ${role} access (phrase: ${pairingPhrase}) — host approval needed.`
          : `Guest phone joined ${tableName}.`,
        visibility: needsApproval ? "manager_and_up" : "all",
      });
      if (meta.state.events.length > CONNECT_CONSTANTS.maxEvents) {
        meta.state.events.length = CONNECT_CONSTANTS.maxEvents;
      }

      this.saveState(meta.state, meta.hostTokenHash);
      this.broadcastSnapshots(meta.state, nowMs);

      return jsonResponse({
        roomId: meta.state.roomId,
        participantId,
        resumeToken,
        role,
        approvalStatus: needsApproval ? "pending" : "approved",
        tableId: role === "customer" ? tableId : null,
        pairingPhrase,
        expiresAtMs: meta.state.expiresAtMs,
      });
    }

    // 5. WebSocket upgrade (first-message auth, hibernatable)
    if (request.method === "GET" && url.pathname === "/socket") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return jsonResponse({ error: "Expected WebSocket upgrade." }, 426);
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      const attachment: SocketAttachment = {
        authenticated: false,
        participantId: null,
        connectedAtMs: nowMs,
        lastSeenAtMs: nowMs,
        msgCount: 0,
        windowStartMs: nowMs,
      };
      server.serializeAttachment(attachment);
      await this.scheduleNextAlarm(meta.state.expiresAtMs);

      return new Response(null, { status: 101, webSocket: client });
    }

    return jsonResponse({ error: "Not found" }, 404);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const nowMs = Date.now();
    const rawStr = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (rawStr.length > MAX_MESSAGE_BYTES) {
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "TOO_LARGE", message: "Message exceeds size limit." }));
      ws.close(1009, "Message too large");
      return;
    }

    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? {
      authenticated: false,
      participantId: null,
      connectedAtMs: nowMs,
      lastSeenAtMs: nowMs,
      msgCount: 0,
      windowStartMs: nowMs,
    };

    // Per-client traffic rate limit
    if (nowMs - att.windowStartMs > RATE_WINDOW_MS) {
      att.windowStartMs = nowMs;
      att.msgCount = 0;
    }
    att.msgCount += 1;
    att.lastSeenAtMs = nowMs;
    if (att.msgCount > MAX_MSGS_PER_WINDOW) {
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "RATE_LIMITED", message: "Too many messages. Slow down slightly." }));
      ws.serializeAttachment(att);
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawStr) as Record<string, unknown>;
    } catch {
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "BAD_JSON", message: "Malformed JSON message." }));
      return;
    }

    const meta = this.loadRoomMeta();
    if (!meta || meta.state.ended || nowMs >= meta.expiresAt) {
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "ROOM_EXPIRED", message: "This demo session has ended or expired." }));
      ws.close(4410, "Session expired");
      return;
    }

    // First message MUST authenticate the socket
    if (!att.authenticated) {
      if (parsed.type !== "AUTH" || typeof parsed.token !== "string" || !parsed.token.trim()) {
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "UNAUTHORIZED", message: "Authentication required on first message." }));
        ws.close(4401, "Unauthorized");
        return;
      }

      const tokenHash = await sha256Hex(parsed.token.trim());
      let participantId: string | null = null;

      if (tokenHash === meta.hostTokenHash) {
        const host = Object.values(meta.state.participants).find((p) => p.role === "host");
        participantId = host?.id ?? null;
      } else {
        const credRows = this.ctx.storage.sql
          .exec<{ participant_id: string; expires_at: number; revoked: number }>(
            "SELECT participant_id, expires_at, revoked FROM credentials WHERE token_hash = ?",
            tokenHash,
          )
          .toArray();
        if (credRows.length > 0 && !credRows[0].revoked && nowMs < credRows[0].expires_at) {
          participantId = credRows[0].participant_id;
        }
      }

      if (!participantId || !meta.state.participants[participantId]) {
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "UNAUTHORIZED", message: "Invalid or expired session credential." }));
        ws.close(4401, "Invalid credential");
        return;
      }

      const participant = meta.state.participants[participantId];
      if (participant.approvalStatus === "revoked" || participant.approvalStatus === "denied") {
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "REVOKED", message: "Access to this room was removed by the host." }));
        ws.close(4403, "Access revoked");
        return;
      }

      att.authenticated = true;
      att.participantId = participantId;
      ws.serializeAttachment(att);

      participant.connected = true;
      participant.lastSeenAtMs = nowMs;
      meta.state.revision += 1;
      this.saveState(meta.state, meta.hostTokenHash);
      this.broadcastSnapshots(meta.state, nowMs);
      await this.scheduleNextAlarm(meta.state.expiresAtMs);
      return;
    }

    // Authenticated messages
    ws.serializeAttachment(att);
    const participantId = att.participantId!;
    const participant = meta.state.participants[participantId];
    if (!participant || participant.approvalStatus === "revoked") {
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "REVOKED", message: "Access removed by host." }));
      ws.close(4403, "Access revoked");
      return;
    }

    if (parsed.type === "PING") {
      participant.lastSeenAtMs = nowMs;
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "PONG", serverNowMs: nowMs }));
      return;
    }

    if (parsed.type === "SYNC") {
      const view = projectRoomForParticipant(meta.state, participantId, nowMs);
      ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "SNAPSHOT", view }));
      return;
    }

    if (parsed.type === "COMMAND" && typeof parsed.command === "object" && parsed.command !== null) {
      const cmd = parsed.command as ConnectCommand;
      if (
        cmd.v !== CONNECT_PROTOCOL_VERSION ||
        typeof cmd.commandId !== "string" ||
        typeof cmd.runId !== "string" ||
        typeof cmd.type !== "string"
      ) {
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "INVALID_INPUT", message: "Invalid command envelope." }));
        return;
      }

      // Derive actor strictly from authenticated session in Durable Object state
      const actor: CommandActor = {
        participantId: participant.id,
        role: participant.role,
        approvalStatus: participant.approvalStatus,
        tableId: participant.tableId,
        staffId: participant.staffId,
        label: participant.role === "host" ? "Host (Demo Manager)" : participant.label,
        source: participant.role === "host" ? "host" : "paired_phone",
      };

      const { state: nextState, result } = applyConnectCommand(meta.state, actor, cmd, nowMs);

      // Persist accepted mutation + dedupe atomically to SQLite BEFORE broadcasting!
      if (nextState !== meta.state) {
        if (cmd.type === "HOST_REMOVE_PARTICIPANT" && result.ok) {
          this.ctx.storage.sql.exec(
            "UPDATE credentials SET revoked = 1 WHERE participant_id = ?",
            cmd.participantId,
          );
        }
        if (cmd.type === "HOST_SET_INVITE_TABLE" && result.ok) {
          this.ctx.storage.sql.exec("UPDATE invites SET invalidated = 1 WHERE redeemed_at IS NULL");
        }
        this.saveState(nextState, meta.hostTokenHash);
      }

      // Send ACK to originating client
      ws.send(
        JSON.stringify({
          v: CONNECT_PROTOCOL_VERSION,
          type: "ACK",
          commandId: cmd.commandId,
          result,
        }),
      );

      // Broadcast updated role-filtered snapshots to all authenticated clients
      if (nextState !== meta.state) {
        this.broadcastSnapshots(nextState, nowMs);

        if (cmd.type === "HOST_REMOVE_PARTICIPANT" && result.ok) {
          this.closeSocketsForParticipant(cmd.participantId, 4403, "Removed by host");
        }
        if (cmd.type === "HOST_END_SESSION" && result.ok) {
          this.purgeAllRoomData(4410, "Session ended by host");
          await this.ctx.storage.deleteAlarm();
        }
      } else {
        // On conflict or stale run, send sender an authoritative fresh snapshot so it converges immediately
        const freshView = projectRoomForParticipant(meta.state, participantId, nowMs);
        ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "SNAPSHOT", view: freshView }));
      }
      return;
    }

    ws.send(JSON.stringify({ v: CONNECT_PROTOCOL_VERSION, type: "ERROR", code: "UNKNOWN_TYPE", message: "Unsupported message type." }));
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws);
  }

  private handleDisconnect(ws: WebSocket) {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.authenticated || !att.participantId) return;

    const meta = this.loadRoomMeta();
    if (!meta || meta.state.ended) return;

    // Only mark disconnected if no other active socket belongs to this participant
    const stillConnected = this.ctx.getWebSockets().some((other) => {
      if (other === ws) return false;
      const otherAtt = other.deserializeAttachment() as SocketAttachment | null;
      return otherAtt?.authenticated && otherAtt.participantId === att.participantId;
    });

    const p = meta.state.participants[att.participantId];
    if (p && !stillConnected && p.connected) {
      p.connected = false;
      meta.state.revision += 1;
      this.saveState(meta.state, meta.hostTokenHash);
      this.broadcastSnapshots(meta.state, Date.now());
    }
  }

  async alarm(): Promise<void> {
    const nowMs = Date.now();
    const meta = this.loadRoomMeta();
    if (!meta) return;

    // 1. Hard room expiration cleanup (idempotent)
    if (meta.state.ended || nowMs >= meta.expiresAt) {
      this.purgeAllRoomData(4410, "Demo session expired.");
      return;
    }

    // 2. Sweep unauthenticated or stale sockets
    let presenceChanged = false;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) continue;
      if (!att.authenticated && nowMs - att.connectedAtMs > UNAUTH_TIMEOUT_MS) {
        try {
          ws.close(4401, "Authentication timeout");
        } catch {
          // ignore
        }
        continue;
      }
      if (att.authenticated && nowMs - att.lastSeenAtMs > CONNECT_CONSTANTS.presenceTimeoutMs) {
        try {
          ws.close(4408, "Heartbeat timeout");
        } catch {
          // ignore
        }
        if (att.participantId && meta.state.participants[att.participantId]?.connected) {
          meta.state.participants[att.participantId].connected = false;
          presenceChanged = true;
        }
      }
    }

    // 3. Clean expired unredeemed invites
    this.ctx.storage.sql.exec("DELETE FROM invites WHERE expires_at < ? AND redeemed_at IS NULL", nowMs);

    if (presenceChanged) {
      meta.state.revision += 1;
      this.saveState(meta.state, meta.hostTokenHash);
      this.broadcastSnapshots(meta.state, nowMs);
    }

    await this.scheduleNextAlarm(meta.state.expiresAtMs);
  }
}
