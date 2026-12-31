"use client";

import { useEffect, useRef } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { TransitionConsequence } from "@/lib/dashboard/uxHelpers";

export default function ConfirmTransitionModal({
  transition,
  onCancel,
  onConfirm,
}: {
  transition: TransitionConsequence;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-transition-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DFDAD2] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
              <AlertTriangle className="h-4.5 w-4.5" />
            </span>
            <h2 id="confirm-transition-title" className="font-display text-base font-bold text-[#18181B]">
              {transition.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs font-medium text-zinc-600">
          Before continuing, review what will change:
        </p>
        <ul className="mt-2 space-y-1.5 rounded-xl border border-zinc-200 bg-[#F6F6F4] p-3 text-xs text-zinc-700">
          {transition.consequences.map((line, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" aria-hidden />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="btn-ghost min-h-[40px] px-4 text-xs"
          >
            Cancel &amp; keep current session
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="btn-primary min-h-[40px] px-4 text-xs"
          >
            {transition.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
