"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Activity } from "lucide-react";

const SPLASH_DURATION_MS = 1650;
const COMPLETE_HOLD_MS = 180;

function stageText(progress: number): string {
  if (progress < 40) return "Starting edge vision engine";
  if (progress < 80) return "Preparing 3D restaurant floor";
  return "Ready";
}

/**
 * Architectural entrance loading screen shown before revealing the landing page.
 */
export default function LandingSplashScreen() {
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(true);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!visible) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;

    let rafId = 0;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    const duration = reduced ? 300 : SPLASH_DURATION_MS;
    const start = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 2.3);
      setProgress(Math.min(100, Math.round(eased * 100)));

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
                  transition: { duration: 0.6, ease: [0.76, 0, 0.24, 1] },
                }
          }
          className="fixed inset-0 z-[100] flex flex-col justify-between overflow-hidden bg-[#F6F6F4] px-6 py-6 text-[#18181B] sm:px-10 sm:py-8"
        >
          {/* Crisp architectural floor grid (solid hairlines, zero blur or radial glow) */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(24,24,27,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,24,27,0.05) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
          />

          {/* Top bar */}
          <div className="relative z-10 flex items-center justify-between text-xs font-medium text-[#6E6761]">
            <span>In-browser Edge CV</span>
            <span className="hidden sm:inline">GTU Dining Room</span>
          </div>

          {/* Center emblem + wordmark + progress */}
          <div className="relative z-10 mx-auto flex w-full max-w-md flex-col items-center text-center">
            <motion.div
              initial={{ scale: reduced ? 1 : 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: reduced ? 0.15 : 0.4, ease: [0.22, 1, 0.36, 1] }}
              className="relative grid h-20 w-20 place-items-center"
            >
              <svg aria-hidden viewBox="0 0 88 88" className="absolute -inset-1 h-[88px] w-[88px] -rotate-90">
                <circle cx="44" cy="44" r="40" fill="none" stroke="#DFDAD2" strokeWidth="2" />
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

              <div className="relative grid h-14 w-14 place-items-center rounded-2xl border border-[#3A3633] bg-[#18181B] text-white">
                <Activity className="h-6 w-6 text-white" />
                <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-[#EA580C] ring-2 ring-[#F6F6F4]" />
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: reduced ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0.15 : 0.4, delay: reduced ? 0 : 0.08 }}
              className="mt-6"
            >
              <div className="font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
                Meja<span className="text-[#EA580C]">Vision</span>{" "}
                <span className="font-medium text-[#6E6761]">AI</span>
              </div>
              <p className="mt-2 text-xs text-[#4E4844] sm:text-sm">
                Restaurant Floor and Cashflow Copilot
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, delay: 0.15 }}
              className="mt-8 w-full max-w-[280px]"
            >
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-[#4E4844]">{stageText(progress)}</span>
                <span className="font-semibold tabular-nums text-[#18181B]">{progress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#DFDAD2]">
                <div
                  className="h-full rounded-full bg-[#EA580C] transition-[width] duration-75"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </motion.div>
          </div>

          {/* Bottom bar */}
          <div className="relative z-10 flex items-center justify-between text-xs text-[#6E6761]">
            <span>Zero video frames leave your browser</span>
            <button
              type="button"
              onClick={() => setVisible(false)}
              className="rounded-full border border-[#DFDAD2] bg-white px-3.5 py-1 text-xs font-semibold text-[#262321] transition-colors hover:border-[#18181B] hover:text-[#18181B]"
            >
              Skip
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
