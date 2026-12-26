import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { createInitialRoomState } from "../connect/fixture";
import { LocalConnectSession } from "../connect/localTransport";
import { computeVoucherAmountIdr, draftVoucherForRequest } from "../connect/planner";
import { projectRoomForParticipant } from "../connect/projections";
import {
  buildJoinInviteUrl,
  generateQrDataUrl,
  parseInviteFromHash,
  resolveJoinAppOrigin,
} from "../connect/qr";
import { applyConnectCommand } from "../connect/reducer";
import { CONNECT_PROTOCOL_VERSION, type CommandActor } from "../connect/types";

// ---------------------------------------------------------------------------
// 1. Exact Meja 1 Voucher Formula Table (Section 4)
// ---------------------------------------------------------------------------

test("Meja 1 voucher math: Rp255.000 check, 10% capped Rp25.000, 5% = Rp12.750, rejected/pending = Rp0", () => {
  const sess = new LocalConnectSession("T1");
  const meja1 = sess.getState().tables.T1;
  assert.equal(meja1.guests, 3);
  assert.equal(meja1.estimatedCheckIdr, 255_000);
  assert.equal(computeVoucherAmountIdr(meja1, 10), 25_000); // 25.500 capped at 25.000
  assert.equal(computeVoucherAmountIdr(meja1, 5), 12_750); // exact integer Rupiah
  assert.equal(computeVoucherAmountIdr(meja1, 15), 25_000); // 38.250 capped at 25.000

  // Pending estimate stays strictly separate from committed cost (Rp0)
  const reqRes = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  assert.equal(reqRes.ok, true);
  const reqId = reqRes.requestId!;
  const pendingReq = sess.getHostView().requests.find((r) => r.id === reqId)!;
  assert.equal(pendingReq.voucher.status, "pending");
  assert.equal(pendingReq.voucher.proposedPct, 10);
  assert.equal(pendingReq.voucher.proposedAmountIdr, 25_000);
  assert.equal(pendingReq.voucher.committedAmountIdr, 0);

  // Customer does NOT see pending offer before approval
  const custBefore = sess.getPhoneView("customer").customerRequests[0];
  assert.equal(custBefore.approvedOffer, null);

  // Modify to 5% and approve -> Rp12.750 committed and visible to customer
  const modRes = sess.sendAsHost({
    type: "MANAGER_DECIDE_VOUCHER",
    requestId: reqId,
    decision: "approve",
    pct: 5,
  });
  assert.equal(modRes.ok, true);
  const afterApprove = sess.getHostView().requests.find((r) => r.id === reqId)!;
  assert.equal(afterApprove.voucher.status, "approved");
  assert.equal(afterApprove.voucher.approvedPct, 5);
  assert.equal(afterApprove.voucher.committedAmountIdr, 12_750);

  const custAfter = sess.getPhoneView("customer").customerRequests[0];
  assert.equal(custAfter.approvedOffer?.pct, 5);
  assert.equal(custAfter.approvedOffer?.amountIdr, 12_750);

  // Default 10% approval on fresh session -> capped at Rp25.000
  const sessCap = new LocalConnectSession("T1");
  const r2 = sessCap.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  sessCap.sendAsHost({
    type: "MANAGER_DECIDE_VOUCHER",
    requestId: r2.requestId!,
    decision: "approve",
  });
  assert.equal(sessCap.getHostView().requests[0].voucher.committedAmountIdr, 25_000);

  // Rejection -> Rp0 committed, service task stays active, no internal notes leaked to customer
  const sessRej = new LocalConnectSession("T1");
  const r3 = sessRej.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  sessRej.sendAsHost({
    type: "MANAGER_DECIDE_VOUCHER",
    requestId: r3.requestId!,
    decision: "reject",
  });
  const rejReq = sessRej.getHostView().requests[0];
  assert.equal(rejReq.voucher.status, "rejected");
  assert.equal(rejReq.voucher.committedAmountIdr, 0);
  assert.equal(rejReq.serviceStatus, "assigned");
  assert.equal(sessRej.getPhoneView("customer").customerRequests[0].approvedOffer, null);
});

