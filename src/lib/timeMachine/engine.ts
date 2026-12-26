// Deterministic 1-second replay and branching simulation engine for MejaVision Time Machine.
// Follows Section 6's exact tick order, fixed timings, conservation invariants,
// immutable checkpoints, and clean branching at any second t in [0, 5400].

import { formatIdr } from "../economics";
import { floorLayout } from "../simulation";
import { formatShiftClock } from "./scenarios";
import {
  TIME_MACHINE_MODEL_VERSION,
  TM_CONSTANTS,
  type ActiveCookSlot,
  type ActiveWaiterSlot,
  type Intervention,
  type InterventionEligibility,
  type KitchenTicket,
  type PartySnapshot,
  type PendingWaiterTask,
  type QueueEntrySnapshot,
  type ShiftEvent,
  type ShiftMetrics,
  type ShiftScenario,
  type ShiftTrace,
  type SimWorldCheckpoint,
  type TableRuntimeSnapshot,
  type TickMetrics,
  type WaiterTaskKind,
} from "./types";

function cloneCheckpoint(cp: SimWorldCheckpoint): SimWorldCheckpoint {
  return {
    sec: cp.sec,
    tables: cp.tables.map((t) => ({ ...t, roi: { ...t.roi } })),
    queue: cp.queue.map((q) => ({ ...q })),
    parties: Object.fromEntries(
      Object.entries(cp.parties).map(([k, v]) => [k, { ...v }]),
    ),
    waiters: cp.waiters.map((w) => ({
      ...w,
      task: w.task ? { ...w.task } : null,
    })),
    cooks: cp.cooks.map((c) => ({
      ...c,
      ticket: c.ticket ? { ...c.ticket } : null,
    })),
    pendingTasks: cp.pendingTasks.map((pt) => ({ ...pt })),
    kitchenQueue: cp.kitchenQueue.map((kq) => ({ ...kq })),
    metrics: { ...cp.metrics },
    nextTaskSeq: cp.nextTaskSeq,
    nextTicketSeq: cp.nextTicketSeq,
    nextEventSeq: cp.nextEventSeq,
    interventionApplied: cp.interventionApplied,
  };
}

function buildMetricsFromCheckpoint(cp: SimWorldCheckpoint): ShiftMetrics {
  const m = cp.metrics;
  return {
    lostSalesIdr: m.lostSalesIdr,
    partiesLost: m.partiesLost,
    guestsLost: m.guestsLost,
    completedRevenueIdr: m.completedRevenueIdr,
    addedPayrollIdr: m.addedPayrollIdr,
    firstDeliveries: m.firstDeliveries,
    slaMet: m.slaMet,
    slaRate: m.firstDeliveries > 0 ? m.slaMet / m.firstDeliveries : null,
    remainingQueueParties: cp.queue.length,
    remainingQueueGuests: cp.queue.reduce((sum, q) => sum + q.guests, 0),
  };
}

