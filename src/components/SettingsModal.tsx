"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { audit, getState, updateSettings, useStore } from "@/lib/store";
import { floorEngine } from "@/lib/floorEngine";
import type { Settings } from "@/lib/types";
import { formatIdr } from "@/lib/economics";

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const current = useStore((s) => s.settings);
  const [draft, setDraft] = useState<Settings>(current);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = () => {
    const prev = getState().settings;
    const clean: Settings = {
      ...draft,
      slaSeconds: Math.min(1800, Math.max(5, Math.round(draft.slaSeconds) || 15)),
      avgCheckIdr: Math.min(5_000_000, Math.max(5_000, Math.round(draft.avgCheckIdr) || 85_000)),
      tableCount: Math.min(12, Math.max(4, Math.round(draft.tableCount) || 8)),
      graceSeconds: Math.min(60, Math.max(1, draft.graceSeconds || 5)),
      dwellSeconds: Math.min(10, Math.max(0.5, draft.dwellSeconds || 1.5)),
    };
    updateSettings(clean);
    const changed = (Object.keys(clean) as (keyof Settings)[]).filter((k) => clean[k] !== prev[k]);
    if (changed.length) {
      audit("manager", "settings_changed", changed.map((k) => `${k}: ${prev[k]} → ${clean[k]}`).join(", "));
      if (clean.tableCount !== prev.tableCount || clean.slaSeconds !== prev.slaSeconds) floorEngine.applySettingsChange();
    }
    onClose();
  };

  const field = "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500";

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="panel w-full max-w-md bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Operations Settings</h2>
          <button className="btn-ghost !px-2" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-400">SLA threshold (seconds) · 15 for demo, 300 for real service</span>
            <input type="number" className={field} value={draft.slaSeconds} onChange={(e) => setDraft({ ...draft, slaSeconds: Number(e.target.value) })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-400">Average check per guest (IDR) · {formatIdr(draft.avgCheckIdr || 0)}</span>
            <input type="number" step={5000} className={field} value={draft.avgCheckIdr} onChange={(e) => setDraft({ ...draft, avgCheckIdr: Number(e.target.value) })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-400">Table count (floor simulator, 4-12)</span>
            <input type="number" min={4} max={12} className={field} value={draft.tableCount} onChange={(e) => setDraft({ ...draft, tableCount: Number(e.target.value) })} />
          </label>
          <div>
            <span className="mb-1 block text-xs text-zinc-400">Demo speed</span>
            <div className="grid grid-cols-3 gap-2">
              {([1, 3, 10] as const).map((v) => (
                <button key={v} className={draft.demoSpeed === v ? "btn-primary" : "btn-ghost"} onClick={() => setDraft({ ...draft, demoSpeed: v })}>
                  {v}x
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs text-zinc-400">Dwell filter (s)</span>
              <input type="number" step={0.5} className={field} value={draft.dwellSeconds} onChange={(e) => setDraft({ ...draft, dwellSeconds: Number(e.target.value) })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-zinc-400">Exit grace (s)</span>
              <input type="number" className={field} value={draft.graceSeconds} onChange={(e) => setDraft({ ...draft, graceSeconds: Number(e.target.value) })} />
            </label>
          </div>
          <p className="text-xs text-zinc-500">Changing table count or SLA restarts the floor simulator. All changes are written to the audit trail.</p>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save}>Save settings</button>
        </div>
      </div>
    </div>
  );
}
