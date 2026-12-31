"use client";

import { memo, type MutableRefObject } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";

/**
 * Scroll-driven Exterior-to-Interior Zoom-In & Guided 6-Chapter Choreography.
 *
 * All Three.js CatmullRomCurve3 splines and scratch Vector3 instances are
 * pre-allocated at module scope so per-frame sampling inside R3F `useFrame`
 * triggers ZERO heap allocations and ZERO garbage collection pauses.
 *
 * World coordinate reference (1 unit = 1m, audited from CafeArchitecture & RestaurantInterior):
 * - Exterior hero vantage:       [20.5, 13.8, 21.5] -> target [0.3, 1.35, 1.8]
 * - Front patio deck & tables:   z = 4.82..7.58, bistro tables x = 2.75 & 4.95 at z = 6.38
 * - Exterior waiting queue:      x = -2.10..+0.06, z = 5.52..5.66, height y = 0..1.70
 * - Entrance awning canopy:      x = -1.55, z = 4.79..5.81, underside y = 2.66
 * - Double glass entrance door:  x = -1.55 (width 2.26m: -2.68..-0.42), z = 4.74, height 0..2.72
 * - Interior front foyer:        z = 2.85..4.60 (unobstructed clear floor)
 * - Interior central aisle:      x = -0.95..+0.95 (2.02m clear between T4 & T7)
 * - Tables back row (z=-1.75):   T1(-4.1), T2(-1.55), T5(1.55), T6(4.1)
 * - Tables front row (z=+1.85):  T3(-4.1), T4(-1.55), T7(1.55), T8(4.1)
 * - Cashier POS counter:         x = -2.85, z = -4.025, height = 0.986
 * - Espresso & Kitchen Pass:     x = 3.35, z = -4.25, height = 1.00
 */