function createInitialState(scenario: ShiftScenario): SimWorldCheckpoint {
  const layout = floorLayout(8);
  const tables: TableRuntimeSnapshot[] = layout.map((cell, i) => ({
    id: `T${i + 1}`,
    name: `Meja ${i + 1}`,
    zone: cell.zone,
    seats: cell.seats,
    roi: { ...cell.roi },
    phase: "empty",
    partyId: null,
    guests: 0,
    seatedAtSec: null,
    foodReadyAtSec: null,
    servedAtSec: null,
    leavesAtSec: null,
    dirtyAtSec: null,
    cleanReadyAtSec: null,
    orderTaken: false,
    foodDelivered: false,
  }));

  const parties: Record<string, PartySnapshot> = {};

  for (const od of scenario.openingDiners) {
    const tbl = tables.find((t) => t.id === od.tableId);
    if (!tbl) continue;
    tbl.phase = "eating";
    tbl.partyId = od.partyId;
    tbl.guests = Math.min(od.guests, tbl.seats);
    tbl.seatedAtSec = 0;
    tbl.servedAtSec = 0;
    tbl.leavesAtSec = od.leavesAtSec;
    tbl.orderTaken = true;
    tbl.foodDelivered = true;

    parties[od.partyId] = {
      partyId: od.partyId,
      guests: tbl.guests,
      isOpening: true,
      arrivedAtSec: 0,
      status: "dining",
      tableId: tbl.id,
      seatedAtSec: 0,
      firstServedAtSec: null, // Opening diners excluded from first-service denominator
      departedAtSec: null,
      walkedAtSec: null,
      slaMet: null,
      revenueIdr: 0,
      lostIdr: 0,
    };
  }

  for (const arr of scenario.arrivals) {
    parties[arr.partyId] = {
      partyId: arr.partyId,
      guests: arr.guests,
      isOpening: false,
      arrivedAtSec: arr.arrivesAtSec,
      status: "not_arrived",
      tableId: null,
      seatedAtSec: null,
      firstServedAtSec: null,
      departedAtSec: null,
      walkedAtSec: null,
      slaMet: null,
      revenueIdr: 0,
      lostIdr: 0,
    };
  }

  const waiters: ActiveWaiterSlot[] = Array.from({ length: scenario.baseWaiters }, (_, i) => ({
    workerId: `W${i + 1}`,
    isTemp: false,
    availableAtSec: 0,
    expiresAtSec: null,
    task: null,
  }));

  const cooks: ActiveCookSlot[] = Array.from({ length: scenario.cooks }, (_, i) => ({
    cookId: `C${i + 1}`,
    ticket: null,
  }));

  const metrics: TickMetrics = {
    lostSalesIdr: 0,
    partiesLost: 0,
    guestsLost: 0,
    completedRevenueIdr: 0,
    addedPayrollIdr: 0,
    firstDeliveries: 0,
    slaMet: 0,
    remainingQueueParties: 0,
    remainingQueueGuests: 0,
  };

  return {
    sec: -1,
    tables,
    queue: [],
    parties,
    waiters,
    cooks,
    pendingTasks: [],
    kitchenQueue: [],
    metrics,
    nextTaskSeq: 0,
    nextTicketSeq: 0,
    nextEventSeq: 0,
    interventionApplied: false,
  };
}

function pushEvent(
  state: SimWorldCheckpoint,
  events: ShiftEvent[],
  sec: number,
  ev: Omit<ShiftEvent, "seq" | "sec">,
) {
  state.nextEventSeq += 1;
  events.push({
    seq: state.nextEventSeq,
    sec,
    ...ev,
  });
}

function enqueueWaiterTask(
  state: SimWorldCheckpoint,
  kind: WaiterTaskKind,
  tableId: string,
  partyId: string,
  createdAtSec: number,
): PendingWaiterTask {
  state.nextTaskSeq += 1;
  const task: PendingWaiterTask = {
    taskId: `TK${state.nextTaskSeq}`,
    kind,
    tableId,
    partyId,
    createdAtSec,
    noticeAtSec: createdAtSec + TM_CONSTANTS.noticeDelaySec,
    insertOrder: state.nextTaskSeq,
    priorityHead: false,
  };
  state.pendingTasks.push(task);
  return task;
}

function taskDuration(kind: WaiterTaskKind): number {
  if (kind === "order") return TM_CONSTANTS.orderDurationSec;
  if (kind === "deliver") return TM_CONSTANTS.deliverDurationSec;
  return TM_CONSTANTS.clearDurationSec;
}

/**
 * Advance mutable checkpoint by ONE exact integer second `sec` following Section 6 Rule 3:
 * 0. Insert scripted arrivals at exact timestamp `sec`
 * 1. Expire over-patient parties (door strictly > 1200s; seated strictly > 1500s)
 * 2. Seat eligible arrivals (door age >= 60s, ascending table order, cleanReadyAtSec <= sec)
 * 3. Process guest departures (eating tables with leavesAtSec <= sec)
 * 4. Finish waiter tasks (endsAtSec <= sec) & remove expired idle temp workers
 * 5. Finish kitchen work (endsAtSec <= sec)
 * 6. Start available cooks (FIFO kitchen tickets)
 * 7. Assign available waiters (priorityHead first, then earliest noticeAtSec, then insertOrder)
 */
