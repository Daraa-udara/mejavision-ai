"use client";

// Overlay panels for the landing-page 3D tour: status legend, live rush
// control, event feed and the table inspector. They read the same floor store
// as the dashboard, so everything shown is the simulator's (or the mirrored
// dashboard's) real state, never a canned animation.

import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Pause, Play, RotateCcw, Users, UtensilsCrossed, X, Receipt, Bot } from "lucide-react";
import { useFloorStore } from "@/store/useFloorStore";
import { floorEngine } from "@/lib/floorEngine";
import { getDisplayStatus, getStatusMeta, tableDwellMinutes } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { LIMITS, formatMinutes, isResetOverdue, tableWalkawayMs } from "@/lib/timing";
import { formatClock, formatIdr, formatIdrShort } from "@/lib/economics";
import { EVENT_TEXT } from "@/lib/eventText";
import type { DisplayStatus } from "@/lib/types";

const LEGEND: DisplayStatus[] = ["AVAILABLE", "WAITING", "URGENT", "DINING", "DIRTY", "LOW_YIELD"];

/** What each colour on the floor means. */
export function StatusLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-full border border-black/8 bg-white/95 px-3 py-1.5 text-[10.5px] font-medium text-zinc-700 shadow-sm">
      {LEGEND.map((s) => {
        const m = getStatusMeta(s);
        return (
          <span key={s} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.hex }} />
            {s === "LOW_YIELD" ? "Low-yield" : s === "URGENT" ? "Urgent" : m.label}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Starts / pauses the rush-hour simulator inside the tour, so guests arrive,
 * wait, eat and leave live. Only the tab that runs the floor can drive it;
 * a tour mirroring an open dashboard says so instead.
 */
export function RushControl({ compact = false }: { compact?: boolean }) {
  const source = useFloorStore((s) => s.source);
  const running = useFloorStore((s) => s.sim.running);
  const queue = useFloorStore((s) => s.sim.queueDepth);
  useFloorStore((s) => s.clock); // re-check engine ownership as time moves
  const owner = floorEngine.active;

  if (source !== "sim" || !owner) {
    if (compact) return null;
    return (
      <div className="rounded-full border border-black/8 bg-white/95 px-3 py-1.5 text-[11px] font-medium text-zinc-500 shadow-sm">
        Live rush runs on your open dashboard
      </div>
    );
  }
  return (
    <div className="pointer-events-auto flex items-center gap-1.5">
      <button
        onClick={() => floorEngine.setSimRunning(!running)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold shadow-sm transition-all active:scale-[0.97] ${
          running
            ? "border-[#EA580C]/40 bg-[#FFF4EE] text-[#C2410C]"
            : "border-black/10 bg-[#18181B] text-white hover:bg-zinc-800"
        }`}
        title={running ? "Pause the simulated rush" : "Guests arrive, wait, eat and leave, live"}
      >
        {running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
        {running ? (
          <>
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#EA580C] opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#EA580C]" />
            </span>
            Live rush · {queue} queued
          </>
        ) : compact ? (
          "Live rush"
        ) : (
          "Run a live rush"
        )}
      </button>
      <button
        onClick={() => floorEngine.resetSim()}
        aria-label="Reset the café"
        title="Reset the café to the start of the story"
        className="grid h-7 w-7 place-items-center rounded-full border border-black/10 bg-white/95 text-zinc-700 shadow-sm transition-all hover:bg-white active:scale-95"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </div>
  );
}

/** The latest floor changes in plain words, newest first. */
export function TourEventFeed({ onPick }: { onPick: (tableId: string) => void }) {
  const events = useFloorStore((s) => s.events);
  const clock = useFloorStore((s) => s.clock);
  const recent = events.slice(0, 4);
  if (!recent.length) return null;
  return (
    <div className="pointer-events-auto w-[300px] rounded-2xl border border-black/8 bg-white/95 p-2.5 text-[11px] shadow-sm">
      <div className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Latest on the floor</div>
      <AnimatePresence initial={false}>
        {recent.map((e) => {
          const ago = Math.max(0, Math.round((clock - e.t) / 1000));
          const bad = e.kind === "SLA_ESCALATED" || e.kind === "WALKAWAY";
          return (
            <motion.button
              key={e.id}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              onClick={() => onPick(e.tableId)}
              className="flex w-full items-baseline gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-black/[0.04]"
            >
              <span className={`shrink-0 font-semibold ${bad ? "text-red-700" : "text-zinc-900"}`}>{e.tableName}</span>
              <span className="min-w-0 flex-1 truncate text-zinc-600">{EVENT_TEXT[e.kind](e)}</span>
              <span className="shrink-0 font-mono text-[10px] text-zinc-400">{ago < 60 ? `${ago}s` : `${Math.floor(ago / 60)}m`}</span>
            </motion.button>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/** Details of one table and what the AI would do about it. */
export function TableInspector({ tableId, onClose, dashboardHref }: { tableId: string; onClose: () => void; dashboardHref: string }) {
  const table = useFloorStore((s) => s.tables.find((t) => t.id === tableId));
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queue = useFloorStore((s) => s.sim.queueDepth);
  if (!table) return null;

  const display = getDisplayStatus(table, clock, settings, queue);
  const meta = getStatusMeta(display);
  const timer = formatClock(activeTimerMs(table, clock));
  const dwell = tableDwellMinutes(table, clock, settings);
  const guests = table.status === "AVAILABLE" ? 0 : table.lastObs?.personCount || table.guests;
  const ware = table.lastObs?.tablewareLabels ?? [];
  const slaMs = settings.slaSeconds * 1000;
  const slaLeft = table.waitStart !== null ? Math.max(0, slaMs - (clock - table.waitStart)) : slaMs;
  const overdue = isResetOverdue(table, clock);

  const next: Record<DisplayStatus, string> = {
    AVAILABLE: queue > 0 ? `Ready: seat the next party (${queue} waiting in the queue).` : "Ready for the next party.",
    WAITING: `Guests are seated but nothing is on the table yet. ${formatClock(slaLeft)} left on the ${formatMinutes(slaMs)} service SLA (first food or drink).`,
    URGENT: `Nothing served after ${formatMinutes(slaMs)}: the kitchen ticket is bumped to priority and a runner checks in. Guests usually give up around ${formatMinutes(tableWalkawayMs(slaMs))}.`,
    DINING: "Food or drinks are on the table. Watching dwell time against spend.",
    DIRTY: overdue
      ? `Reset overdue: dirty for ${timer}, past the ${LIMITS.resetTargetMinutes}-minute target. A busser is dispatched now.`
      : `Guests left, leftovers are still on the table: a busser resets it (target ${LIMITS.resetTargetMinutes} min).`,
    LOW_YIELD: `${dwell} min at ${formatIdr(table.posBillIdr)} while ${queue} parties wait (rule: ${formatIdr(settings.minSpendIdr)} per ${settings.maxDwellMins} min). A soft upsell is drafted and waits for your approval.`,
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ type: "spring", stiffness: 380, damping: 30 }}
      className="pointer-events-auto max-h-[70vh] w-full overflow-y-auto rounded-2xl border border-black/10 bg-white p-4 shadow-xl"
      role="dialog"
      aria-label={`${table.name} details`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-display text-lg font-bold text-zinc-900">{table.name}</div>
          <span
            className="mt-0.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
            style={{ backgroundColor: `${meta.hex}1f`, color: meta.hex }}
          >
            {display === "URGENT" ? <AlertTriangle className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.hex }} />}
            {meta.label}
            {display !== "AVAILABLE" && <span className="font-mono">· {timer}</span>}
          </span>
        </div>
        <button onClick={onClose} aria-label="Close table details" className="grid h-7 w-7 place-items-center rounded-full text-zinc-500 hover:bg-black/[0.05] hover:text-zinc-900">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
        <div className="rounded-xl border border-black/6 bg-zinc-50 p-2">
          <div className="flex items-center gap-1 text-zinc-500"><Users className="h-3 w-3" />Guests</div>
          <div className="font-mono text-sm font-bold text-zinc-900">{guests}</div>
        </div>
        <div className="rounded-xl border border-black/6 bg-zinc-50 p-2">
          <div className="flex items-center gap-1 text-zinc-500"><Receipt className="h-3 w-3" />Bill</div>
          <div className="truncate font-mono text-sm font-bold text-zinc-900">{table.posBillIdr ? formatIdrShort(table.posBillIdr) : "–"}</div>
        </div>
        <div className="rounded-xl border border-black/6 bg-zinc-50 p-2">
          <div className="text-zinc-500">Dwell</div>
          <div className="font-mono text-sm font-bold text-zinc-900">{table.status === "DINING" ? `${dwell}m` : "–"}</div>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-zinc-600">
        <UtensilsCrossed className="h-3 w-3 shrink-0 text-zinc-400" />
        {ware.length ? `Camera sees: ${ware.join(", ")}` : "Camera sees no tableware"}
      </div>
      {table.posItems.length > 0 && (
        <div className="mt-1 truncate text-[11px] text-zinc-500">
          POS: {table.posItems.map((i) => `${i.qty}× ${i.name}`).join(", ")}
        </div>
      )}

      <div className="mt-3 flex gap-2 rounded-xl border border-[#EA580C]/20 bg-[#FFF8F3] p-2.5 text-[11.5px] leading-relaxed text-zinc-800">
        <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
        <span>{next[display]}</span>
      </div>

      <Link href={dashboardHref} className="mt-3 block text-center text-[11px] font-semibold text-zinc-600 hover:text-zinc-900">
        See it on the live dashboard →
      </Link>
    </motion.div>
  );
}
