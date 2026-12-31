"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Sparkles,
  Ticket,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { sendCommand, useFloorStore } from "@/store/useFloorStore";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import type { TableState } from "@/lib/types";

type TaskKind = "URGENT" | "DIRTY" | "SERVING";

interface TableTask {
  t: TableState;
  kind: TaskKind;
  ms: number;
  rank: number;
}

const META: Record<
  TaskKind,
  {
    label: string;
    action: string;
    tone: string;
    card: string;
    btn: string;
    icon: typeof AlertTriangle;
    ev: "serve" | "clean";
  }
> = {
  URGENT: {
    label: "URGENT SLA · past target",
    action: "Mark as served",
    tone: "text-red-700",
    card: "border-red-600/80 bg-red-50/90",
    btn: "bg-[#DC2626] text-white hover:bg-red-700",
    icon: AlertTriangle,
    ev: "serve",
  },
  DIRTY: {
    label: "DIRTY · reset table",
    action: "Mark as cleaned",
    tone: "text-amber-800",
    card: "border-amber-600/50 bg-amber-50/85",
    btn: "bg-[#18181B] text-white hover:bg-zinc-800",
    icon: Sparkles,
    ev: "clean",
  },
  SERVING: {
    label: "WAITING · order in",
    action: "Mark as served",
    tone: "text-amber-700",
    card: "border-amber-500/45 bg-white",
    btn: "bg-[#18181B] text-white hover:bg-zinc-800",
    icon: UtensilsCrossed,
    ev: "serve",
  },
};