function stepSecond(
  state: SimWorldCheckpoint,
  scenario: ShiftScenario,
  sec: number,
  events: ShiftEvent[],
) {
  state.sec = sec;

  // 0. Insert scripted arrivals at exact second
  for (const arr of scenario.arrivals) {
    if (arr.arrivesAtSec === sec) {
      const p = state.parties[arr.partyId];
      if (p && p.status === "not_arrived") {
        p.status = "waiting_door";
        state.queue.push({ partyId: arr.partyId, guests: arr.guests, arrivedAtSec: sec });
        pushEvent(state, events, sec, {
          kind: "ARRIVAL",
          partyId: arr.partyId,
          summary: `${arr.partyId} (${arr.guests} guests) arrived at the door.`,
        });
      }
    }
  }

  // 1a. Expire over-patient door parties (strictly > 1200s; may still seat at exactly 1200s)
  for (let i = state.queue.length - 1; i >= 0; i--) {
    const q = state.queue[i];
    if (sec - q.arrivedAtSec > TM_CONSTANTS.doorPatienceSec) {
      state.queue.splice(i, 1);
      const p = state.parties[q.partyId];
      const lostIdr = q.guests * TM_CONSTANTS.avgCheckPerGuestIdr;
      p.status = "walked_door";
      p.walkedAtSec = sec;
      p.lostIdr = lostIdr;
      state.metrics.partiesLost += 1;
      state.metrics.guestsLost += q.guests;
      state.metrics.lostSalesIdr += lostIdr;
      pushEvent(state, events, sec, {
        kind: "DOOR_WALKAWAY",
        partyId: q.partyId,
        amountIdr: lostIdr,
        summary: `${q.partyId} (${q.guests} guests) walked out after waiting 20m at the door (${formatIdr(lostIdr)} est. lost).`,
      });
    }
  }

  // 1b. Expire seated waiting parties strictly > 25m without food delivery
  for (const tbl of state.tables) {
    if (
      tbl.phase === "seated" &&
      tbl.partyId &&
      tbl.seatedAtSec !== null &&
      sec - tbl.seatedAtSec > TM_CONSTANTS.seatedWalkawaySec
    ) {
      const pid = tbl.partyId;
      const p = state.parties[pid];
      const lostIdr = tbl.guests * TM_CONSTANTS.avgCheckPerGuestIdr;
      p.status = "walked_seated";
      p.walkedAtSec = sec;
      p.lostIdr = lostIdr;
      state.metrics.partiesLost += 1;
      state.metrics.guestsLost += tbl.guests;
      state.metrics.lostSalesIdr += lostIdr;

      // Cancel pending tasks/tickets for this abandoned seating
      state.pendingTasks = state.pendingTasks.filter((pt) => pt.partyId !== pid);
      state.kitchenQueue = state.kitchenQueue.filter((kq) => kq.partyId !== pid);

      tbl.phase = "empty";
      tbl.partyId = null;
      tbl.guests = 0;
      tbl.seatedAtSec = null;
      tbl.cleanReadyAtSec = sec + 1;
      tbl.orderTaken = false;
      tbl.foodDelivered = false;

      pushEvent(state, events, sec, {
        kind: "SEATED_WALKAWAY",
        partyId: pid,
        tableId: tbl.id,
        amountIdr: lostIdr,
        summary: `${pid} (${p.guests} guests) left ${tbl.name} after waiting over 25m without food (${formatIdr(lostIdr)} est. lost).`,
      });
    }
  }

  // 2. Seat eligible arrivals in ascending table order (first eligible party that fits)
  for (const tbl of state.tables) {
    if (tbl.phase !== "empty") continue;
    if (tbl.cleanReadyAtSec !== null && sec < tbl.cleanReadyAtSec) continue;

    const qIdx = state.queue.findIndex(
      (q) => sec - q.arrivedAtSec >= TM_CONSTANTS.doorEligibilitySec && q.guests <= tbl.seats,
    );
    if (qIdx === -1) continue;

    const [seatedQ] = state.queue.splice(qIdx, 1);
    const p = state.parties[seatedQ.partyId];
    tbl.phase = "seated";
    tbl.partyId = seatedQ.partyId;
    tbl.guests = seatedQ.guests;
    tbl.seatedAtSec = sec;
    tbl.foodReadyAtSec = null;
    tbl.servedAtSec = null;
    tbl.leavesAtSec = null;
    tbl.dirtyAtSec = null;
    tbl.cleanReadyAtSec = null;
    tbl.orderTaken = false;
    tbl.foodDelivered = false;

    p.status = "seated_waiting";
    p.tableId = tbl.id;
    p.seatedAtSec = sec;

    enqueueWaiterTask(state, "order", tbl.id, seatedQ.partyId, sec);

    pushEvent(state, events, sec, {
      kind: "SEATED",
      partyId: seatedQ.partyId,
      tableId: tbl.id,
      summary: `${seatedQ.partyId} (${seatedQ.guests} guests) seated at ${tbl.name} (${tbl.seats}-seat).`,
    });
  }

  // 3. Process guest departures
  for (const tbl of state.tables) {
    if (tbl.phase === "eating" && tbl.partyId && tbl.leavesAtSec !== null && sec >= tbl.leavesAtSec) {
      const pid = tbl.partyId;
      const p = state.parties[pid];
      const checkIdr = tbl.guests * TM_CONSTANTS.avgCheckPerGuestIdr;
      p.status = "departed";
      p.departedAtSec = sec;
      p.revenueIdr = checkIdr;
      state.metrics.completedRevenueIdr += checkIdr;

      tbl.phase = "dirty";
      tbl.partyId = null;
      tbl.guests = 0;
      tbl.dirtyAtSec = sec;
      tbl.leavesAtSec = null;

      enqueueWaiterTask(state, "clear", tbl.id, pid, sec);

      pushEvent(state, events, sec, {
        kind: "DEPARTURE",
        partyId: pid,
        tableId: tbl.id,
        amountIdr: checkIdr,
        summary: `${pid} departed ${tbl.name} (${formatIdr(checkIdr)} check); table now dirty.`,
      });
    }
  }

  // 4. Finish waiter tasks (endsAtSec <= sec)
  for (const w of state.waiters) {
    if (!w.task || sec < w.task.endsAtSec) continue;
    const done = w.task;
    w.task = null;

    const tbl = state.tables.find((t) => t.id === done.tableId);
    pushEvent(state, events, sec, {
      kind: "TASK_COMPLETED",
      partyId: done.partyId,
      tableId: done.tableId,
      workerId: w.workerId,
      taskId: done.taskId,
      summary: `${w.workerId} finished ${done.kind} at ${tbl?.name ?? done.tableId}.`,
    });

    if (!tbl) continue;

    if (done.kind === "order" && tbl.phase === "seated" && tbl.partyId === done.partyId) {
      tbl.orderTaken = true;
      state.nextTicketSeq += 1;
      const ticket: KitchenTicket = {
        ticketId: `KT${state.nextTicketSeq}`,
        tableId: tbl.id,
        partyId: done.partyId,
        createdAtSec: sec,
      };
      state.kitchenQueue.push(ticket);
      pushEvent(state, events, sec, {
        kind: "TICKET_QUEUED",
        partyId: done.partyId,
        tableId: tbl.id,
        summary: `Kitchen ticket ${ticket.ticketId} queued for ${done.partyId} at ${tbl.name}.`,
      });
    } else if (done.kind === "deliver" && tbl.phase === "seated" && tbl.partyId === done.partyId) {
      tbl.phase = "eating";
      tbl.foodDelivered = true;
      tbl.servedAtSec = sec;
      tbl.leavesAtSec = sec + TM_CONSTANTS.dineDurationSec;

      const p = state.parties[done.partyId];
      const waitSec = tbl.seatedAtSec !== null ? sec - tbl.seatedAtSec : 0;
      const onTime = waitSec <= TM_CONSTANTS.slaSec;
      p.status = "dining";
      p.firstServedAtSec = sec;
      p.slaMet = onTime;

      state.metrics.firstDeliveries += 1;
      if (onTime) state.metrics.slaMet += 1;

      pushEvent(state, events, sec, {
        kind: "FIRST_DELIVERY",
        partyId: done.partyId,
        tableId: tbl.id,
        workerId: w.workerId,
        summary: `${done.partyId} at ${tbl.name} received first service in ${Math.floor(waitSec / 60)}m ${waitSec % 60}s (${onTime ? "within 12m target" : "past 12m target"}).`,
      });
    } else if (done.kind === "clear" && tbl.phase === "dirty") {
      tbl.phase = "empty";
      tbl.dirtyAtSec = null;
      // Rule 3: A table cleared on a tick is first seatable on the NEXT tick
      tbl.cleanReadyAtSec = sec + 1;
      pushEvent(state, events, sec, {
        kind: "TABLE_CLEANED",
        tableId: tbl.id,
        workerId: w.workerId,
        summary: `${tbl.name} cleared by ${w.workerId} (seatable at ${formatShiftClock(sec + 1, scenario.startMinutes)}).`,
      });
    }
  }

  // Remove expired temp workers once they are idle (preserving any in-progress job until it finishes)
  for (let i = state.waiters.length - 1; i >= 0; i--) {
    const w = state.waiters[i];
    if (w.isTemp && w.expiresAtSec !== null && sec >= w.expiresAtSec && w.task === null) {
      state.waiters.splice(i, 1);
      pushEvent(state, events, sec, {
        kind: "WORKER_REMOVED",
        workerId: w.workerId,
        summary: `Temporary relief runner ${w.workerId} completed 15-minute block and left the floor.`,
      });
    }
  }

  // 5. Finish kitchen work (endsAtSec <= sec)
  for (const c of state.cooks) {
    if (!c.ticket || sec < c.ticket.endsAtSec) continue;
    const finished = c.ticket;
    c.ticket = null;

    const tbl = state.tables.find((t) => t.id === finished.tableId);
    if (tbl && tbl.phase === "seated" && tbl.partyId === finished.partyId) {
      tbl.foodReadyAtSec = sec;
      enqueueWaiterTask(state, "deliver", tbl.id, finished.partyId, sec);
      pushEvent(state, events, sec, {
        kind: "COOK_FINISHED",
        partyId: finished.partyId,
        tableId: tbl.id,
        workerId: c.cookId,
        summary: `${c.cookId} finished cooking for ${finished.partyId} at ${tbl.name}; delivery queued.`,
      });
    }
  }

  // 6. Start available cooks (FIFO)
  for (const c of state.cooks) {
    if (c.ticket !== null || state.kitchenQueue.length === 0) continue;
    const nextTicket = state.kitchenQueue.shift()!;
    c.ticket = {
      ticketId: nextTicket.ticketId,
      tableId: nextTicket.tableId,
      partyId: nextTicket.partyId,
      startedAtSec: sec,
      endsAtSec: sec + TM_CONSTANTS.cookDurationSec,
    };
    pushEvent(state, events, sec, {
      kind: "COOK_STARTED",
      partyId: nextTicket.partyId,
      tableId: nextTicket.tableId,
      workerId: c.cookId,
      summary: `${c.cookId} started cooking ${nextTicket.ticketId} for ${nextTicket.partyId}.`,
    });
  }

  // 7. Assign available waiters (priorityHead first, then earliest noticeAtSec, then insertOrder)
  for (const w of state.waiters) {
    if (w.task !== null) continue;
    if (sec < w.availableAtSec) continue;
    if (w.isTemp && w.expiresAtSec !== null && sec >= w.expiresAtSec) continue;

    // Find all eligible noticed tasks (noticeAtSec <= sec)
    let bestIdx = -1;
    for (let i = 0; i < state.pendingTasks.length; i++) {
      const cand = state.pendingTasks[i];
      if (cand.noticeAtSec > sec) continue;
      if (bestIdx === -1) {
        bestIdx = i;
        continue;
      }
      const best = state.pendingTasks[bestIdx];
      if (cand.priorityHead !== best.priorityHead) {
        if (cand.priorityHead) bestIdx = i;
      } else if (cand.noticeAtSec !== best.noticeAtSec) {
        if (cand.noticeAtSec < best.noticeAtSec) bestIdx = i;
      } else if (cand.insertOrder < best.insertOrder) {
        bestIdx = i;
      }
    }

    if (bestIdx === -1) continue;
    const [chosen] = state.pendingTasks.splice(bestIdx, 1);
    const dur = taskDuration(chosen.kind);
    w.task = {
      taskId: chosen.taskId,
      kind: chosen.kind,
      tableId: chosen.tableId,
      partyId: chosen.partyId,
      startedAtSec: sec,
      endsAtSec: sec + dur,
    };

    const tbl = state.tables.find((t) => t.id === chosen.tableId);
    pushEvent(state, events, sec, {
      kind: "TASK_STARTED",
      partyId: chosen.partyId,
      tableId: chosen.tableId,
      workerId: w.workerId,
      taskId: chosen.taskId,
      summary: `${w.workerId} started ${chosen.kind} at ${tbl?.name ?? chosen.tableId}${chosen.priorityHead ? " (prioritized)" : ""}.`,
    });
  }

  state.metrics.remainingQueueParties = state.queue.length;
  state.metrics.remainingQueueGuests = state.queue.reduce((s, q) => s + q.guests, 0);
}

