"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { SlidersHorizontal, X } from "lucide-react";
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
      minSpendIdr: Math.min(2_000_000, Math.max(10_000, Math.round(draft.minSpendIdr) || 50_000)),
      maxDwellMins: Math.min(360, Math.max(15, Math.round(draft.maxDwellMins) || 120)),
      cashflowTimeScale: Math.min(180, Math.max(1, Math.round(draft.cashflowTimeScale) || 60)),
    };
    updateSettings(clean);
    const changed = (Object.keys(clean) as (keyof Settings)[]).filter((k) => clean[k] !== prev[k]);
    if (changed.length) {
      audit("manager", "settings_changed", changed.map((k) => `${k}: ${prev[k]} → ${clean[k]}`).join(", "));
      if (clean.tableCount !== prev.tableCount || clean.slaSeconds !== prev.slaSeconds) floorEngine.applySettingsChange();
    }
    onClose();
  };

  const field =
    "w-full rounded-xl border border-black/[0.12] bg-[#F6F6F4] px-3 py-2 font-mono text-sm text-zinc-900 outline-none transition-colors focus:border-[#18181B] focus:bg-white";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 grid place-items-center bg-black/35 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-black/10 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#18181B] text-white">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-zinc-900">Operations &amp; Policy Settings</h2>
              <p className="text-[11px] text-zinc-500">SLA thresholds, CV filters, and Cashflow minimum-spend rules</p>
            </div>
          </div>
          <button className="btn-ghost !h-8 !w-8 !rounded-lg !p-0" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">SLA threshold (sec)</span>
              <input
                type="number"
                className={field}
                value={draft.slaSeconds}
                onChange={(e) => setDraft({ ...draft, slaSeconds: Number(e.target.value) })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">Table count (4–12)</span>
              <input
                type="number"
                min={4}
                max={12}
                className={field}
                value={draft.tableCount}
                onChange={(e) => setDraft({ ...draft, tableCount: Number(e.target.value) })}
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-700">
              Average check per guest (IDR) · <span className="font-mono text-emerald-700">{formatIdr(draft.avgCheckIdr || 0)}</span>
            </span>
            <input
              type="number"
              step={5000}
              className={field}
              value={draft.avgCheckIdr}
              onChange={(e) => setDraft({ ...draft, avgCheckIdr: Number(e.target.value) })}
            />
          </label>

          {/* AI Cashflow Supervisor Minimum Order Policy */}
          <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-3.5">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-violet-800">
              AI Cashflow Supervisor · Minimum Order Policy
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-700">
                  Min spend ({formatIdr(draft.minSpendIdr || 0)})
                </span>
                <input
                  type="number"
                  step={5000}
                  className={field}
                  value={draft.minSpendIdr}
                  onChange={(e) => setDraft({ ...draft, minSpendIdr: Number(e.target.value) })}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-700">Dwell window (mins)</span>
                <input
                  type="number"
                  step={15}
                  className={field}
                  value={draft.maxDwellMins}
                  onChange={(e) => setDraft({ ...draft, maxDwellMins: Number(e.target.value) })}
                />
              </label>
            </div>
            <label className="mt-3 block">
              <div className="mb-1 flex justify-between text-xs font-medium text-zinc-700">
                <span>Demo time-scale (1 real sec = sim mins)</span>
                <span className="font-mono text-violet-700">{draft.cashflowTimeScale}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={120}
                value={draft.cashflowTimeScale}
                onChange={(e) => setDraft({ ...draft, cashflowTimeScale: Number(e.target.value) })}
                className="mv-slider w-full"
              />
            </label>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">Simulator speed</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-1">
              {([1, 3, 10] as const).map((v) => {
                const active = draft.demoSpeed === v;
                return (
                  <button
                    key={v}
                    type="button"
                    className={`relative rounded-lg py-2 text-sm font-semibold transition-colors ${
                      active ? "text-white" : "text-zinc-600 hover:text-zinc-900"
                    }`}
                    onClick={() => setDraft({ ...draft, demoSpeed: v })}
                  >
                    {active && (
                      <motion.span
                        layoutId="settings-speed-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-[#18181B]"
                      />
                    )}
                    <span className="relative z-10 font-mono">{v}x</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">CV Dwell filter (s)</span>
              <input
                type="number"
                step={0.5}
                className={field}
                value={draft.dwellSeconds}
                onChange={(e) => setDraft({ ...draft, dwellSeconds: Number(e.target.value) })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">Exit grace (s)</span>
              <input
                type="number"
                className={field}
                value={draft.graceSeconds}
                onChange={(e) => setDraft({ ...draft, graceSeconds: Number(e.target.value) })}
              />
            </label>
          </div>

          <p className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] px-3 py-2 text-[11px] leading-relaxed text-zinc-500">
            Changing table count or SLA restarts the floor simulator. All changes are logged to the immutable FNV-1a audit trail.
          </p>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={save}>
            Save settings
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