export default function StaffPage() {
  const source = useFloorStore((s) => s.source);
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const staff = useFloorStore((s) => s.staff);
  const staffTasks = useFloorStore((s) => s.staffTasks);
  const [zone, setZone] = useState<"ALL" | "A" | "B">("ALL");
  const [done, setDone] = useState<string[]>([]);
  const [lockedIds, setLockedIds] = useState<Record<string, boolean>>({});

  const tableTasks = useMemo(() => {
    const out: TableTask[] = [];
    for (const t of tables) {
      if (zone !== "ALL" && t.zone !== zone) continue;
      const ms = activeTimerMs(t, clock);
      if (t.status === "URGENT") out.push({ t, kind: "URGENT", ms, rank: 0 });
      else if (t.status === "DIRTY") out.push({ t, kind: "DIRTY", ms, rank: 1 });
      else if (t.status === "WAITING") out.push({ t, kind: "SERVING", ms, rank: 2 });
    }
    return out.sort((a, b) => a.rank - b.rank || b.ms - a.ms);
  }, [tables, clock, zone]);

  const hitlTasks = useMemo(
    () =>
      staffTasks.filter(
        (tk) => !tk.completed && (zone === "ALL" || tk.zone === zone),
      ),
    [staffTasks, zone],
  );

  const completeTableTask = (task: TableTask) => {
    const key = `table:${task.t.id}`;
    if (lockedIds[key]) return;
    setLockedIds((m) => ({ ...m, [key]: true }));
    sendCommand({ kind: "table", tableId: task.t.id, event: META[task.kind].ev, actor: "staff" });
    setDone((d) => [`${task.t.name} · ${META[task.kind].action}`, ...d].slice(0, 8));
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(30);
    setTimeout(() => setLockedIds((m) => ({ ...m, [key]: false })), 350);
  };

  const completeHitlTask = (id: string, title: string) => {
    const key = `task:${id}`;
    if (lockedIds[key]) return;
    setLockedIds((m) => ({ ...m, [key]: true }));
    sendCommand({ kind: "complete_task", taskId: id });
    setDone((d) => [title, ...d].slice(0, 8));
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(30);
    setTimeout(() => setLockedIds((m) => ({ ...m, [key]: false })), 350);
  };

  const sourceLabel =
    source === "sim" ? "Simulation" : source === "demo" ? "Recorded CCTV" : "Camera";

  const count = (k: TaskKind) => tableTasks.filter((x) => x.kind === k).length;
  const totalOpen = tableTasks.length + hitlTasks.length;

  return (
    <div className="mx-auto max-w-md space-y-3.5 p-3.5 pb-20">
      {/* Mobile-First Floor Runner Header */}
      <div className="panel p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="panel-title !text-xs !text-[#EA580C]">Floor runner · {sourceLabel}</div>
            <h1 className="mt-0.5 font-display text-xl font-bold text-zinc-900">Task Queue</h1>
          </div>
          <div className="flex gap-1.5 text-center text-[10px] font-semibold">
            <div className="rounded-xl border border-red-600/30 bg-red-50 px-2.5 py-1.5 text-red-700">
              <div className="font-mono text-base font-bold leading-none">{count("URGENT")}</div>
              <div className="mt-0.5 uppercase">urgent</div>
            </div>
            <div className="rounded-xl border border-amber-600/30 bg-amber-50 px-2.5 py-1.5 text-amber-800">
              <div className="font-mono text-base font-bold leading-none">{count("DIRTY")}</div>
              <div className="mt-0.5 uppercase">dirty</div>
            </div>
            <div className="rounded-xl border border-violet-500/30 bg-violet-50 px-2.5 py-1.5 text-violet-800">
              <div className="font-mono text-base font-bold leading-none">{hitlTasks.length}</div>
              <div className="mt-0.5 uppercase">AI</div>
            </div>
          </div>
        </div>

        {/* Sliding Matte Charcoal Zone Switcher */}
        <div className="mt-3.5 grid grid-cols-3 gap-1 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-1 text-sm">
          {(["ALL", "A", "B"] as const).map((z) => {
            const active = zone === z;
            return (
              <button
                key={z}
                onClick={() => setZone(z)}
                className={`relative rounded-lg py-2 text-xs font-semibold transition-colors sm:text-sm ${
                  active ? "text-white" : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="staff-zone-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-[#18181B]"
                  />
                )}
                <span className="relative z-10">{z === "ALL" ? "All zones" : `Zone ${z}`}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
          <span className="uppercase tracking-wider">On shift:</span>
          {staff
            .filter((s) => s.onShift)
            .map((s) => (
              <span
                key={s.id}
                className="rounded-full border border-black/[0.08] bg-[#F6F6F4] px-2 py-0.5 font-medium text-zinc-700"
              >
                {s.name} · {s.zone}
              </span>
            ))}
        </div>
      </div>

      {/* Approved Agentic HITL Tasks (Soft Upsell / Policy Check-in / Recovery) */}
      {hitlTasks.length > 0 && (
        <div className="space-y-2.5">
          <div className="panel-title flex items-center gap-1.5 px-1 !text-violet-700">
            <Bot className="h-3.5 w-3.5" />
            Manager-Approved Agent Dispatches ({hitlTasks.length})
          </div>
          <AnimatePresence initial={false}>
            {hitlTasks.map((tk) => (
              <motion.div
                key={tk.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="rounded-2xl border-2 border-violet-500/50 bg-violet-50/85 p-4 shadow-sm"
              >
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-violet-800">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    {tk.kind.replace("_", " ")} · Zone {tk.zone}
                  </span>
                  <span className="font-mono">{tk.tableName}</span>
                </div>
                <div className="mt-1 font-display text-lg font-bold text-zinc-900">{tk.title}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-700">{tk.detail}</p>
                <button
                  onClick={() => completeHitlTask(tk.id, tk.title)}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#18181B] py-2.5 text-sm font-semibold text-white transition-transform hover:bg-zinc-800 active:scale-[0.98]"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Confirm Delivered
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* Live Table State Tasks */}
      {totalOpen === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="panel grid place-items-center gap-3 p-10 text-center"
        >
          <span className="grid h-14 w-14 place-items-center rounded-2xl border border-emerald-300 bg-emerald-50">
            <CheckCircle2 className="h-8 w-8 text-emerald-600" />
          </span>
          <div className="font-display text-lg font-bold text-zinc-900">All clear</div>
          <div className="max-w-xs text-sm text-zinc-500">
            No tables need attention right now. New camera alerts and manager-approved HITL dispatches appear here instantaneously.
          </div>
        </motion.div>
      ) : (
        <ul className="space-y-2.5">
          <AnimatePresence initial={false}>
            {tableTasks.map((task) => {
              const m = META[task.kind];
              const Icon = m.icon;
              const isUrgent = task.kind === "URGENT";
              return (
                <motion.li
                  key={task.t.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 360, damping: 28 }}
                  className={`rounded-2xl border-2 p-4 shadow-sm ${m.card}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${m.tone}`}>
                        {isUrgent ? (
                          <span className="relative flex h-3.5 w-3.5 items-center justify-center">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#DC2626] opacity-75" />
                            <AlertTriangle className="relative h-3.5 w-3.5 text-[#DC2626]" />
                          </span>
                        ) : (
                          <Icon className="h-3.5 w-3.5" />
                        )}
                        {m.label}
                      </div>
                      <div className="mt-1 font-display text-2xl font-bold text-zinc-900">{task.t.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-600">
                        <span className="rounded-md bg-black/[0.06] px-1.5 py-0.5 text-[11px] font-medium">Zone {task.t.zone}</span>
                        {task.t.guests > 0 && (
                          <span className="flex items-center gap-1 font-mono">
                            <Users className="h-3 w-3 text-zinc-500" />
                            {task.t.guests}
                          </span>
                        )}
                        {task.t.kitchenPriority !== "normal" && (
                          <span className="rounded-md bg-orange-100 px-1.5 py-0.5 text-[11px] font-semibold text-orange-800">
                            🔥 kitchen {task.t.kitchenPriority}
                          </span>
                        )}
                        {task.t.voucher && (
                          <span className="flex items-center gap-0.5 rounded-md bg-fuchsia-100 px-1.5 py-0.5 text-[11px] font-semibold text-fuchsia-800">
                            <Ticket className="h-3 w-3" />
                            {task.t.voucher.pct}% voucher
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={`font-mono text-2xl font-bold tabular-nums ${m.tone}`}>
                      {formatClock(task.ms)}
                    </div>
                  </div>
                  <button
                    onClick={() => completeTableTask(task)}
                    className={`mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-transform active:scale-[0.98] ${m.btn}`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {m.action}
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}

      {done.length > 0 && (
        <div className="panel p-3.5 text-xs text-zinc-700">
          <div className="panel-title mb-2 !text-emerald-700">Completed by you</div>
          <ul className="space-y-1">
            {done.map((d, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="font-bold text-emerald-600">✓</span>
                {d}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-center text-[11px] text-zinc-500">
        Updates live with the Command Center. Every task you finish is saved to the activity log.
      </p>
    </div>
  );
}