export interface ScrollWaypoint {
  progress: number;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const ZOOM_SPLINE_WAYPOINTS: readonly ScrollWaypoint[] = [
  // Beat 1 — Establishing Cafe Hero Lock (0.00 -> 0.08)
  { progress: 0.0, position: [20.5, 13.8, 21.5], target: [0.3, 1.35, 1.8], fov: 28 },
  { progress: 0.08, position: [14.2, 8.6, 16.4], target: [0.1, 1.5, 2.2], fov: 38 },
  // Beat 2 — Patio & Queue Push-In Glide (0.08 -> 0.20)
  { progress: 0.15, position: [3.6, 3.25, 11.4], target: [-1.25, 1.45, 3.6], fov: 45 },
  { progress: 0.21, position: [-1.35, 2.12, 6.85], target: [-1.45, 1.38, 1.6], fov: 47 },
  // Beat 3 — Storefront Threshold Penetration (0.20 -> 0.30): clears 1.70m queue & 2.66m canopy
  { progress: 0.26, position: [-1.55, 2.02, 4.74], target: [-0.85, 1.18, -0.5], fov: 46 },
  // Beat 4 — Interior Floor Reveal & Station Handoff (0.30+)
  { progress: 0.34, position: [-0.25, 2.25, 3.15], target: [0.0, 0.95, -1.6], fov: 40 },
  // Clear vertical ascent inside open cutaway atrium (avoids front header beam y=3.63 at z=4.76)
  { progress: 0.41, position: [3.2, 6.9, 3.7], target: [0.0, 0.8, -0.4], fov: 36 },
  // Station 1 — Edge CV Cutaway (all 8 tables + floor brackets + ceiling domes)
  { progress: 0.49, position: [10.4, 12.2, 12.0], target: [-0.2, 0.75, 0.05], fov: 33 },
  // Station 2 — Cashflow & Overtime Spotlight (frames Meja 2 / low-yield table)
  { progress: 0.63, position: [-6.4, 5.4, 5.2], target: [-1.55, 0.85, -1.75], fov: 31 },
  // Station 3 — Kitchen Pass & Waiter Dispatch (frames Espresso Bar, Meja 5 & Meja 6)
  { progress: 0.76, position: [9.8, 7.4, 7.6], target: [2.4, 0.95, -2.2], fov: 32 },
  // Station 4 — Cashier POS Counter & HITL Approval Gate
  { progress: 0.88, position: [-7.9, 5.4, 3.7], target: [-2.5, 1.05, -3.82], fov: 31 },
  // Station 5 — Full Ecosystem Aerial Overview
  { progress: 1.0, position: [19.4, 16.4, 19.4], target: [0.0, 0.6, 0.45], fov: 29 },
] as const;

export interface ScrollChapterDef {
  id: number;
  stationIndex: number;
  shortName: string;
  headline: string;
  subtitle: string;
  /** Scroll progress target when clicking the chapter dot or Jump button */
  midpoint: number;
  /** [start, fadeInEnd, fadeOutStart, end] */
  window: [number, number, number, number];
}

/** Progress at which the camera arrives cleanly inside the interior dining floor */
export const INTERIOR_ARRIVAL_PROGRESS = 0.34;

export const SCROLL_CHAPTERS: readonly ScrollChapterDef[] = [
  {
    id: 0,
    stationIndex: 0,
    shortName: "Overview",
    headline: "Inside the live dining floor.",
    subtitle:
      "Existing overhead CCTV tracks all eight tables locally while the copilot prices bottlenecks in real time.",
    midpoint: 0.34,
    window: [0.29, 0.325, 0.415, 0.445],
  },
  {
    id: 1,
    stationIndex: 1,
    shortName: "Edge CV",
    headline: "Every table mapped. Zero pixels uploaded.",
    subtitle:
      "Browser-side 2×2 tile scans and 6–8× table ROI-Zoom read occupancy and tableware without facial recognition.",
    midpoint: 0.49,
    window: [0.45, 0.48, 0.56, 0.59],
  },
  {
    id: 2,
    stationIndex: 2,
    shortName: "Cashflow",
    headline: "Spot overtime low-yield tables during rush.",
    subtitle:
      "Cross-checks live CV dwell timers against POS bills and door queues to compute exact Rupiah opportunity cost.",
    midpoint: 0.63,
    window: [0.595, 0.625, 0.7, 0.725],
  },
  {
    id: 3,
    stationIndex: 3,
    shortName: "Dispatch",
    headline: "Kitchen bumps and runner paths stay live.",
    subtitle:
      "Urgent SLA breaches like Meja 6 bump kitchen priority automatically while dirty resets route staff cleanly.",
    midpoint: 0.76,
    window: [0.73, 0.755, 0.825, 0.85],
  },
  {
    id: 4,
    stationIndex: 4,
    shortName: "HITL Gate",
    headline: "AI drafts the move. You hold the tap.",
    subtitle:
      "Guest upsells and payroll actions pause at the POS counter with full CV and bill evidence for one-tap approval.",
    midpoint: 0.88,
    window: [0.855, 0.88, 0.93, 0.95],
  },
  {
    id: 5,
    stationIndex: 5,
    shortName: "Impact",
    headline: "Faster turns, higher SLA, verified ledger.",
    subtitle:
      "Every approved move syncs across the Command Center, Staff Runner queue, and tamper-evident audit chain.",
    midpoint: 0.99,
    window: [0.952, 0.972, 1.02, 1.03],
  },
] as const;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function chapterOpacity(
  p: number,
  start: number,
  fadeInEnd: number,
  fadeOutStart: number,
  end: number,
): number {
  if (p < start || p > end) return 0;
  if (p < fadeInEnd) return smoothstep(start, fadeInEnd, p);
  if (p <= fadeOutStart) return 1;
  return 1 - smoothstep(fadeOutStart, end, p);
}

/**
 * Deterministic architectural reveal values driven strictly from damped scroll progress `p`.
 * Reverses cleanly back to exact exterior defaults when scrolling back to `p = 0`.
 */
export interface ScrollChoreography {
  /** 0 = closed double doors, 1 = fully slid open (peaks across threshold penetration) */
  doorOpen: number;
  /** 0 = full storefront glass reflection, 1 = dissolved transparent during threshold glide */
  glassFade: number;
  /** 0 = roof closed on building, 1 = roof lifted & dissolved for elevated cutaway chapters */
  roofLift: number;
  /** 0 = hidden during exterior street push-in, 1 = crisp interior Edge CV overlays */
  overlayOpacity: number;
  /** 1.0 exterior baseline -> 1.14 (+14%) warm interior fill lighting boost */
  interiorLightBoost: number;
  /** 1 = hero exterior HUD visible, 0 = hidden cleanly before threshold penetration */
  heroHudOpacity: number;
  /** 0 = hidden during exterior approach, 1 = interior guided chapter HUD visible */
  guideHudOpacity: number;
}

export function computeScrollChoreography(p: number, out: ScrollChoreography): ScrollChoreography {
  const cp = clamp01(p);
  // Slide entrance double doors open cleanly from 0.16..0.25, keep open inside, close gently after 0.44
  out.doorOpen = smoothstep(0.16, 0.25, cp) * (1 - smoothstep(0.42, 0.5, cp));
  // Dissolve storefront glass smoothly across 0.17..0.26 so camera never clips an opaque pane
  out.glassFade = smoothstep(0.17, 0.26, cp) * (1 - smoothstep(0.38, 0.46, cp));
  // Keep roof closed through exterior + doorway entry (0..0.33), lift cleanly before elevated ascent (0.33..0.41)
  out.roofLift = smoothstep(0.33, 0.41, cp);
  // Restrain dense 3D telemetry during exterior approach, fade smoothly up as camera enters (0.25..0.32)
  out.overlayOpacity = cp <= 0.001 ? 1 : smoothstep(0.25, 0.32, cp);
  // Boost warm interior fill lighting +14% upon crossing inside (0.24..0.33)
  out.interiorLightBoost = 1 + 0.14 * smoothstep(0.24, 0.33, cp) * (1 - smoothstep(0.92, 1.0, cp) * 0.5);
  // Fade exterior hero HUD out smoothly before threshold penetration (0.06..0.16)
  out.heroHudOpacity = 1 - smoothstep(0.06, 0.16, cp);
  // Fade interior guided chapter HUD in cleanly upon interior arrival (0.28..0.33)
  out.guideHudOpacity = smoothstep(0.28, 0.33, cp);
  return out;
}

/** Maps continuous scroll progress `p` to discrete guided chapter index (0..5) */
export function activeScrollChapter(p: number): number {
  if (p < 0.445) return 0;
  if (p < 0.59) return 1;
  if (p < 0.725) return 2;
  if (p < 0.85) return 3;
  if (p < 0.95) return 4;
  return 5;
}

/** Maps continuous scroll progress `p` to RestaurantDiorama station index (0..5) for contextual 3D actors */
export function scrollProgressToStation(p: number): number {
  if (p < 0.42) return 0;
  if (p < 0.57) return 1;
  if (p < 0.71) return 2;
  if (p < 0.84) return 3;
  if (p < 0.94) return 4;
  return 5;
}

// ---------------------------------------------------------------------------
// Guided Scroll Chapter HUD Overlay (LITERAL ZERO React re-renders during scroll!)
// ---------------------------------------------------------------------------
export const ScrollGuideHud = memo(function ScrollGuideHud({
  dashboardHref,
  authenticated,
  guideContainerRef,
  progressBarRef,
  chapterCardRefs,
  chapterDotRefs,
  chapterNumRef,
  chapterNameRef,
  onJumpToProgress,
  onSkipGuide,
}: {
  dashboardHref: string;
  authenticated: boolean;
  guideContainerRef: MutableRefObject<HTMLDivElement | null>;
  progressBarRef: MutableRefObject<HTMLDivElement | null>;
  chapterCardRefs: MutableRefObject<(HTMLDivElement | null)[]>;
  chapterDotRefs: MutableRefObject<(HTMLSpanElement | null)[]>;
  chapterNumRef: MutableRefObject<HTMLSpanElement | null>;
  chapterNameRef: MutableRefObject<HTMLSpanElement | null>;
  onJumpToProgress: (progress: number) => void;
  onSkipGuide: () => void;
}) {
  return (
    <div
      ref={guideContainerRef}
      style={{ opacity: 0, visibility: "hidden" }}
      className="pointer-events-none absolute inset-0 z-30 will-change-[opacity]"
      aria-label="Guided Restaurant Floor Walkthrough"
    >
      {/* Top Architectural Progress Rail + 6 Clickable Chapter Dots */}
      <div className="pointer-events-auto absolute left-0 right-0 top-3 px-4 sm:px-6">
        <div className="mx-auto max-w-[1280px]">
          <div className="relative h-[2px] w-full bg-[#DFDAD2]">
            <div
              ref={progressBarRef}
              style={{ transform: "scaleX(0)" }}
              className="h-full w-full origin-left bg-[#EA580C] will-change-transform"
            />
            <div className="absolute inset-0 flex items-center justify-between">
              {SCROLL_CHAPTERS.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onJumpToProgress(ch.midpoint)}
                  title={`Jump to ${ch.shortName}`}
                  aria-label={`Jump to chapter ${ch.id + 1}: ${ch.shortName}`}
                  className="group relative -my-2 flex items-center justify-center p-2"
                >
                  <span
                    ref={(el) => {
                      chapterDotRefs.current[ch.id] = el;
                    }}
                    className={`block rounded-full transition-transform duration-150 ${
                      ch.id === 0
                        ? "h-2.5 w-2.5 bg-[#EA580C] ring-4 ring-[#EA580C]/20"
                        : "h-1.5 w-1.5 bg-[#8C847D] group-hover:scale-125 group-hover:bg-[#18181B]"
                    }`}
                  />
                  <span
                    className={`pointer-events-none absolute top-5 hidden whitespace-nowrap rounded-md border border-[#DFDAD2] bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-[#18181B] opacity-0 transition-opacity group-hover:opacity-100 sm:block ${
                      ch.id === 0
                        ? "left-0"
                        : ch.id === SCROLL_CHAPTERS.length - 1
                          ? "right-0"
                          : "left-1/2 -translate-x-1/2"
                    }`}
                  >
                    {ch.id + 1}. {ch.shortName}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-end">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#DFDAD2] bg-white/92 px-3 py-1 text-[11px] font-semibold text-[#4E4844]">
              <span ref={chapterNumRef} className="font-mono font-bold tabular-nums text-[#EA580C]">
                1/{SCROLL_CHAPTERS.length}
              </span>
              <span className="h-3 w-px bg-[#DFDAD2]" aria-hidden />
              <span ref={chapterNameRef} className="text-[#18181B]">
                {SCROLL_CHAPTERS[0].shortName}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom-Left Crisp High-Opacity Chapter Story Card (zero backdrop-blur-xl, 1px border) */}
      <div className="pointer-events-none absolute bottom-5 left-4 w-[calc(100vw-2rem)] max-w-[416px] sm:left-8">
        <div className="relative min-h-[156px]">
          {SCROLL_CHAPTERS.map((ch, idx) => (
            <div
              key={ch.id}
              ref={(el) => {
                chapterCardRefs.current[idx] = el;
              }}
              style={{ opacity: 0 }}
              className="absolute bottom-0 left-0 right-0 rounded-2xl border border-[#DFDAD2] bg-white/94 p-4 sm:p-5 will-change-transform"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EA580C]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" />
                  {ch.shortName}
                </span>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-[#6E6761]">
                  {ch.id + 1} / {SCROLL_CHAPTERS.length}
                </span>
              </div>
              <h2 className="mt-1.5 font-display text-lg font-bold leading-snug tracking-tight text-[#18181B] sm:text-xl">
                {ch.headline}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">{ch.subtitle}</p>

              {ch.id === SCROLL_CHAPTERS.length - 1 && (
                <div className="mt-3.5">
                  <Link
                    href={dashboardHref}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
                  >
                    <span>{authenticated ? "Open Command Center" : "Sign In for Command Center"}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Bottom-Right Quiet Escape Hatch + Return to Exterior Tour */}
      <div className="pointer-events-auto absolute bottom-5 right-4 flex items-center gap-2 sm:right-6">
        <button
          type="button"
          onClick={() => onJumpToProgress(0)}
          className="hidden items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white/92 px-3 py-1.5 text-xs font-semibold text-[#4E4844] transition-colors hover:border-[#18181B] hover:text-[#18181B] sm:inline-flex"
        >
          Exterior Tour
        </button>
        <button
          type="button"
          onClick={onSkipGuide}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white/92 px-3.5 py-1.5 text-xs font-semibold text-[#262321] transition-colors hover:border-[#EA580C] hover:text-[#EA580C]"
        >
          <span>Skip 3D Tour</span>
          <ArrowDown className="h-3.5 w-3.5 text-[#EA580C]" />
        </button>
      </div>
    </div>
  );
});
