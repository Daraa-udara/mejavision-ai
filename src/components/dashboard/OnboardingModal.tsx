"use client";

import { useEffect, useRef } from "react";
import { ClipboardList, Film, LayoutGrid, ShieldCheck, X } from "lucide-react";
import type { SourceMode } from "@/lib/types";

export default function OnboardingModal({
  onSelect,
  onSkip,
}: {
  onSelect: (choice: SourceMode, startGuidedTask: boolean) => void;
  onSkip: () => void;
}) {
  const primaryRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    primaryRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSkip();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onSkip]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onSkip();
      }}
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#DFDAD2] bg-white p-5 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#EA580C]">
              First-time setup · Reopen anytime from Help
            </p>
            <h2 id="onboarding-title" className="mt-1 font-display text-lg font-bold text-[#18181B]">
              Choose how you want to explore MejaVision
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600">
              Pick a data source below. Nothing starts your camera or runs AI actions without your click.
            </p>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Close setup dialog"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid gap-2.5">
          <button
            ref={primaryRef}
            type="button"
            onClick={() => onSelect("sim", true)}
            className="group flex w-full items-start gap-3.5 rounded-xl border-2 border-[#18181B] bg-[#F6F6F4] p-3.5 text-left transition hover:border-[#EA580C] hover:bg-orange-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#18181B] text-white group-hover:bg-[#EA580C]">
              <LayoutGrid className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-[#18181B]">Try a busy shift</span>
                <span className="rounded-full bg-[#EA580C] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                  Recommended
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-zinc-600">
                Explore simulated tables, rush timers, and AI approval cards without camera access. Includes an optional 3-step guide.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelect("demo", false)}
            className="group flex w-full items-start gap-3.5 rounded-xl border border-[#DFDAD2] bg-white p-3.5 text-left transition hover:border-zinc-500 hover:bg-[#F6F6F4]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-800">
              <Film className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-[#18181B]">Watch a CCTV example</span>
                <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold text-zinc-700">
                  Recorded clip
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-zinc-600">
                Analyze a recorded café video in real time on this device. Footage is pre-recorded, not a live dining room.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelect("webcam", false)}
            className="group flex w-full items-start gap-3.5 rounded-xl border border-[#DFDAD2] bg-white p-3.5 text-left transition hover:border-zinc-500 hover:bg-[#F6F6F4]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-800">
              <ClipboardList className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-[#18181B]">Report on your own footage</span>
                <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold text-zinc-700">
                  Your CCTV
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-zinc-600">
                Drop in a recording from your own CCTV. MejaVision watches it on this device and writes a one-page report: waits, slow tables, tables left dirty and money lost. A live camera is still available under Input.
              </p>
            </div>
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-600">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Video analysis stays on this device; no face recognition.
          </span>
          <button
            type="button"
            onClick={onSkip}
            className="btn-ghost min-h-[38px] px-3.5 text-xs"
          >
            Skip for now
          </button>
        </div>
      </div>
    </div>
  );
}