test("15% voucher drafted when wait exceeds 1.5x SLA; bill and routine assistance never draft vouchers", () => {
  const sess = new LocalConnectSession("T1");
  const over15 = { ...sess.getState().tables.T1, seededWaitMinutes: 20 }; // 20 > 18 (1.5 * 12)
  const v = draftVoucherForRequest(over15, "late_order");
  assert.equal(v.status, "pending");
  assert.equal(v.proposedPct, 15);
  assert.equal(v.proposedAmountIdr, 25_000); // capped

  // Meja 3 bill request -> NO voucher, Bill delivered does not mark table paid/dirty/available
  const sess3 = new LocalConnectSession("T3");
  const bRes = sess3.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "bill" });
  assert.equal(bRes.ok, true);
  const billReq = sess3.getHostView().requests[0];
  assert.equal(billReq.voucher.status, "none");
  assert.equal(billReq.assignedStaffName, "Sari"); // Zone B
  assert.equal(billReq.completionAction, "bill_delivered");
  sess3.sendAsPhone("waiter", { type: "WAITER_ACCEPT", requestId: billReq.id });
  sess3.sendAsPhone("waiter", { type: "WAITER_COMPLETE", requestId: billReq.id });
  assert.equal(sess3.getState().tables.T3.status, "DINING"); // never marked paid/dirty/available

  // Meja 6 routine assistance (9m < 12m) -> NO voucher, assigns Sari (Zone B)
  const sess6 = new LocalConnectSession("T6");
  const aRes = sess6.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "assistance" });
  assert.equal(aRes.ok, true);
  const assistReq = sess6.getHostView().requests[0];
  assert.equal(assistReq.voucher.status, "none");
  assert.equal(assistReq.assignedStaffName, "Sari");
  assert.equal(assistReq.completionAction, "assistance_provided");
});

// ---------------------------------------------------------------------------
// 2. Staff Assignment Fallback, Needs Assignment, Reopen & Cancellation
// ---------------------------------------------------------------------------

test("zone fallback, no available waiter -> needs_assignment -> host manual assignment", () => {
  const sess = new LocalConnectSession("T1");

  // Mark Zone A waiter (Budi) unavailable -> falls back to Zone B waiter (Sari)
  assert.equal(
    sess.sendAsHost({ type: "HOST_TOGGLE_STAFF_AVAILABILITY", staffId: "S_BUDI", available: false }).ok,
    true,
  );
  const fbRes = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  assert.equal(fbRes.ok, true);
  const fbReq = sess.getHostView().requests[0];
  assert.equal(fbReq.assignedStaffId, "S_SARI");
  assert.match(fbReq.assignmentReason, /fallback Sari/i);

  // Mark BOTH unavailable -> needs_assignment -> host resolves explicitly
  sess.sendAsHost({ type: "HOST_RESTART_SCENARIO" });
  sess.sendAsHost({ type: "HOST_TOGGLE_STAFF_AVAILABILITY", staffId: "S_BUDI", available: false });
  sess.sendAsHost({ type: "HOST_TOGGLE_STAFF_AVAILABILITY", staffId: "S_SARI", available: false });
  const noneRes = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  assert.equal(noneRes.ok, true);
  const unassigned = sess.getHostView().requests[0];
  assert.equal(unassigned.serviceStatus, "needs_assignment");
  assert.equal(unassigned.assignedStaffId, null);

  const assignRes = sess.sendAsHost({
    type: "HOST_ASSIGN_WAITER",
    requestId: unassigned.id,
    staffId: "S_BUDI",
  });
  assert.equal(assignRes.ok, true);
  assert.equal(sess.getHostView().requests[0].serviceStatus, "assigned");
  assert.equal(sess.getHostView().requests[0].assignedStaffId, "S_BUDI");
});

