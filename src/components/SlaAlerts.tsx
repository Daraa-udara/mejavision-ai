"use client";

// Camera tables past their red SLA, for a person to act on. The same list
// shows in the Live Camera panel and in the dashboard's priority rail.

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, BellRing, Check, Send, X } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { useFloorStore } from "@/store/useFloorStore";
import { mmss } from "@/components/vision/drawOverlay";

export default function SlaAlerts({
  compact = false,
  selectedTableId,
  onSelectTable,
}: {
  compact?: boolean;
  selectedTableId?: string | null;
  onSelectTable?: (tableId: string) => void;
}) {
  const alerts = useFloorStore((s) => s.alerts);
  const clock = useFloorStore((s) => s.clock);
  const source = useFloorStore((s) => s.source);
  const [notice, setNotice] = useState<string | null>(null);

  const live = alerts.filter((a) => a.status === "open" || a.status === "dispatched");
  if (source === "sim" || live.length === 0) return null;

  return (
    <div
      className={`rounded-xl border border-red-300/75 bg-red-50/85 ${compact ? "px-2.5 py-2" : "p-2.5"} shadow-xs`}
      role="region"
      aria-label="Camera alerts needing action"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-red-800">
        <span className="flex items-center gap-1.5">
          <BellRing className="h-3.5 w-3.5" />
          Camera alerts · {live.length}
        </span>
        {notice && (
          <span role="status" aria-live="polite" className="text-[10.5px] font-medium normal-case text-emerald-800">
            {notice}
          </span>
        )}
      </div>

      <div className={`grid gap-2 ${compact ? "grid-cols-1" : "sm:grid-cols-2"}`}>
        {live.map((a) => {
          const waiting = a.kind === "WAIT_SLA";
          const isSelected = selectedTableId === a.tableId;
          return (
            <div
              key={a.id}
              className={`flex gap-2 rounded-lg border bg-white p-2 text-xs shadow-xs transition ${
                isSelected ? "border-[#18181B] ring-1 ring-[#18181B]/20" : "border-red-200"
              }`}
            >
              {a.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.thumb} alt={`${a.tableName} snapshot`} className="h-14 w-14 shrink-0 rounded-md object-cover" />
              ) : (
                <div className="grid h-14 w-14 shrink-0 place-items-center rounded-md bg-red-100 text-red-600">
                  <AlertTriangle className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  {onSelectTable ? (
                    <button
                      type="button"
                      onClick={() => onSelectTable(a.tableId)}
                      className="truncate text-left font-semibold text-zinc-900 underline-offset-2 hover:text-[#EA580C] hover:underline"
                    >
                      {a.tableName} · {waiting ? "Waiting" : "Needs cleaning"}
                    </button>
                  ) : (
                    <span className="truncate font-semibold text-zinc-900">
                      {a.tableName} · {waiting ? "Waiting" : "Needs cleaning"}
                    </span>
                  )}
                  <span className="shrink-0 font-mono font-bold tabular-nums text-red-700">
                    {mmss((clock - a.since) / 1000)}
                  </span>
                </div>

                <div className="mt-0.5 text-[11px] text-zinc-600">
                  {a.status === "dispatched" ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                      Staff sent ·{" "}
                      <Link href="/staff" className="underline hover:text-[#EA580C]">
                        open Staff Queue
                      </Link>
                    </span>
                  ) : waiting ? (
                    "Seated past the service target with no dish detected yet."
                  ) : (
                    "Needs cleanup past the 5-minute reset target."
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {a.status === "open" && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md bg-[#18181B] px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-[#EA580C]"
                      title="Creates a runner task in Staff Queue without changing table status yet"
                      onClick={() => {
                        floorEngine.alertAction(a.id, "dispatch");
                        setNotice(`Staff task sent for ${a.tableName}.`);
                      }}
                    >
                      <Send className="h-3 w-3" />
                      Send staff
                    </button>
                  )}
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md border border-black/15 bg-white px-2 py-1 text-[11px] font-semibold text-zinc-800 transition hover:bg-zinc-50"
                    title={
                      waiting
                        ? "Marks this service alert resolved"
                        : "Marks the table as cleaned and available now"
                    }
                    onClick={() => {
                      floorEngine.alertAction(a.id, "clear");
                      setNotice(
                        waiting
                          ? `Alert marked resolved for ${a.tableName}.`
                          : `${a.tableName} marked as cleaned.`,
                      );
                    }}
                  >
                    <Check className="h-3 w-3" />
                    {waiting ? "Mark resolved" : "Mark as cleaned"}
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-900"
                    onClick={() => {
                      floorEngine.alertAction(a.id, "dismiss");
                      setNotice(`Dismissed alert for ${a.tableName}.`);
                    }}
                  >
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
