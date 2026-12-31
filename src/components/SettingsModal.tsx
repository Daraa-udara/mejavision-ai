"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { SlidersHorizontal, X } from "lucide-react";
import { audit, getState, updateSettings, useStore } from "@/lib/store";
import { floorEngine } from "@/lib/floorEngine";
import type { Settings } from "@/lib/types";
import { formatIdr } from "@/lib/economics";
import { DEFAULT_SIM_SPEED, LIMITS, SIM_SPEEDS, isSimSpeed, speedHint } from "@/lib/timing";

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const current = useStore((s) => s.settings);
  const [draft, setDraft] = useState<Settings>(current);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onClose]);

  const save = () => {
    const prev = getState().settings;
    const clean: Settings = {
      ...draft,
      // Restaurant time: 3 to 45 minutes, in whole minutes.
      slaSeconds: Math.min(45, Math.max(3, Math.round(draft.slaSeconds / 60) || LIMITS.slaMinutes)) * 60,
      avgCheckIdr: Math.min(5_000_000, Math.max(5_000, Math.round(draft.avgCheckIdr) || 85_000)),
      tableCount: Math.min(12, Math.max(4, Math.round(draft.tableCount) || 8)),
      graceSeconds: Math.min(60, Math.max(1, draft.graceSeconds || 5)),
      dwellSeconds: Math.min(10, Math.max(0.5, draft.dwellSeconds || 1.5)),
      minSpendIdr: Math.min(2_000_000, Math.max(10_000, Math.round(draft.minSpendIdr) || 50_000)),
      maxDwellMins: Math.min(360, Math.max(30, Math.round(draft.maxDwellMins) || LIMITS.maxDwellMinutes)),
      demoSpeed: isSimSpeed(draft.demoSpeed) ? draft.demoSpeed : DEFAULT_SIM_SPEED,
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
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4"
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
          <button ref={closeBtnRef} className="btn-ghost !h-8 !w-8 !rounded-lg !p-0" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">Service SLA (min, 3–45)</span>
              <input
                type="number"
                min={3}
                max={45}
                className={field}
                value={draft.slaSeconds / 60}
                onChange={(e) => setDraft({ ...draft, slaSeconds: Number(e.target.value) * 60 })}
              />
              <span className="mt-1 block text-[10.5px] leading-snug text-zinc-500">Seated until the first food or drink. Past it the table turns red.</span>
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
          <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-3.5">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#C2410C]">
              Cashflow Supervisor · Minimum Order Policy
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
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">Simulator speed (2D rush)</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-1">
              {SIM_SPEEDS.map((v) => {
                const active = draft.demoSpeed === v;
                return (
                  <button
                    key={v}
                    type="button"
                    className={`relative rounded-lg py-2 text-sm font-semibold transition-colors ${
                      active ? "text-white" : "text-zinc-600 hover:text-zinc-900"
                    }`}
                    onClick={() => setDraft({ ...draft, demoSpeed: v })}
                    title={speedHint(v)}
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
            <span className="mt-1 block text-[10.5px] text-zinc-500">{speedHint(draft.demoSpeed)}. Cameras always run in real time.</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">Camera seat filter (real s)</span>
              <input
                type="number"
                step={0.5}
                className={field}
                value={draft.dwellSeconds}
                onChange={(e) => setDraft({ ...draft, dwellSeconds: Number(e.target.value) })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-700">Camera exit grace (real s)</span>
              <input
                type="number"
                className={field}
                value={draft.graceSeconds}
                onChange={(e) => setDraft({ ...draft, graceSeconds: Number(e.target.value) })}
              />
            </label>
          </div>

          <p className="rounded-xl border border-black/[0.06] bg-[#F6F6F4] px-3 py-2 text-[11px] leading-relaxed text-zinc-500">
            Timers count restaurant time. The two camera filters are real seconds that smooth detector noise; the simulator does not
            use them. Changing table count or SLA restarts the floor simulator. All changes are logged to the immutable FNV-1a audit trail.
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
