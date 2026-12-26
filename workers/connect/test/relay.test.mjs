// Real integration test for MejaVision Connect Cloudflare Worker + SQLite Durable Object.
// Spawns an isolated local `wrangler dev --local` server and exercises real HTTP & WebSockets.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_DIR = path.resolve(__dirname, "..");
const PORT = 8799;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:3001";

let wranglerProc = null;

async function waitForHealth(timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Timed out waiting for local Wrangler relay to become ready");
}

function connectSocket(roomId, token, origin = ORIGIN) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/rooms/${roomId}/socket`, {
      headers: { Origin: origin },
    });
    const snapshots = [];
    const acks = new Map();
    const errors = [];
    const waiters = [];

    const notify = () => {
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred()) {
          const w = waiters.splice(i, 1)[0];
          w.resolve();
        }
      }
    };

    ws.addEventListener("open", () => {
      if (token) {
        ws.send(JSON.stringify({ v: 1, type: "AUTH", token }));
      }
      resolve({
        ws,
        snapshots,
        errors,
        latest: () => snapshots[snapshots.length - 1] ?? null,
        waitFor: (pred, timeoutMs = 6000) =>
          new Promise((res, rej) => {
            if (pred()) return res();
            const timer = setTimeout(() => rej(new Error("Timed out waiting for socket state")), timeoutMs);
            waiters.push({
              pred,
              resolve: () => {
                clearTimeout(timer);
                res();
              },
            });
          }),
        sendCommand: (command) =>
          new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`ACK timeout for ${command.commandId}`)), 5000);
            acks.set(command.commandId, (result) => {
              clearTimeout(timer);
              res(result);
            });
            ws.send(JSON.stringify({ v: 1, type: "COMMAND", command }));
          }),
        close: () => ws.close(),
      });
    });

    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "SNAPSHOT") {
        snapshots.push(msg.view);
      } else if (msg.type === "ACK") {
        const fn = acks.get(msg.commandId);
        if (fn) {
          acks.delete(msg.commandId);
          fn(msg.result);
        }
      } else if (msg.type === "ERROR") {
        errors.push(msg);
      }
      notify();
    });

    ws.addEventListener("error", (err) => reject(err));
  });
}

async function apiJson(pathname, { method = "POST", body, token, origin = ORIGIN } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  const isWin = process.platform === "win32";
  wranglerProc = spawn(
    isWin ? "npx.cmd" : "npx",
    ["wrangler", "dev", "--port", String(PORT), "--ip", "127.0.0.1", "--local"],
    {
      cwd: WORKER_DIR,
      stdio: "pipe",
      shell: isWin,
    },
  );
  await waitForHealth();
});

after(() => {
  if (wranglerProc?.pid) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(wranglerProc.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      wranglerProc.kill("SIGKILL");
    }
    wranglerProc = null;
  }
});

test("rejects disallowed origin with 403", async () => {
  const res = await apiJson("/rooms", { body: { tableId: "T1" }, origin: "https://evil.example.com" });
  assert.equal(res.status, 403);
});

test("full real WebSocket round trip: invite preview/redeem, customer request, modified 5% voucher, waiter role grant & completion, reconnect, and end session", async () => {
  // 1. Host creates room
  const created = await apiJson("/rooms", { body: { tableId: "T1" } });
  assert.equal(created.status, 200);
  const { roomId, hostToken, invite } = created.data;
  assert.equal(invite.tableId, "T1");

  const host = await connectSocket(roomId, hostToken);
  await host.waitFor(() => host.latest() !== null);
  assert.equal(host.latest().room.roomId, roomId);

  // 2. Safe preview does NOT redeem the invite
  const preview1 = await apiJson(`/rooms/${roomId}/invite/preview`, {
    body: { inviteToken: invite.inviteToken },
  });
  assert.equal(preview1.status, 200);
  assert.equal(preview1.data.tableName, "Meja 1");

  const preview2 = await apiJson(`/rooms/${roomId}/invite/preview`, {
    body: { inviteToken: invite.inviteToken },
  });
  assert.equal(preview2.status, 200);

  // 3. Customer redeems single-use invite; second redeem must fail (410)
  const redeemed = await apiJson(`/rooms/${roomId}/invite/redeem`, {
    body: { inviteToken: invite.inviteToken, role: "customer" },
  });
  assert.equal(redeemed.status, 200);
  assert.equal(redeemed.data.approvalStatus, "approved");

  const secondRedeem = await apiJson(`/rooms/${roomId}/invite/redeem`, {
    body: { inviteToken: invite.inviteToken, role: "customer" },
  });
  assert.equal(secondRedeem.status, 410);

  // 4. Customer connects via WebSocket & sends "Where's my order?"
  const customer = await connectSocket(roomId, redeemed.data.resumeToken);
  await customer.waitFor(() => customer.latest()?.customerTable?.id === "T1");
  await host.waitFor(() =>
    host.latest().participants.some((p) => p.role === "customer" && p.connected),
  );

  const reqAck = await customer.sendCommand({
    v: 1,
    commandId: "cmd_req_1",
    runId: customer.latest().room.runId,
    type: "CREATE_REQUEST",
    kind: "late_order",
  });
  assert.equal(reqAck.ok, true);
  const reqId = reqAck.requestId;

  // Host receives request immediately without refresh
  await host.waitFor(() => host.latest().requests.some((r) => r.id === reqId));
  assert.equal(host.latest().requests[0].voucher.status, "pending");
  // Customer does NOT see pending offer or other tables
  assert.equal(customer.latest().customerRequests[0].approvedOffer, null);
  assert.equal(customer.latest().tables.length, 0);

  // 5. Host modifies voucher to 5% (Rp12.750) and approves -> reaches customer phone
  const vAck = await host.sendCommand({
    v: 1,
    commandId: "cmd_voucher_5",
    runId: host.latest().room.runId,
    type: "MANAGER_DECIDE_VOUCHER",
    requestId: reqId,
    decision: "approve",
    pct: 5,
    expectedVersion: 1,
  });
  assert.equal(vAck.ok, true);
  await customer.waitFor(() => customer.latest().customerRequests[0]?.approvedOffer?.amountIdr === 12_750);
  assert.equal(customer.latest().customerRequests[0].approvedOffer.pct, 5);

  // 6. Second phone joins as Waiter -> pending pairing phrase -> blocked before host approval!
  const waiterInvite = await apiJson(`/rooms/${roomId}/invite`, {
    token: hostToken,
    body: { tableId: "T1" },
  });
  assert.equal(waiterInvite.status, 200);
  const waiterRedeem = await apiJson(`/rooms/${roomId}/invite/redeem`, {
    body: { inviteToken: waiterInvite.data.inviteToken, role: "waiter" },
  });
  assert.equal(waiterRedeem.status, 200);
  assert.equal(waiterRedeem.data.approvalStatus, "pending");
  assert.ok(waiterRedeem.data.pairingPhrase);

  const waiter = await connectSocket(roomId, waiterRedeem.data.resumeToken);
  await waiter.waitFor(() => waiter.latest()?.viewer.approvalStatus === "pending");

  // Unapproved waiter cannot accept tasks
  const deniedAct = await waiter.sendCommand({
    v: 1,
    commandId: "cmd_waiter_early",
    runId: host.latest().room.runId,
    type: "WAITER_ACCEPT",
    requestId: reqId,
  });
  assert.equal(deniedAct.ok, false);
  assert.equal(deniedAct.code, "UNAUTHORIZED");

  // Host approves waiter -> waiter receives assigned task and completes it
  const grantAck = await host.sendCommand({
    v: 1,
    commandId: "cmd_grant_waiter",
    runId: host.latest().room.runId,
    type: "HOST_RESOLVE_ROLE_REQUEST",
    participantId: waiterRedeem.data.participantId,
    allow: true,
    staffId: "S_BUDI",
  });
  assert.equal(grantAck.ok, true);
  await waiter.waitFor(() => waiter.latest().viewer.approvalStatus === "approved");
  assert.equal(waiter.latest().waiterTasks.length, 1);

  assert.equal(
    (
      await waiter.sendCommand({
        v: 1,
        commandId: "cmd_accept_1",
        runId: waiter.latest().room.runId,
        type: "WAITER_ACCEPT",
        requestId: reqId,
      })
    ).ok,
    true,
  );
  await customer.waitFor(() => customer.latest().customerRequests[0].serviceStatus === "on_the_way");

  assert.equal(
    (
      await waiter.sendCommand({
        v: 1,
        commandId: "cmd_complete_1",
        runId: waiter.latest().room.runId,
        type: "WAITER_COMPLETE",
        requestId: reqId,
      })
    ).ok,
    true,
  );
  await customer.waitFor(() => customer.latest().customerRequests[0].serviceStatus === "awaiting_customer");

  // 7. Disconnect & reconnect Customer with resumeToken -> converges cleanly and confirms "All good"
  customer.close();
  const customerReconnected = await connectSocket(roomId, redeemed.data.resumeToken);
  await customerReconnected.waitFor(
    () => customerReconnected.latest()?.customerRequests[0]?.serviceStatus === "awaiting_customer",
  );

  assert.equal(
    (
      await customerReconnected.sendCommand({
        v: 1,
        commandId: "cmd_confirm_1",
        runId: customerReconnected.latest().room.runId,
        type: "CUSTOMER_CONFIRM",
        requestId: reqId,
      })
    ).ok,
    true,
  );
  await host.waitFor(() => host.latest().requests[0].serviceStatus === "resolved");
  assert.equal(host.latest().requests[0].voucher.committedAmountIdr, 12_750);

  // 8. End session -> purges room data
  assert.equal(
    (
      await host.sendCommand({
        v: 1,
        commandId: "cmd_end",
        runId: host.latest().room.runId,
        type: "HOST_END_SESSION",
      })
    ).ok,
    true,
  );

  const afterEnd = await apiJson(`/rooms/${roomId}/invite/preview`, {
    body: { inviteToken: invite.inviteToken },
  });
  assert.equal(afterEnd.status, 404);

  host.close();
  waiter.close();
  customerReconnected.close();
});

test("room isolation: two rooms never leak events or state across sessions", async () => {
  const roomA = await apiJson("/rooms", { body: { tableId: "T1" } });
  const roomB = await apiJson("/rooms", { body: { tableId: "T3" } });

  const hostA = await connectSocket(roomA.data.roomId, roomA.data.hostToken);
  const hostB = await connectSocket(roomB.data.roomId, roomB.data.hostToken);
  await Promise.all([
    hostA.waitFor(() => hostA.latest() !== null),
    hostB.waitFor(() => hostB.latest() !== null),
  ]);

  const resA = await hostA.sendCommand({
    v: 1,
    commandId: "cmd_iso_a",
    runId: hostA.latest().room.runId,
    type: "CREATE_REQUEST",
    kind: "late_order",
    tableId: "T1",
    asSampleGuest: true,
  });
  assert.equal(resA.ok, true);
  await hostA.waitFor(() => hostA.latest().requests.length === 1);

  // Small settle window to prove Room B receives zero cross-room events
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(hostB.latest().requests.length, 0);

  hostA.close();
  hostB.close();
});