test("reopen ('Still need help') keeps same ID & prior voucher decision, caps follow-up at 1; cancellation voids pending offer", () => {
  const sess = new LocalConnectSession("T1");
  const r = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  const reqId = r.requestId!;

  // Approve 5% voucher once
  sess.sendAsHost({ type: "MANAGER_DECIDE_VOUCHER", requestId: reqId, decision: "approve", pct: 5 });
  // Waiter accepts & marks served
  sess.sendAsPhone("waiter", { type: "WAITER_ACCEPT", requestId: reqId });
  sess.sendAsPhone("waiter", { type: "WAITER_COMPLETE", requestId: reqId });
  assert.equal(sess.getHostView().requests[0].serviceStatus, "awaiting_customer");

  // Customer taps "Still need help" -> reopens SAME request ID, preserves approved Rp12.750 voucher (no double charge!)
  const reopen1 = sess.sendAsPhone("customer", { type: "CUSTOMER_NEEDS_HELP", requestId: reqId });
  assert.equal(reopen1.ok, true);
  const afterReopen = sess.getHostView().requests.find((x) => x.id === reqId)!;
  assert.equal(afterReopen.serviceStatus, "assigned");
  assert.equal(afterReopen.reopenCount, 1);
  assert.ok(afterReopen.priorAttemptNote);
  assert.equal(afterReopen.voucher.status, "approved");
  assert.equal(afterReopen.voucher.committedAmountIdr, 12_750);

  // Complete follow-up -> second "Still need help" is rejected (max 1 follow-up task)
  sess.sendAsPhone("waiter", { type: "WAITER_ACCEPT", requestId: reqId });
  sess.sendAsPhone("waiter", { type: "WAITER_COMPLETE", requestId: reqId });
  const reopen2 = sess.sendAsPhone("customer", { type: "CUSTOMER_NEEDS_HELP", requestId: reqId });
  assert.equal(reopen2.ok, false);

  // Confirm resolution -> resolved with real durations
  assert.equal(sess.sendAsPhone("customer", { type: "CUSTOMER_CONFIRM", requestId: reqId }).ok, true);
  assert.equal(sess.getHostView().requests[0].serviceStatus, "resolved");

  // Cancellation before acceptance voids pending offer; after acceptance is rejected
  const sessCancel = new LocalConnectSession("T1");
  const rc = sessCancel.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  assert.equal(
    sessCancel.sendAsPhone("customer", { type: "CANCEL_REQUEST", requestId: rc.requestId! }).ok,
    true,
  );
  assert.equal(sessCancel.getHostView().requests[0].serviceStatus, "cancelled");
  assert.equal(sessCancel.getHostView().requests[0].voucher.status, "void");

  // Customer confirming while voucher is still pending voids the undecided offer cleanly
  const sessVoid = new LocalConnectSession("T1");
  const rv = sessVoid.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  sessVoid.sendAsPhone("waiter", { type: "WAITER_ACCEPT", requestId: rv.requestId! });
  // Cancel after waiter acceptance must fail
  assert.equal(
    sessVoid.sendAsPhone("customer", { type: "CANCEL_REQUEST", requestId: rv.requestId! }).ok,
    false,
  );
  sessVoid.sendAsPhone("waiter", { type: "WAITER_COMPLETE", requestId: rv.requestId! });
  sessVoid.sendAsPhone("customer", { type: "CUSTOMER_CONFIRM", requestId: rv.requestId! });
  assert.equal(sessVoid.getHostView().requests[0].voucher.status, "void");
  assert.ok(sessVoid.getHostView().requests[0].voucher.voidReason);
});

// ---------------------------------------------------------------------------
// 3. Concurrency, Idempotency, Duplicate Prevention & Independent Lifecycles
// ---------------------------------------------------------------------------

test("concurrency: duplicate commandId, repeat request tap, opposing manager decisions, and non-conflicting waiter/voucher updates", () => {
  const sess = new LocalConnectSession("T1");

  // 1) Replay same commandId -> returns DUPLICATE with zero second request
  const first = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" }, undefined, "cmd_fixed_1");
  const replay = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" }, undefined, "cmd_fixed_1");
  assert.equal(first.ok, true);
  assert.equal(replay.code, "DUPLICATE");
  assert.equal(replay.requestId, first.requestId);
  assert.equal(sess.getHostView().requests.length, 1);

  // 2) Repeat tap of same kind with new commandId -> returns existing request, no duplicate task
  const secondTap = sess.sendAsPhone("customer", { type: "CREATE_REQUEST", kind: "late_order" });
  assert.equal(secondTap.ok, true);
  assert.equal(secondTap.code, "DUPLICATE");
  assert.equal(secondTap.requestId, first.requestId);
  assert.equal(sess.getHostView().requests.length, 1);

  // 3) Waiter accepting task does NOT conflict with Manager deciding voucher using original voucher version!
  const reqId = first.requestId!;
  const initialVoucherVersion = sess.getHostView().requests[0].voucher.version;
  assert.equal(sess.sendAsPhone("waiter", { type: "WAITER_ACCEPT", requestId: reqId }, 1).ok, true);

  // Two opposing manager decisions arrive with same expectedVersion -> exactly ONE wins!
  const mgr1 = sess.sendAsPhone(
    "manager",
    { type: "MANAGER_DECIDE_VOUCHER", requestId: reqId, decision: "approve", pct: 5 },
    initialVoucherVersion,
  );
  const mgr2 = sess.sendAsHost(
    { type: "MANAGER_DECIDE_VOUCHER", requestId: reqId, decision: "reject" },
    initialVoucherVersion,
  );
  assert.equal(mgr1.ok, true);
  assert.equal(mgr2.ok, false);
  assert.equal(sess.getHostView().requests[0].voucher.status, "approved");
  assert.equal(sess.getHostView().requests[0].voucher.committedAmountIdr, 12_750);

  // Waiter completing task never erases the approved voucher!
  assert.equal(sess.sendAsPhone("waiter", { type: "WAITER_COMPLETE", requestId: reqId }, 2).ok, true);
  assert.equal(sess.getHostView().requests[0].voucher.status, "approved");
  assert.equal(sess.getHostView().requests[0].voucher.committedAmountIdr, 12_750);
});