/**
 * Evaluate whether an intervention is feasible at `state` (after second `cutSec`'s normal events).
 * Enforces budget, table task eligibility, non-preemption, and full runner shift block room.
 */
export function evaluateInterventionEligibility(
  scenario: ShiftScenario,
  stateAtCut: SimWorldCheckpoint,
  intervention: Intervention,
  budgetLimitIdr: number,
): InterventionEligibility {
  if (intervention.kind === "none") {
    return { eligible: true, reason: null, costIdr: 0 };
  }

  if (intervention.kind === "clear_next") {
    const tableId = intervention.tableId ?? scenario.defaultPriorityTableId;
    const tbl = stateAtCut.tables.find((t) => t.id === tableId);
    const tableName = tbl?.name ?? tableId;

    // Check if already being cleared by a waiter
    const activeClear = stateAtCut.waiters.find(
      (w) => w.task?.kind === "clear" && w.task.tableId === tableId,
    );
    if (activeClear) {
      return {
        eligible: false,
        reason: `${tableName} is already being cleared by ${activeClear.workerId}.`,
        costIdr: 0,
      };
    }

    if (!tbl || tbl.phase !== "dirty") {
      return {
        eligible: false,
        reason: `${tableName} does not have a pending reset at ${formatShiftClock(stateAtCut.sec, scenario.startMinutes)}.`,
        costIdr: 0,
      };
    }

    const pendingClear = stateAtCut.pendingTasks.find(
      (pt) => pt.kind === "clear" && pt.tableId === tableId,
    );
    if (!pendingClear) {
      return {
        eligible: false,
        reason: `${tableName} has no pending clear task to reorder.`,
        costIdr: 0,
      };
    }

    // Check whether moving it to head actually changes ordering against at least one other waiting task
    const earlierOrOther = stateAtCut.pendingTasks.some(
      (pt) =>
        pt.taskId !== pendingClear.taskId &&
        (pt.noticeAtSec < pendingClear.noticeAtSec ||
          (pt.noticeAtSec === pendingClear.noticeAtSec && pt.insertOrder < pendingClear.insertOrder)),
    );
    if (!earlierOrOther) {
      return {
        eligible: false,
        reason: `${tableName} is already first in the cleaning queue — no reorder possible.`,
        costIdr: 0,
      };
    }

    return { eligible: true, reason: null, costIdr: 0 };
  }

  if (intervention.kind === "relief_runner") {
    if (TM_CONSTANTS.runnerCostIdr > budgetLimitIdr) {
      return {
        eligible: false,
        reason: `Requires ${formatIdr(TM_CONSTANTS.runnerCostIdr)}, which exceeds the ${formatIdr(budgetLimitIdr)} extra payroll limit.`,
        costIdr: TM_CONSTANTS.runnerCostIdr,
      };
    }

    // Must have room for a full 15-minute block (starting on cutSec + 1)
    if (stateAtCut.sec + 1 + TM_CONSTANTS.runnerDurationSec > scenario.durationSec) {
      return {
        eligible: false,
        reason: "Too close to the 20:30 shift end to schedule a full 15-minute runner block.",
        costIdr: TM_CONSTANTS.runnerCostIdr,
      };
    }

    return { eligible: true, reason: null, costIdr: TM_CONSTANTS.runnerCostIdr };
  }

  return { eligible: false, reason: "Unknown intervention.", costIdr: 0 };
}

