"use client";

// Camera tables past their red SLA, for a person to act on. The same list
// shows in the Live Camera panel and in the dashboard's main HUD.

import { AlertTriangle, BellRing, Check, UserRoundCheck, X } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { useFloorStore } from "@/store/useFloorStore";
import { mmss } from "@/components/vision/drawOverlay";

export default function SlaAlerts({ compact = false }: { compact?: boolean }) {
  const alerts = useFloorStore((s) => s.alerts);
  const clock = useFloorStore((s) => s.clock);
  const source = useFloorStore((s) => s.source);
  const live = alerts.filter((a) => a.status === "open" || a.status === "dispatched");
  if (source === "sim" || live.length === 0) return null;
  return (
    <div className={`rounded-xl border border-red-300/70 bg-red-50/80 ${compact ? "px-2.5 py-2" : "p-2.5"} shadow-xs`} role="region" aria-label="SLA alerts">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-800">
        <BellRing className="h-3.5 w-3.5" />
        Needs attention · {live.length}
      </div>
      <div className={`grid gap-2 ${compact ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2"}`}>
        {live.map((a) => {
          const waiting = a.kind === "WAIT_SLA";
          return (
            <div key={a.id} className="flex gap-2 rounded-lg border border-red-200 bg-white p-1.5 text-xs shadow-xs">
              {a.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.thumb} alt={`${a.tableName} snapshot`} className="h-14 w-14 shrink-0 rounded-md object-cover" />
              ) : (
                <div className="grid h-14 w-14 shrink-0 place-items-center rounded-md bg-red-100 text-red-600">
                  <AlertTriangle className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-zinc-900">
                  {a.tableName} · {waiting ? "Waiting" : "Needs Cleaning"} <span className="font-mono text-red-700">{mmss((clock - a.since) / 1000)}</span>
                </div>
                <div className="text-[11px] text-zinc-500">
                  {a.status === "dispatched" ? "Staff dispatched" : waiting ? "Seated past the service SLA, nothing served" : "Past the 5-minute reset target"}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {a.status === "open" && (
                    <button className="flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => floorEngine.alertAction(a.id, "dispatch")}>
                      <UserRoundCheck className="h-3 w-3" />
                      Dispatch Staff
                    </button>
                  )}
                  <button className="flex items-center gap-1 rounded-md border border-black/15 px-2 py-0.5 text-[11px] font-semibold text-zinc-800" onClick={() => floorEngine.alertAction(a.id, "clear")}>
                    <Check className="h-3 w-3" />
                    Mark Cleared
                  </button>
                  <button className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-zinc-500 hover:text-zinc-900" onClick={() => floorEngine.alertAction(a.id, "dismiss")}>
                    <X className="h-3 w-3" />
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
