"use client";

import { useEffect, useRef } from "react";

/**
 * Spatial Aurora & Reactive Coordinate Field.
 * Pure GPU-composited transforms + rAF-throttled CSS pointer variables.
 * Automatically disables pointer tracking on touch devices and pauses
 * continuous animations under prefers-reduced-motion.
 */
export default function AmbientBackground({ calm = false }: { calm?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!finePointer || reduced) return;

    let raf = 0;
    let tx = window.innerWidth * 0.5;
    let ty = window.innerHeight * 0.3;
    let cx = tx;
    let cy = ty;
    let active = false;

    const tick = () => {
      cx += (tx - cx) * 0.14;
      cy += (ty - cy) * 0.14;
      const el = hostRef.current;
      if (el) {
        el.style.setProperty("--cursor-x", `${cx.toFixed(1)}px`);
        el.style.setProperty("--cursor-y", `${cy.toFixed(1)}px`);
      }
      if (Math.abs(tx - cx) > 0.4 || Math.abs(ty - cy) > 0.4) {
        raf = requestAnimationFrame(tick);
      } else {
        active = false;
      }
    };

    const onMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      if (!active) {
        active = true;
        raf = requestAnimationFrame(tick);
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#06080d]"
    >
      {/* Drifting Aurora Mesh Orbs */}
      <div
        className={`absolute inset-0 transition-opacity duration-700 ${
          calm ? "opacity-50" : "opacity-100"
        }`}
      >
        <div
          className="aurora-orb-a absolute -left-[12%] -top-[18%] h-[58vh] w-[58vw] max-w-[780px] rounded-full blur-[120px]"
          style={{
            background:
              "radial-gradient(circle at 40% 40%, rgba(16, 185, 129, 0.20), rgba(6, 182, 212, 0.08) 48%, transparent 72%)",
          }}
        />
        <div
          className="aurora-orb-b absolute -right-[10%] top-[8%] h-[54vh] w-[52vw] max-w-[720px] rounded-full blur-[130px]"
          style={{
            background:
              "radial-gradient(circle at 55% 45%, rgba(6, 182, 212, 0.16), rgba(59, 130, 246, 0.07) 50%, transparent 72%)",
          }}
        />
        <div
          className="aurora-orb-c absolute bottom-[-18%] left-[22%] h-[48vh] w-[56vw] max-w-[760px] rounded-full blur-[130px]"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(139, 92, 246, 0.12), rgba(16, 185, 129, 0.06) 52%, transparent 72%)",
          }}
        />
      </div>

      {/* Subtle architectural coordinate grid */}
      <div
        className={`spatial-grid absolute inset-0 transition-opacity duration-700 ${
          calm ? "opacity-35" : "opacity-65"
        }`}
        style={{
          maskImage:
            "radial-gradient(ellipse 85% 75% at 50% 20%, black 20%, transparent 90%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 85% 75% at 50% 20%, black 20%, transparent 90%)",
        }}
      />

      {/* Cursor-reactive radar highlight over coordinate grid (desktop only) */}
      <div
        className={`spatial-grid-radar absolute inset-0 transition-opacity duration-700 ${
          calm ? "opacity-45" : "opacity-90"
        }`}
      />

      {/* Soft radial cursor glow */}
      <div
        className={`absolute inset-0 transition-opacity duration-700 ${
          calm ? "opacity-35" : "opacity-75"
        }`}
        style={{
          background:
            "radial-gradient(460px circle at var(--cursor-x) var(--cursor-y), rgba(16, 185, 129, 0.07), rgba(6, 182, 212, 0.03) 40%, transparent 70%)",
        }}
      />

      {/* Top atmospheric vignette for high navbar/text contrast */}
      <div
        className="absolute inset-x-0 top-0 h-40"
        style={{
          background:
            "linear-gradient(to bottom, rgba(6, 8, 13, 0.72), transparent)",
        }}
      />

      {/* Subtle static film grain to prevent gradient banding */}
      <div className="film-grain absolute inset-0 opacity-[0.03]" />
    </div>
  );
}