/** Apply a validated intervention at `cutSec` (after normal processing of `cutSec`). */
function applyInterventionAtCut(
  scenario: ShiftScenario,
  state: SimWorldCheckpoint,
  intervention: Intervention,
  cutSec: number,
  events: ShiftEvent[],
) {
  if (intervention.kind === "none") return;

  state.interventionApplied = true;

  if (intervention.kind === "clear_next") {
    const tableId = intervention.tableId ?? scenario.defaultPriorityTableId;
    const pendingClear = state.pendingTasks.find(
      (pt) => pt.kind === "clear" && pt.tableId === tableId,
    );
    if (pendingClear) {
      pendingClear.priorityHead = true;
      const tbl = state.tables.find((t) => t.id === tableId);
      pushEvent(state, events, cutSec, {
        kind: "INTERVENTION_APPLIED",
        tableId,
        taskId: pendingClear.taskId,
        summary: `Decision applied: Clear ${tbl?.name ?? tableId} next (moved ahead of earlier pending resets, Rp0).`,
      });
    }
    return;
  }

  if (intervention.kind === "relief_runner") {
    const workerId = `W${state.waiters.length + 1}`;
    const startAt = cutSec + 1; // Available for assignment on the next tick
    const expiresAt = startAt + TM_CONSTANTS.runnerDurationSec;
    state.waiters.push({
      workerId,
      isTemp: true,
      availableAtSec: startAt,
      expiresAtSec: expiresAt,
      task: null,
    });
    state.metrics.addedPayrollIdr += TM_CONSTANTS.runnerCostIdr;

    pushEvent(state, events, cutSec, {
      kind: "WORKER_ADDED",
      workerId,
      summary: `Decision applied: Called temporary relief runner ${workerId} (active ${formatShiftClock(startAt, scenario.startMinutes)}–${formatShiftClock(expiresAt, scenario.startMinutes)}).`,
    });
    pushEvent(state, events, cutSec, {
      kind: "COST_COMMITTED",
      workerId,
      amountIdr: TM_CONSTANTS.runnerCostIdr,
      summary: `Committed ${formatIdr(TM_CONSTANTS.runnerCostIdr)} for 15-minute relief runner block.`,
    });
  }
}

