"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Flame, Sparkles, Ticket, Users, UtensilsCrossed } from "lucide-react";
import { sendCommand, useStore } from "@/lib/store";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import type { TableState } from "@/lib/types";

type TaskKind = "URGENT" | "DIRTY" | "SERVING";

interface Task {
  t: TableState;
  kind: TaskKind;
  ms: number;
  rank: number;
}

const META: Record<TaskKind, { label: string; action: string; tone: string; ring: string; icon: typeof Flame; ev: "serve" | "clean" }> = {
  URGENT: { label: "URGENT · serve now", action: "Food served", tone: "text-rose-200", ring: "border-rose-500 bg-rose-500/15", icon: Flame, ev: "serve" },
  DIRTY: { label: "DIRTY · reset table", action: "Table cleaned", tone: "text-purple-200", ring: "border-purple-500/70 bg-purple-500/10", icon: Sparkles, ev: "clean" },
  SERVING: { label: "SERVING · order in", action: "Food served", tone: "text-amber-200", ring: "border-amber-500/60 bg-amber-500/10", icon: UtensilsCrossed, ev: "serve" },
};

export default function StaffPage() {
  const tables = useStore((s) => s.tables);
  const clock = useStore((s) => s.clock);
  const staff = useStore((s) => s.staff);
  const [zone, setZone] = useState<"ALL" | "A" | "B">("ALL");
  const [done, setDone] = useState<string[]>([]);

  const tasks = useMemo(() => {
    const out: Task[] = [];
    for (const t of tables) {
      if (zone !== "ALL" && t.zone !== zone) continue;
      const ms = activeTimerMs(t, clock);
      if (t.status === "URGENT") out.push({ t, kind: "URGENT", ms, rank: 0 });
      else if (t.status === "DIRTY") out.push({ t, kind: "DIRTY", ms, rank: 1 });
      else if (t.status === "WAITING") out.push({ t, kind: "SERVING", ms, rank: 2 });
    }
    return out.sort((a, b) => a.rank - b.rank || b.ms - a.ms);
  }, [tables, clock, zone]);

  const complete = (task: Task) => {
    sendCommand({ kind: "table", tableId: task.t.id, event: META[task.kind].ev, actor: "staff" });
    setDone((d) => [`${task.t.name} · ${META[task.kind].action}`, ...d].slice(0, 6));
    if (navigator.vibrate) navigator.vibrate(30);
  };

  const count = (k: TaskKind) => tasks.filter((x) => x.kind === k).length;

  return (
    <div className="mx-auto max-w-md space-y-3 p-3 pb-16">
      <div className="panel p-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Floor runner</div>
            <div className="text-lg font-semibold">Task queue</div>
          </div>
          <div className="flex gap-1.5 text-center text-[10px]">
            <div className="rounded-md bg-rose-500/15 px-2 py-1 text-rose-300"><div className="text-base font-bold">{count("URGENT")}</div>urgent</div>
            <div className="rounded-md bg-purple-500/15 px-2 py-1 text-purple-300"><div className="text-base font-bold">{count("DIRTY")}</div>dirty</div>
            <div className="rounded-md bg-amber-500/15 px-2 py-1 text-amber-300"><div className="text-base font-bold">{count("SERVING")}</div>serving</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 overflow-hidden rounded-lg border border-zinc-700 text-sm">
          {(["ALL", "A", "B"] as const).map((z) => (
            <button key={z} onClick={() => setZone(z)} className={`py-2 ${zone === z ? "bg-zinc-200 font-semibold text-zinc-900" : "bg-zinc-900 text-zinc-400"}`}>
              {z === "ALL" ? "All zones" : `Zone ${z}`}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-zinc-500">
          On shift:
          {staff.filter((s) => s.onShift).map((s) => (
            <span key={s.id} className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">{s.name} · {s.zone}</span>
          ))}
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="panel grid place-items-center gap-2 p-10 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-400" />
          <div className="font-semibold">All clear</div>
          <div className="text-sm text-zinc-500">No tables need you right now. Tasks appear here the moment the cameras flag them.</div>
        </div>
      ) : (
        <ul className="space-y-2">
          {tasks.map((task) => {
            const m = META[task.kind];
            const Icon = m.icon;
            return (
              <li key={task.t.id} className={`fade-up rounded-xl border-2 p-3 ${m.ring} ${task.kind === "URGENT" ? "urgent-pulse" : ""}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <div className={`flex items-center gap-1.5 text-[11px] font-bold tracking-wider ${m.tone}`}><Icon className="h-3.5 w-3.5" />{m.label}</div>
                    <div className="mt-0.5 text-2xl font-bold">{task.t.name}</div>
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      Zone {task.t.zone}
                      {task.t.guests > 0 && <span className="flex items-center gap-0.5"><Users className="h-3 w-3" />{task.t.guests}</span>}
                      {task.t.kitchenPriority !== "normal" && <span className="text-orange-300">🔥 kitchen {task.t.kitchenPriority}</span>}
                      {task.t.voucher && <span className="flex items-center gap-0.5 text-fuchsia-300"><Ticket className="h-3 w-3" />{task.t.voucher.pct}% voucher</span>}
                    </div>
                  </div>
                  <div className={`font-mono text-2xl font-semibold tabular-nums ${m.tone}`}>{formatClock(task.ms)}</div>
                </div>
                <button onClick={() => complete(task)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 py-3 text-base font-semibold text-zinc-900 active:scale-[0.99]">
                  <CheckCircle2 className="h-5 w-5" />{m.action}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {done.length > 0 && (
        <div className="panel p-3 text-xs text-zinc-400">
          <div className="panel-title mb-1">Completed by you</div>
          {done.map((d, i) => <div key={i}>✓ {d}</div>)}
        </div>
      )}
      <p className="text-center text-[11px] text-zinc-600">Synced live with the Command Center (open it in another tab). Every completion is written to the audit trail.</p>
    </div>
  );
}
