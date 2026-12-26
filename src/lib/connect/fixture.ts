// Frozen 8-table synthetic restaurant room for MejaVision Connect.
// Completely independent from live operations, floorEngine, and Chaos Mode.

import {
  CONNECT_CONSTANTS,
  type ConnectStaffMember,
  type ConnectTable,
  type ConnectZone,
  type JoinableTableId,
  type RoomState,
} from "./types";

export const JOINABLE_TABLE_IDS: readonly JoinableTableId[] = ["T1", "T3", "T6"] as const;

export function isJoinableTableId(value: unknown): value is JoinableTableId {
  return value === "T1" || value === "T3" || value === "T6";
}

function buildGridRoi(index: number) {
  const rows = 2;
  const cols = 4;
  const padX = 0.06;
  const padY = 0.12;
  const cellW = (1 - padX * 2) / cols;
  const cellH = (1 - padY * 2) / rows;
  const r = Math.floor(index / cols);
  const c = index % cols;
  const w = cellW * 0.56;
  const h = cellH * 0.5;
  return {
    x: padX + c * cellW + (cellW - w) / 2,
    y: padY + r * cellH + (cellH - h) / 2,
    w,
    h,
  };
}

interface FixtureRow {
  id: string;
  name: string;
  zone: ConnectZone;
  seats: number;
  joinable: boolean;
  guests: number;
  status: ConnectTable["status"];
  seededWaitMinutes: number | null;
  foodServed: boolean;
  billIdr: number | null;
  recommendedRequest: ConnectTable["recommendedRequest"];
  fixtureSummary: string;
}

const TABLE_FIXTURES: readonly FixtureRow[] = [
  {
    id: "T1",
    name: "Meja 1",
    zone: "A",
    seats: 4,
    joinable: true,
    guests: 3,
    status: "URGENT",
    seededWaitMinutes: 14,
    foodServed: false,
    billIdr: null,
    recommendedRequest: "late_order",
    fixtureSummary: "3 guests · 14m waiting (past 12m target) · no food served",
  },
  {
    id: "T2",
    name: "Meja 2",
    zone: "A",
    seats: 2,
    joinable: false,
    guests: 2,
    status: "DINING",
    seededWaitMinutes: null,
    foodServed: true,
    billIdr: 170_000,
    recommendedRequest: null,
    fixtureSummary: "2 guests dining · simulated context",
  },
  {
    id: "T3",
    name: "Meja 3",
    zone: "B",
    seats: 6,
    joinable: true,
    guests: 4,
    status: "DINING",
    seededWaitMinutes: null,
    foodServed: true,
    billIdr: 340_000,
    recommendedRequest: "bill",
    fixtureSummary: "4 guests dining · simulated bill Rp340.000",
  },
  {
    id: "T4",
    name: "Meja 4",
    zone: "B",
    seats: 2,
    joinable: false,
    guests: 0,
    status: "AVAILABLE",
    seededWaitMinutes: null,
    foodServed: false,
    billIdr: null,
    recommendedRequest: null,
    fixtureSummary: "Open table · simulated context",
  },
  {
    id: "T5",
    name: "Meja 5",
    zone: "A",
    seats: 4,
    joinable: false,
    guests: 2,
    status: "DINING",
    seededWaitMinutes: null,
    foodServed: true,
    billIdr: 195_000,
    recommendedRequest: null,
    fixtureSummary: "2 guests dining · simulated context",
  },
  {
    id: "T6",
    name: "Meja 6",
    zone: "B",
    seats: 4,
    joinable: true,
    guests: 2,
    status: "WAITING",
    seededWaitMinutes: 9,
    foodServed: false,
    billIdr: null,
    recommendedRequest: "assistance",
    fixtureSummary: "2 guests · 9m waiting (within 12m target)",
  },
  {
    id: "T7",
    name: "Meja 7",
    zone: "B",
    seats: 4,
    joinable: false,
    guests: 0,
    status: "DIRTY",
    seededWaitMinutes: null,
    foodServed: false,
    billIdr: null,
    recommendedRequest: null,
    fixtureSummary: "Needs clearing · simulated context",
  },
  {
    id: "T8",
    name: "Meja 8",
    zone: "B",
    seats: 2,
    joinable: false,
    guests: 2,
    status: "DINING",
    seededWaitMinutes: null,
    foodServed: true,
    billIdr: 160_000,
    recommendedRequest: null,
    fixtureSummary: "2 guests dining · simulated context",
  },
];

export function createInitialTables(): Record<string, ConnectTable> {
  const out: Record<string, ConnectTable> = {};
  TABLE_FIXTURES.forEach((row, idx) => {
    out[row.id] = {
      id: row.id,
      name: row.name,
      zone: row.zone,
      seats: row.seats,
      roi: buildGridRoi(idx),
      joinable: row.joinable,
      seededTag: "Simulated",
      guests: row.guests,
      status: row.status,
      seededWaitMinutes: row.seededWaitMinutes,
      slaMinutes: CONNECT_CONSTANTS.slaMinutes,
      foodServed: row.foodServed,
      billIdr: row.billIdr,
      estimatedCheckIdr: row.guests * CONNECT_CONSTANTS.avgCheckPerGuestIdr,
      voucherApprovedForVisit: false,
      recommendedRequest: row.recommendedRequest,
      fixtureSummary: row.fixtureSummary,
    };
  });
  return out;
}

export function createInitialStaff(): Record<string, ConnectStaffMember> {
  return {
    S_BUDI: {
      id: "S_BUDI",
      name: "Budi",
      zone: "A",
      available: true,
      connectedParticipantId: null,
      connectedLabel: null,
    },
    S_SARI: {
      id: "S_SARI",
      name: "Sari",
      zone: "B",
      available: true,
      connectedParticipantId: null,
      connectedLabel: null,
    },
  };
}

export function createInitialRoomState(params: {
  roomId: string;
  runId: string;
  nowMs: number;
  mode: "local" | "relay";
  hostParticipantId: string;
  inviteTableId?: JoinableTableId;
}): RoomState {
  const { roomId, runId, nowMs, mode, hostParticipantId, inviteTableId = "T1" } = params;
  return {
    roomId,
    runId,
    revision: 1,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + CONNECT_CONSTANTS.roomTtlMs,
    ended: false,
    endedReason: null,
    mode,
    inviteTableId,
    tables: createInitialTables(),
    staff: createInitialStaff(),
    requests: [],
    participants: {
      [hostParticipantId]: {
        id: hostParticipantId,
        role: "host",
        requestedRole: null,
        tableId: null,
        staffId: null,
        label: "Host Console",
        connected: true,
        simulated: mode === "local",
        pairingPhrase: null,
        approvalStatus: "approved",
        joinedAtMs: nowMs,
        lastSeenAtMs: nowMs,
      },
    },
    events: [
      {
        id: "ev_1",
        revision: 1,
        atMs: nowMs,
        requestId: null,
        tableId: null,
        actorLabel: "MejaVision Connect",
        summary:
          mode === "local"
            ? "Single-device demo ready (8 simulated tables · Meja 1 selected)."
            : "Paired room opened (8 simulated tables · waiting for phone).",
        visibility: "all",
      },
    ],
    dedupe: {},
    lastPulseTableId: null,
    lastPulseAtMs: null,
    nextRequestSeq: 100,
    nextEventSeq: 1,
  };
}