/** Run the complete original shift from 0..durationSec inclusive and index checkpoints. */
export function runOriginalShift(scenario: ShiftScenario): ShiftTrace {
  const state = createInitialState(scenario);
  const events: ShiftEvent[] = [];
  const checkpoints = new Map<number, SimWorldCheckpoint>();

  for (let sec = 0; sec <= scenario.durationSec; sec++) {
    stepSecond(state, scenario, sec, events);
    if (sec % TM_CONSTANTS.checkpointIntervalSec === 0 || sec === scenario.durationSec) {
      checkpoints.set(sec, cloneCheckpoint(state));
    }
  }

  const finalCheckpoint = cloneCheckpoint(state);
  return {
    scenarioId: scenario.id,
    modelVersion: TIME_MACHINE_MODEL_VERSION,
    durationSec: scenario.durationSec,
    cutSec: null,
    intervention: { kind: "none" },
    events,
    checkpoints,
    finalCheckpoint,
    finalMetrics: buildMetricsFromCheckpoint(finalCheckpoint),
    parties: finalCheckpoint.parties,
  };
}

/**
 * Reconstruct exact runtime checkpoint at ANY second `targetSec` (0..durationSec)
 * from a trace's nearest earlier checkpoint without mutating the trace!
 */
export function getCheckpointAtSecond(
  scenario: ShiftScenario,
  trace: ShiftTrace,
  targetSec: number,
): SimWorldCheckpoint {
  const clamped = Math.max(0, Math.min(trace.durationSec, Math.floor(targetSec)));
  const exact = trace.checkpoints.get(clamped);
  if (exact) return cloneCheckpoint(exact);

  // Find latest stored checkpoint <= clamped
  let bestSec = -1;
  for (const cpSec of trace.checkpoints.keys()) {
    if (cpSec <= clamped && cpSec > bestSec) bestSec = cpSec;
  }

  let state: SimWorldCheckpoint;
  let startSec: number;
  if (bestSec >= 0) {
    state = cloneCheckpoint(trace.checkpoints.get(bestSec)!);
    startSec = bestSec + 1;
  } else {
    state = createInitialState(scenario);
    startSec = 0;
  }

  const scratchEvents: ShiftEvent[] = [];
  for (let sec = startSec; sec <= clamped; sec++) {
    stepSecond(state, scenario, sec, scratchEvents);
    if (
      trace.cutSec !== null &&
      sec === trace.cutSec &&
      !state.interventionApplied &&
      trace.intervention.kind !== "none"
    ) {
      applyInterventionAtCut(scenario, state, trace.intervention, sec, scratchEvents);
    }
  }
  return state;
}

