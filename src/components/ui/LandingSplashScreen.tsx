"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Activity } from "lucide-react";

const SPLASH_DURATION_MS = 1750;
const COMPLETE_HOLD_MS = 200;

function stageText(progress: number): string {
  if (progress < 38) return "Initializing Edge Vision Engine…";
  if (progress < 78) return "Preparing 3D Architectural Diorama…";
  return "Welcome to MejaVision AI";
}

/**
 * Branded architectural entrance splash screen shown on the landing page
 * before revealing the interactive 3D tour and hero content.
 */
export default function LandingSplashScreen() {
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(true);
  const [progress, setProgress] = useState(0);

  // Lock page scrolling while the splash screen is active.
  useEffect(() => {
    if (!visible) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [visible]);

  // Smoothly animate 0 -> 100%, then lift the splash curtain to reveal the landing page.
  useEffect(() => {
    if (!visible) return;

    let rafId = 0;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    const duration = reduced ? 320 : SPLASH_DURATION_MS;
    const start = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // Smooth architectural ease-out curve that still ticks steadily to 100%.
      const eased = 1 - Math.pow(1 - t, 2.4);
      const pct = Math.min(100, Math.round(eased * 100));
      setProgress(pct);

      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        holdTimer = setTimeout(() => setVisible(false), reduced ? 80 : COMPLETE_HOLD_MS);
      }
    };

    rafId = requestAnimationFrame(step);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVisible(false);
    };
    window.addEventListener("keydown", onKey);

    return () => {
      cancelAnimationFrame(rafId);
      if (holdTimer) clearTimeout(holdTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [visible, reduced]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="landing-splash-screen"
          role="status"
          aria-live="polite"
          aria-label="Loading MejaVision AI"
          initial={{ y: 0, opacity: 1 }}
          exit={
            reduced
              ? { opacity: 0, transition: { duration: 0.2 } }
              : {
                  y: "-100%",
                  transition: { duration: 0.65, ease: [0.76, 0, 0.24, 1] },
                }
          }
          className="fixed inset-0 z-[100] flex flex-col justify-between overflow-hidden bg-[#F6F6F4] px-6 py-6 text-zinc-900 sm:px-10 sm:py-8"
        >
          {/* Subtle architectural blueprint grid & warm ambient studio glow */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.42]"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(24,24,27,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,24,27,0.05) 1px, transparent 1px)",
              backgroundSize: "44px 44px",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-55 blur-3xl"
            style={{
              background:
                "radial-gradient(circle, rgba(234,88,12,0.16) 0%, rgba(212,163,115,0.14) 45%, rgba(246,246,244,0) 75%)",
            }}
          />

          {/* Top architectural metadata strip */}
          <div className="relative z-10 flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
              Privacy-by-Design · Edge CV
            </span>
            <span className="hidden sm:inline">GTU · 3D Spatial Operations</span>
          </div>

          {/* Center brand emblem, wordmark, and live progress */}
          <div className="relative z-10 mx-auto flex w-full max-w-md flex-col items-center text-center">
            <motion.div
              initial={{ scale: reduced ? 1 : 0.88, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: reduced ? 0.15 : 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="relative grid h-20 w-20 place-items-center"
            >
              {/* Concentric sonar rings */}
              {!reduced && (
                <>
                  <motion.span
                    aria-hidden
                    initial={{ scale: 0.85, opacity: 0.5 }}
                    animate={{ scale: 1.85, opacity: 0 }}
                    transition={{ repeat: Infinity, duration: 1.6, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-3xl border border-[#EA580C]/45"
                  />
                  <motion.span
                    aria-hidden
                    initial={{ scale: 0.85, opacity: 0.35 }}
                    animate={{ scale: 1.55, opacity: 0 }}
                    transition={{ repeat: Infinity, duration: 1.6, delay: 0.5, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-3xl border border-[#18181B]/25"
                  />
                </>
              )}

              {/* Orbital SVG progress ring */}
              <svg aria-hidden viewBox="0 0 88 88" className="absolute -inset-1 h-[88px] w-[88px] -rotate-90">
                <circle
                  cx="44"
                  cy="44"
                  r="40"
                  fill="none"
                  stroke="rgba(24,24,27,0.08)"
                  strokeWidth="2"
                />
                <circle
                  cx="44"
                  cy="44"
                  r="40"
                  fill="none"
                  stroke="#EA580C"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 40}
                  strokeDashoffset={2 * Math.PI * 40 * (1 - progress / 100)}
                />
              </svg>

              {/* Matte charcoal brand tile */}
              <div className="relative grid h-14 w-14 place-items-center rounded-2xl bg-[#18181B] text-white shadow-[0_12px_30px_rgba(24,24,27,0.22)]">
                <Activity className="h-7 w-7 text-white" />
                <span className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full bg-[#EA580C] ring-2 ring-[#F6F6F4]" />
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: reduced ? 0 : 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0.15 : 0.45, delay: reduced ? 0 : 0.1, ease: [0.22, 1, 0.36, 1] }}
              className="mt-6"
            >
              <div className="font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
                Meja<span className="text-[#EA580C]">Vision</span>{" "}
                <span className="font-medium text-zinc-500">AI</span>
              </div>
              <p className="mt-2 text-xs font-medium tracking-wide text-zinc-500 sm:text-sm">
                Autonomous Restaurant Floor &amp; Revenue Operations Copilot
              </p>
            </motion.div>

            {/* Progress bar + percentage readout */}
            <motion.div
              initial={{ opacity: 0, y: reduced ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0.15 : 0.4, delay: reduced ? 0 : 0.2 }}
              className="mt-8 w-full max-w-[300px]"
            >
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="font-medium text-zinc-600">{stageText(progress)}</span>
                <span className="font-mono font-bold tabular-nums text-zinc-900">{progress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#18181B] via-[#EA580C] to-[#F59E0B] transition-[width] duration-75"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </motion.div>
          </div>

          {/* Bottom architectural footer + skip action */}
          <div className="relative z-10 flex items-center justify-between text-[11px] text-zinc-500">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              100% In-Browser Inference · Zero Pixels Uploaded
            </span>
            <button
              type="button"
              onClick={() => setVisible(false)}
              className="rounded-full border border-black/10 bg-white/80 px-3 py-1 text-[11px] font-semibold text-zinc-700 transition-colors hover:border-black/25 hover:bg-white hover:text-zinc-950"
            >
              Skip →
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