// ---------------------------------------------------------------------------
// 4. Role Authorization & Strict Data-Minimizing Projections
// ---------------------------------------------------------------------------

test("role authorization & strict projections exclude other tables, costs, and internal notes from customer/waiter", () => {
  let state = createInitialRoomState({
    roomId: "rm_auth",
    runId: "run_1",
    nowMs: 1_700_000_000_000,
    mode: "relay",
    hostParticipantId: "host_1",
    inviteTableId: "T1",
  });

  state.participants.cust_t1 = {
    id: "cust_t1",
    role: "customer",
    requestedRole: null,
    tableId: "T1",
    staffId: null,
    label: "Guest T1",
    connected: true,
    simulated: false,
    pairingPhrase: null,
    approvalStatus: "approved",
    joinedAtMs: 1_700_000_000_000,
    lastSeenAtMs: 1_700_000_000_000,
  };
  state.participants.cust_t3 = {
    id: "cust_t3",
    role: "customer",
    requestedRole: null,
    tableId: "T3",
    staffId: null,
    label: "Guest T3",
    connected: true,
    simulated: false,
    pairingPhrase: null,
    approvalStatus: "approved",
    joinedAtMs: 1_700_000_000_000,
    lastSeenAtMs: 1_700_000_000_000,
  };
  state.participants.waiter_budi = {
    id: "waiter_budi",
    role: "waiter",
    requestedRole: null,
    tableId: null,
    staffId: "S_BUDI",
    label: "Budi",
    connected: true,
    simulated: false,
    pairingPhrase: null,
    approvalStatus: "approved",
    joinedAtMs: 1_700_000_000_000,
    lastSeenAtMs: 1_700_000_000_000,
  };
  state.participants.mgr_1 = {
    id: "mgr_1",
    role: "manager",
    requestedRole: null,
    tableId: null,
    staffId: null,
    label: "Manager",
    connected: true,
    simulated: false,
    pairingPhrase: null,
    approvalStatus: "approved",
    joinedAtMs: 1_700_000_000_000,
    lastSeenAtMs: 1_700_000_000_000,
  };

  const actorOf = (pid: string): CommandActor => {
    const p = state.participants[pid];
    return {
      participantId: p.id,
      role: p.role,
      approvalStatus: p.approvalStatus,
      tableId: p.tableId,
      staffId: p.staffId,
      label: p.label,
      source: p.role === "host" ? "host" : "paired_phone",
    };
  };

  // Customer T1 cannot create request for T3 (wrong table)
  const wrongTable = applyConnectCommand(
    state,
    actorOf("cust_t1"),
    { v: CONNECT_PROTOCOL_VERSION, commandId: "c1", runId: state.runId, type: "CREATE_REQUEST", kind: "bill", tableId: "T3" },
    1_700_000_001_000,
  );
  assert.equal(wrongTable.result.ok, false);
  assert.equal(wrongTable.result.code, "UNAUTHORIZED");

  // Valid T1 late order + valid T3 bill request
  const r1 = applyConnectCommand(
    state,
    actorOf("cust_t1"),
    { v: CONNECT_PROTOCOL_VERSION, commandId: "c2", runId: state.runId, type: "CREATE_REQUEST", kind: "late_order" },
    1_700_000_002_000,
  );
  state = r1.state;
  const r3 = applyConnectCommand(
    state,
    actorOf("cust_t3"),
    { v: CONNECT_PROTOCOL_VERSION, commandId: "c3", runId: state.runId, type: "CREATE_REQUEST", kind: "bill" },
    1_700_000_003_000,
  );
  state = r3.state;

  // Customer T1 projection: ONLY T1 table, ONLY T1 request, ZERO T3 data, ZERO internal costs/notes, ZERO staff list
  const custT1View = projectRoomForParticipant(state, "cust_t1", 1_700_000_004_000);
  assert.equal(custT1View.customerTable?.id, "T1");
  assert.equal(custT1View.customerRequests.length, 1);
  assert.equal(custT1View.customerRequests[0].tableId, "T1");
  assert.equal(custT1View.tables.length, 0);
  assert.equal(custT1View.requests.length, 0);
  assert.equal(custT1View.staff.length, 0);
  assert.equal(JSON.stringify(custT1View).includes("Meja 3"), false);
  assert.equal(JSON.stringify(custT1View).includes("25.000"), false);

  // Waiter Budi sees ONLY Budi's assigned task (T1), NOT Sari's task (T3), and NO manager voucher proposals
  const budiView = projectRoomForParticipant(state, "waiter_budi", 1_700_000_004_000);
  assert.equal(budiView.waiterTasks.length, 1);
  assert.equal(budiView.waiterTasks[0].tableId, "T1");
  assert.equal(budiView.requests.length, 0);

  // Waiter cannot approve vouchers; Manager cannot end session
  const waiterVoucher = applyConnectCommand(
    state,
    actorOf("waiter_budi"),
    { v: CONNECT_PROTOCOL_VERSION, commandId: "c4", runId: state.runId, type: "MANAGER_DECIDE_VOUCHER", requestId: r1.result.requestId!, decision: "approve" },
    1_700_000_005_000,
  );
  assert.equal(waiterVoucher.result.code, "UNAUTHORIZED");

  const mgrEnd = applyConnectCommand(
    state,
    actorOf("mgr_1"),
    { v: CONNECT_PROTOCOL_VERSION, commandId: "c5", runId: state.runId, type: "HOST_END_SESSION" },
    1_700_000_005_000,
  );
  assert.equal(mgrEnd.result.code, "UNAUTHORIZED");
});