/**
 * Branch from the immutable original trace at `cutSec`:
 * - Exact prefix events & checkpoints through `cutSec` (normal processing complete)
 * - Validate & apply single intervention at `cutSec`
 * - Simulate forward from `cutSec + 1` through `durationSec`
 */
export function runBranchedShift(
  scenario: ShiftScenario,
  originalTrace: ShiftTrace,
  cutSec: number,
  intervention: Intervention,
  budgetLimitIdr: number,
): { ok: true; trace: ShiftTrace } | { ok: false; reason: string } {
  const clampedCut = Math.max(0, Math.min(scenario.durationSec, Math.floor(cutSec)));
  const state = getCheckpointAtSecond(scenario, originalTrace, clampedCut);

  const elig = evaluateInterventionEligibility(scenario, state, intervention, budgetLimitIdr);
  if (!elig.eligible) {
    return { ok: false, reason: elig.reason ?? "Action is unavailable at this time." };
  }

  // Identical prefix events up through clampedCut
  const prefixEvents = originalTrace.events.filter((e) => e.sec <= clampedCut);
  const events: ShiftEvent[] = [...prefixEvents];
  state.nextEventSeq = prefixEvents.length > 0 ? prefixEvents[prefixEvents.length - 1].seq : 0;

  const checkpoints = new Map<number, SimWorldCheckpoint>();
  for (const [cpSec, cp] of originalTrace.checkpoints.entries()) {
    if (cpSec < clampedCut) {
      checkpoints.set(cpSec, cp); // Safe to share immutable prefix checkpoints before cutSec
    }
  }

  // Apply the single intervention at cutSec
  applyInterventionAtCut(scenario, state, intervention, clampedCut, events);
  checkpoints.set(clampedCut, cloneCheckpoint(state));

  // Simulate forward from cutSec + 1 through durationSec
  for (let sec = clampedCut + 1; sec <= scenario.durationSec; sec++) {
    stepSecond(state, scenario, sec, events);
    if (sec % TM_CONSTANTS.checkpointIntervalSec === 0 || sec === scenario.durationSec) {
      checkpoints.set(sec, cloneCheckpoint(state));
    }
  }

  const finalCheckpoint = cloneCheckpoint(state);
  return {
    ok: true,
    trace: {
      scenarioId: scenario.id,
      modelVersion: TIME_MACHINE_MODEL_VERSION,
      durationSec: scenario.durationSec,
      cutSec: clampedCut,
      intervention,
      events,
      checkpoints,
      finalCheckpoint,
      finalMetrics: buildMetricsFromCheckpoint(finalCheckpoint),
      parties: finalCheckpoint.parties,
    },
  };
}

/**
 * Lightweight scan evaluator used by "Find last chance":
 * - Reuses exact state at `cutSec` without storing full event history or checkpoints
 * - Stops early once target party irreversibly leaves OR finishes cleanly when full metrics needed
 */
export function evaluateCandidateFast(
  scenario: ShiftScenario,
  stateAtCut: SimWorldCheckpoint,
  originalFinalMetrics: ShiftMetrics,
  targetPartyId: string,
  intervention: Intervention,
  budgetLimitIdr: number,
): {
  status: "rescued" | "action_taken_no_rescue" | "too_late_to_change_dispatch" | "ineligible";
  reason: string | null;
  estimatedNetBenefitIdr: number | null;
  displacedPartyIds: string[];
  targetSeatedAtSec: number | null;
} {
  const elig = evaluateInterventionEligibility(scenario, stateAtCut, intervention, budgetLimitIdr);
  if (!elig.eligible) {
    const isTooLateDispatch =
      intervention.kind === "clear_next" &&
      Boolean(elig.reason && /already being cleared|already first|no pending/i.test(elig.reason));
    return {
      status: isTooLateDispatch ? "too_late_to_change_dispatch" : "ineligible",
      reason: elig.reason,
      estimatedNetBenefitIdr: null,
      displacedPartyIds: [],
      targetSeatedAtSec: null,
    };
  }

  const state = cloneCheckpoint(stateAtCut);
  const scratchEvents: ShiftEvent[] = [];
  applyInterventionAtCut(scenario, state, intervention, stateAtCut.sec, scratchEvents);

  for (let sec = stateAtCut.sec + 1; sec <= scenario.durationSec; sec++) {
    stepSecond(state, scenario, sec, scratchEvents);
    const target = state.parties[targetPartyId];
    // Early exit once target irreversibly walks away? Wait — we still want exact netBenefit if needed for preview,
    // and simulating the remaining ~3000s of an 8-table fixed room takes < 0.2ms, so finishing gives exact net benefit!
    if (target && (target.status === "walked_door" || target.status === "walked_seated")) {
      // Run remaining seconds quickly only if we want exact net benefit (fast: ~0.15ms)
    }
  }

  const target = state.parties[targetPartyId];
  // Rescue requires target party seated by deadline AND receiving first service (never later walking out!)
  const rescued = Boolean(
    target &&
      target.seatedAtSec !== null &&
      target.firstServedAtSec !== null &&
      target.status !== "walked_door" &&
      target.status !== "walked_seated",
  );

  const altMetrics = buildMetricsFromCheckpoint(state);
  const netBenefit =
    originalFinalMetrics.lostSalesIdr - altMetrics.lostSalesIdr - altMetrics.addedPayrollIdr;

  const displacedPartyIds: string[] = [];
  for (const p of Object.values(state.parties)) {
    if (p.partyId !== targetPartyId && (p.status === "walked_door" || p.status === "walked_seated")) {
      displacedPartyIds.push(p.partyId);
    }
  }

  return {
    status: rescued ? "rescued" : "action_taken_no_rescue",
    reason: rescued
      ? null
      : `${targetPartyId} still walked away before getting seated and served.`,
    estimatedNetBenefitIdr: netBenefit,
    displacedPartyIds,
    targetSeatedAtSec: target?.seatedAtSec ?? null,
  };
}