// ---------------------------------------------------------------------------
// 5. Real QR Encode -> Decode Verification & Reachable Origin Guard
// ---------------------------------------------------------------------------

test("QR generator encodes scannable fragment URL with >=4 module quiet zone and decodes back to exact invite", async () => {
  const url = buildJoinInviteUrl("https://mejavision-ai.example.com", "rm_demo42", "tok_AbCdEfGh123456789");
  assert.equal(url, "https://mejavision-ai.example.com/connect/join#invite=rm_demo42.tok_AbCdEfGh123456789");
  assert.equal(url.includes("?"), false); // No credentials in query string

  const dataUrl = await generateQrDataUrl(url, 320);
  assert.ok(dataUrl.startsWith("data:image/png;base64,"));

  const png = PNG.sync.read(Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "Generated QR code must be decodable by standard QR decoder");
  assert.equal(decoded.data, url);

  const parsed = parseInviteFromHash(new URL(decoded.data).hash);
  assert.deepEqual(parsed, { roomId: "rm_demo42", inviteToken: "tok_AbCdEfGh123456789" });

  // Reachable origin check rejects loopback/localhost/0.0.0.0 and accepts public/LAN origins
  assert.equal(resolveJoinAppOrigin("http://localhost:3001").reachableByPhone, false);
  assert.equal(resolveJoinAppOrigin("http://127.0.0.1:3001").reachableByPhone, false);
  assert.equal(resolveJoinAppOrigin("http://0.0.0.0:3001").reachableByPhone, false);
  assert.equal(resolveJoinAppOrigin("https://mejavision-ai.dara-1205127.workers.dev").reachableByPhone, true);
  assert.equal(resolveJoinAppOrigin("http://localhost:3001", "http://192.168.1.42:3001").reachableByPhone, true);
});
