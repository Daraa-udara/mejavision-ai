"use client";

import React, { Component, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Coins,
  Footprints,
  Home,
  Layers,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Tag,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { useFloorStore, selectLiveMetrics } from "@/store/useFloorStore";
import {
  getDisplayStatus,
  getStatusMeta,
  tableDwellMinutes,
  tableOpportunityCostIdr,
} from "@/lib/status";
import { formatIdr, formatIdrShort, summarize } from "@/lib/economics";
import { floorEngine } from "@/lib/floorEngine";
import { RushControl, StatusLegend, TableInspector, TourEventFeed } from "./TourPanels";
import { notifyWebglResume, reportWebglVisibility, subscribeWebglActive } from "./webglCoordinator";
import {
  INTERIOR_ARRIVAL_PROGRESS,
  SCROLL_CHAPTERS,
  ScrollGuideHud,
  activeScrollChapter,
  chapterOpacity,
  clamp01,
  computeScrollChoreography,
  type ScrollChoreography,
} from "./TourZoomChoreography";

const _hudChoreo: ScrollChoreography = {
  doorOpen: 0,
  glassFade: 0,
  roofLift: 0,
  overlayOpacity: 1,
  interiorLightBoost: 1,
  heroHudOpacity: 1,
  guideHudOpacity: 0,
};

// Strictly load Three.js / R3F client-only inside this Client Component wrapper (NEVER in page.tsx).
const RestaurantDiorama = dynamic(() => import("./RestaurantDiorama"), {
  ssr: false,
  loading: () => (
    <div className="grid h-full w-full place-items-center bg-[#F6F6F4]">
      <div className="flex items-center gap-2.5 rounded-full border border-[#DFDAD2] bg-white px-4 py-2 text-xs font-medium text-[#4E4844]">
        <span className="h-2 w-2 rounded-full bg-[#EA580C]" />
        Initializing 3D architectural diorama…
      </div>
    </div>
  ),
});

interface StationDef {
  id: number;
  short: string;
  badge: string;
  headline: string;
  body: string;
  icon: typeof Home;
  defaultRoofOpen: boolean;
}

const STATIONS: StationDef[] = [
  {
    id: 0,
    short: "Overview",
    badge: "Restaurant Floor & Cashflow Assistant",
    headline: "See every table's status and act before guests walk out.",
    body: "Turns existing overhead cameras into live table timers, flags delays and overdue cleanups early, and pauses every guest offer for one-tap manager approval.",
    icon: Home,
    defaultRoofOpen: false,
  },
  {
    id: 1,
    short: "Edge CV",
    badge: "Privacy-by-Design Edge Vision",
    headline: "Every table tracked. Zero pixels uploaded.",
    body: "The roof lifts onto Meja 1–8: 2×2 tile scans, 6–8× table ROI-Zoom for tableware, and a dwell filter track states without face recognition.",
    icon: Camera,
    defaultRoofOpen: true,
  },
  {
    id: 2,
    short: "Cashflow",
    badge: "AI Cashflow Supervisor",
    headline: "Spot overtime low-yield tables in real time.",
    body: "Cross-checks live CV dwell time against POS spend and your minimum-order policy during rush queues to compute exact opportunity cost.",
    icon: Coins,
    defaultRoofOpen: true,
  },
  {
    id: 3,
    short: "Dispatch",
    badge: "Tool-Driven Floor Execution",
    headline: "Kitchen priority and runner paths live.",
    body: "Urgent kitchen bumps run automatically while dirty resets, upsell pairings, and zone shifts dispatch runners across the floor.",
    icon: Footprints,
    defaultRoofOpen: true,
  },
  {
    id: 4,
    short: "HITL Gate",
    badge: "Human-in-the-Loop Approval Gate",
    headline: "AI plans the fix. You hold the tap.",
    body: "Financial and guest-facing actions pause with CV and POS evidence. Approve below to dispatch a 3D runner to Meja 2.",
    icon: ShieldCheck,
    defaultRoofOpen: true,
  },
  {
    id: 5,
    short: "Impact",
    badge: "Live Economic Telemetry",
    headline: "Faster turns, higher SLA, verified ledger.",
    body: "Every approval, reset, and upsell syncs to the hash-chained audit ledger, Staff runner app, and Economic Analytics.",
    icon: BarChart3,
    defaultRoofOpen: true,
  },
];

/** How long the auto-tour stays on each station. */
const AUTO_TOUR_MS = 7000;

/** WebGL capability check (runs only on client). */
function detectWebGL(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

/** Interactive 2D Isometric SVG Fallback if WebGL is unavailable or errors out. */
function IsometricFallback({ station, roofOpen }: { station: number; roofOpen: boolean }) {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  return (
    <div className="relative grid h-full w-full place-items-center bg-[#F6F6F4] p-6">
      <svg
        viewBox="0 0 900 540"
        className="max-h-[72vh] w-full max-w-4xl select-none"
        role="img"
        aria-label="Interactive 2D isometric restaurant floor fallback"
      >
        {/* Architectural base plinth */}
        <polygon points="450,70 810,245 450,435 90,245" fill="#E5E7EB" stroke="#D4D4D8" strokeWidth="2" />
        <polygon points="450,95 760,245 450,400 140,245" fill="#EFECE6" stroke="#D4A373" strokeWidth="2" />
        {/* Terracotta brand accent */}
        <line x1="250" y1="340" x2="380" y2="405" stroke="#EA580C" strokeWidth="6" strokeLinecap="round" />

        {!roofOpen && station === 0 ? (
          <g>
            <polygon points="450,55 770,210 450,365 130,210" fill="#F6F6F4" stroke="#D4D4D8" strokeWidth="2.5" />
            <text x="450" y="215" textAnchor="middle" fill="#18181B" fontSize="22" fontWeight="700">
              MEJAVISION ARCHITECTURAL FLOOR
            </text>
            <text x="450" y="242" textAnchor="middle" fill="#6E6761" fontSize="13">
              Queue outside: {queueDepth} parties, click Next Station to lift roof
            </text>
          </g>
        ) : (
          tables.slice(0, 8).map((t, i) => {
            const col = i % 4;
            const row = Math.floor(i / 4);
            const cx = 290 + col * 105 + (row === 1 ? 35 : -25);
            const cy = 205 + row * 95 + (col - 1.5) * 14;
            const disp = getDisplayStatus(t, clock, settings, queueDepth);
            const meta = getStatusMeta(disp);
            return (
              <g key={t.id}>
                <rect
                  x={cx - 38}
                  y={cy - 22}
                  width={76}
                  height={44}
                  rx={10}
                  fill="#D4A373"
                  stroke={meta.hex}
                  strokeWidth={disp === "URGENT" || disp === "LOW_YIELD" ? 4 : 2.5}
                />
                <text x={cx} y={cy - 2} textAnchor="middle" fill="#18181B" fontSize="11" fontWeight="700">
                  {t.name}
                </text>
                <text x={cx} y={cy + 13} textAnchor="middle" fill={meta.hex} fontSize="9" fontWeight="700">
                  {meta.label}
                </text>
              </g>
            );
          })
        )}
      </svg>
    </div>
  );
}

class WebGLErrorBoundary extends Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Isolated Memoized HUD Leaves (absorb 1 Hz store ticks so DioramaClientWrapper
// and <RestaurantDiorama> NEVER re-render on simulation clock updates!)
// ---------------------------------------------------------------------------
const HeroTopRightTelemetry = memo(function HeroTopRightTelemetry({
  dashboardHref,
  selected,
  onPickTable,
}: {
  dashboardHref: string;
  selected: string | null;
  onPickTable: (id: string) => void;
}) {
  const source = useFloorStore((s) => s.source);
  const revenueIdr = useFloorStore((s) => s.kpis.revenueIdr);
  const urgentCount = useFloorStore((s) => s.tables.filter((t) => t.status === "URGENT").length);

  return (
    <div className="pointer-events-none absolute right-5 top-4 z-20 hidden flex-col items-end gap-1.5 sm:flex">
      <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-[#DFDAD2] bg-white/94 px-3 py-1.5 text-[11px] font-medium text-[#262321]">
        <span className="h-2 w-2 rounded-full bg-[#10B981]" />
        <span>{source === "sim" ? "Interactive 3D Tour, simulated telemetry" : "Interactive 3D Tour, mirroring dashboard"}</span>
        <span className="h-3 w-px bg-[#DFDAD2]" aria-hidden />
        <span className="font-semibold tabular-nums text-[#18181B]">{formatIdrShort(revenueIdr)}</span>
      </div>
      {urgentCount > 0 && (
        <Link
          href={dashboardHref}
          className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-red-600/40 bg-red-50 px-3 py-1 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100"
        >
          <AlertTriangle className="h-3 w-3 text-red-600" />
          {urgentCount} Urgent SLA Alert{urgentCount > 1 ? "s" : ""}
        </Link>
      )}
      <div className="pointer-events-auto">
        <RushControl />
      </div>
      {!selected && <TourEventFeed onPick={onPickTable} />}
    </div>
  );
});

const HeroStationTelemetryPill = memo(function HeroStationTelemetryPill({ station }: { station: number }) {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const kpis = useFloorStore((s) => s.kpis);
  const ledgerLen = useFloorStore((s) => s.ledger.length);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const auditLen = useFloorStore((s) => s.audit.length);
  const station5Approved = useFloorStore((s) => s.station5Approved);

  const metrics = useMemo(
    () => selectLiveMetrics(useFloorStore.getState()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clock, tables, settings, kpis, ledgerLen, queueDepth, station5Approved],
  );
  const meja2 = tables.find((t) => t.id === "T2");
  const meja2Dwell = meja2 ? tableDwellMinutes(meja2, clock, settings) : 0;
  const meja2Opp = meja2 ? tableOpportunityCostIdr(meja2, clock, settings, queueDepth) : 0;
  const econ = useMemo(
    () => summarize({ tables: Math.max(4, tables.length), avgCheckIdr: settings.avgCheckIdr }),
    [tables.length, settings.avgCheckIdr],
  );

  const text = useMemo(() => {
    if (station === 0) {
      return `${metrics.occupied}/${metrics.totalTables} tables active, ${queueDepth} queued, ${metrics.urgentCount} urgent`;
    }
    if (station === 1) {
      return `${metrics.totalTables} zones, ${metrics.dirtyCount} dirty, ${metrics.urgentCount} SLA alerts, 0 frames uploaded`;
    }
    if (station === 2) {
      return meja2
        ? `Meja 2: ${meja2Dwell}m dwell, POS ${formatIdr(meja2.posBillIdr)}, opp. cost ${formatIdr(meja2Opp)}`
        : `${metrics.lowYieldCount} overtime tables, opp. cost ${formatIdr(metrics.totalOpportunityCostIdr)}`;
    }
    if (station === 3) {
      return `${metrics.dirtyCount} dirty reset, ${ledgerLen} actions executed, ${formatIdrShort(metrics.totalProtectedIdr)} protected`;
    }
    if (station === 4) {
      return station5Approved
        ? `Approved: Meja 2 POS ${formatIdr(meja2?.posBillIdr ?? 0)}, audit #${auditLen}`
        : `Pending HITL: action cost Rp16.000 vs opp. cost ${formatIdr(Math.max(65_000, meja2Opp))}`;
    }
    return `SLA ${metrics.slaCompliancePct}%, turns ${kpis.turns}, est. monthly uplift ${formatIdrShort(econ.monthlyUplift)}`;
  }, [station, metrics, queueDepth, meja2, meja2Dwell, meja2Opp, ledgerLen, station5Approved, auditLen, kpis.turns, econ.monthlyUplift]);

  return (
    <div className="mt-3 rounded-xl border border-[#DFDAD2] bg-[#EFECE7]/75 px-3 py-1.5 text-[11px] font-medium tabular-nums text-[#262321]">
      <span className="block truncate">{text}</span>
    </div>
  );
});

const Station5HitlCard = memo(function Station5HitlCard() {
  const meja2 = useFloorStore((s) => s.tables.find((t) => t.id === "T2"));
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const auditLen = useFloorStore((s) => s.audit.length);
  const station5Approved = useFloorStore((s) => s.station5Approved);
  const approveSoftUpsell = useFloorStore((s) => s.approveSoftUpsell);

  const meja2Dwell = meja2 ? tableDwellMinutes(meja2, clock, settings) : 0;
  const meja2Opp = meja2 ? tableOpportunityCostIdr(meja2, clock, settings, queueDepth) : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 360, damping: 28 }}
      className="pointer-events-auto absolute bottom-20 right-5 z-30 w-[calc(100vw-2.5rem)] max-w-[350px] rounded-2xl border border-[#DFDAD2] bg-white/95 p-4 sm:bottom-20"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#EA580C]">HITL Approval Gate</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            station5Approved
              ? "bg-emerald-100 text-emerald-800"
              : "border border-red-600/30 bg-red-50 text-red-700"
          }`}
        >
          {station5Approved ? "Executed" : "Awaiting approval"}
        </span>
      </div>

      <div className="mt-2 font-display text-sm font-bold text-[#18181B]">
        Soft Upsell Pairing for Meja 2
      </div>
      <p className="mt-1 text-xs leading-relaxed text-[#4E4844]">
        CV ROI-Zoom sees 1 coffee cup after{" "}
        <span className="font-semibold tabular-nums text-[#18181B]">{meja2Dwell}m</span>. POS bill{" "}
        <span className="font-semibold tabular-nums text-[#18181B]">
          {formatIdr(meja2?.posBillIdr ?? 28_000)}
        </span>{" "}
        vs <span className="tabular-nums">{formatIdr(settings.minSpendIdr)}</span> policy while{" "}
        <span className="font-semibold tabular-nums">{queueDepth}</span> parties wait.
      </p>

      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-2">
          <div className="text-[11px] text-[#6E6761]">Upsell Offer</div>
          <div className="font-bold tabular-nums text-emerald-700">+Rp65.000</div>
        </div>
        <div className="rounded-xl border border-[#EA580C]/30 bg-[#FFF4EC] p-2">
          <div className="text-[11px] text-[#C2410C]">Opp. Cost Protected</div>
          <div className="font-bold tabular-nums text-[#C2410C]">
            {formatIdr(Math.max(65_000, meja2Opp))}
          </div>
        </div>
      </div>

      {station5Approved ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          3D runner dispatched, POS updated, audit #{auditLen} logged
        </div>
      ) : (
        <button
          onClick={() =>
            approveSoftUpsell("T2", {
              offer: "Artisan Dessert & Signature Coffee Pairing",
              priceIdr: 65_000,
              costIdr: 16_000,
              actor: "manager",
            })
          }
          className="mt-3 flex w-full items-center justify-center rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C] active:scale-[0.98]"
        >
          Approve Soft Upsell
        </button>
      )}
    </motion.div>
  );
});

export default function DioramaClientWrapper() {
  const { authenticated } = useAuth();
  const [station, setStation] = useState(0);
  const [roofOverride, setRoofOverride] = useState<boolean | null>(null);
  const [autoTour, setAutoTour] = useState(false);
  const [resetTick, setResetTick] = useState(0);
  const [showLabels, setShowLabels] = useState(true);
  const [webglOk, setWebglOk] = useState(true);
  const [debugMode, setDebugMode] = useState(false);
  const [perf, setPerf] = useState<{ calls: number; triangles: number; fps: number } | null>(null);
  /** A table the visitor clicked: the camera flies to it and its details open. */
  const [selected, setSelected] = useState<string | null>(null);
  /** The tour is on screen and the tab is visible (otherwise nothing renders or advances). */
  const [visible, setVisible] = useState(true);
  /** Discrete state flag for guided scroll mode (only flips when entering/exiting scroll — ZERO mid-scroll re-renders!). */
  const [scrollActive, setScrollActive] = useState(false);

  const trackRef = useRef<HTMLDivElement>(null);
  const heroHudRef = useRef<HTMLDivElement>(null);
  const guideContainerRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const chapterCardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chapterDotRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const chapterNumRef = useRef<HTMLSpanElement | null>(null);
  const chapterNameRef = useRef<HTMLSpanElement | null>(null);

  const scrollProgressRef = useRef(0);
  const dampedProgressRef = useRef(0);
  const reducedMotionRef = useRef(false);
  const lastDomPRef = useRef(-1);
  const lastHeroVisRef = useRef(true);
  const lastGuideVisRef = useRef(false);
  const lastScrollChapterRef = useRef(0);
  const trackGeomRef = useRef({ startY: 0, scrollable: 1 });

  useEffect(() => {
    setWebglOk(detectWebGL());
    setDebugMode(new URLSearchParams(window.location.search).get("debug") === "1");
    floorEngine.attachPassive();

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const onMq = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
    };
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);

  // Zero-reflow cached-geometry passive scroll tracker (ZERO GSAP ticker rAF, ZERO getBoundingClientRect on scroll!)
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const headerOffset = 56;
    const measure = () => {
      const rect = track.getBoundingClientRect();
      trackGeomRef.current.startY = window.scrollY + rect.top - headerOffset;
      trackGeomRef.current.scrollable = Math.max(1, rect.height - (window.innerHeight - headerOffset));
      scrollProgressRef.current = clamp01(
        (window.scrollY - trackGeomRef.current.startY) / trackGeomRef.current.scrollable,
      );
    };

    const onScroll = () => {
      const { startY, scrollable } = trackGeomRef.current;
      scrollProgressRef.current = clamp01((window.scrollY - startY) / scrollable);
    };

    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(track);

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, []);

  // Direct DOM HUD choreography synced 1:1 with damped WebGL progress (dirty-checked: ZERO idle DOM writes, ZERO mid-scroll React re-renders!)
  const handleDampedFrame = useCallback((p: number) => {
    if (Math.abs(p - lastDomPRef.current) < 0.0004) return;
    lastDomPRef.current = p;

    computeScrollChoreography(p, _hudChoreo);

    if (heroHudRef.current) {
      const heroVis = _hudChoreo.heroHudOpacity > 0.02;
      heroHudRef.current.style.opacity = _hudChoreo.heroHudOpacity.toFixed(3);
      if (heroVis !== lastHeroVisRef.current) {
        lastHeroVisRef.current = heroVis;
        heroHudRef.current.style.visibility = heroVis ? "visible" : "hidden";
      }
    }

    if (guideContainerRef.current) {
      const guideVis = _hudChoreo.guideHudOpacity > 0.02;
      guideContainerRef.current.style.opacity = _hudChoreo.guideHudOpacity.toFixed(3);
      if (guideVis !== lastGuideVisRef.current) {
        lastGuideVisRef.current = guideVis;
        guideContainerRef.current.style.visibility = guideVis ? "visible" : "hidden";
      }
    }

    if (progressBarRef.current) {
      const interiorSpan = clamp01((p - 0.28) / 0.72);
      progressBarRef.current.style.transform = `scaleX(${interiorSpan.toFixed(4)})`;
    }

    for (let i = 0; i < SCROLL_CHAPTERS.length; i++) {
      const el = chapterCardRefs.current[i];
      if (!el) continue;
      const [st, fi, fo, en] = SCROLL_CHAPTERS[i].window;
      const op = chapterOpacity(p, st, fi, fo, en);
      if (op <= 0.002) {
        if (el.style.opacity !== "0") {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
        }
      } else {
        el.style.opacity = op.toFixed(3);
        el.style.transform = `translate3d(0, ${((1 - op) * 10).toFixed(1)}px, 0)`;
        el.style.pointerEvents = op > 0.5 ? "auto" : "none";
      }
    }

    // Update top chapter indicator + 6 dots directly via DOM refs (ZERO React setState mid-scroll!)
    if (p > 0.001) {
      const nextCh = activeScrollChapter(p);
      if (nextCh !== lastScrollChapterRef.current) {
        lastScrollChapterRef.current = nextCh;
        const ch = SCROLL_CHAPTERS[nextCh] ?? SCROLL_CHAPTERS[0];
        if (chapterNumRef.current) chapterNumRef.current.textContent = `${ch.id + 1}/${SCROLL_CHAPTERS.length}`;
        if (chapterNameRef.current) chapterNameRef.current.textContent = ch.shortName;
        for (let i = 0; i < SCROLL_CHAPTERS.length; i++) {
          const dot = chapterDotRefs.current[i];
          if (!dot) continue;
          if (i === nextCh) {
            dot.className = "block h-2.5 w-2.5 rounded-full bg-[#EA580C] ring-4 ring-[#EA580C]/20 transition-transform duration-150";
          } else if (i < nextCh) {
            dot.className = "block h-2 w-2 rounded-full bg-[#18181B] transition-transform duration-150 group-hover:scale-125";
          } else {
            dot.className = "block h-1.5 w-1.5 rounded-full bg-[#8C847D] transition-transform duration-150 group-hover:scale-125 group-hover:bg-[#18181B]";
          }
        }
      }
    }
  }, []);

  const handleScrollModeChange = useCallback((inScroll: boolean) => {
    setScrollActive(inScroll);
    if (inScroll) {
      setAutoTour(false);
      setSelected(null);
      setRoofOverride(null);
    } else {
      lastScrollChapterRef.current = 0;
    }
  }, []);

  const scrollToProgress = useCallback((targetProgress: number) => {
    const { startY, scrollable } = trackGeomRef.current;
    const destY = Math.max(0, startY + targetProgress * scrollable);
    window.scrollTo({
      top: destY,
      behavior: reducedMotionRef.current ? "auto" : "smooth",
    });
  }, []);

  const skipGuide = useCallback(() => {
    // Skip past both 3D scroll sections straight to product capabilities (actual escape hatch).
    const target = document.getElementById("capabilities");
    if (target) {
      target.scrollIntoView({ behavior: reducedMotionRef.current ? "auto" : "smooth" });
      return;
    }
    const track = trackRef.current;
    if (track) {
      const rect = track.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + rect.bottom, behavior: "smooth" });
    }
  }, []);

  // While the 3D floor is mounted, the live CV engine uses a smaller share of the machine.
  useEffect(() => {
    const w = window as Window & { __mejavision3d?: number };
    w.__mejavision3d = (w.__mejavision3d ?? 0) + 1;
    return () => {
      w.__mejavision3d = Math.max(0, (w.__mejavision3d ?? 1) - 1);
    };
  }, []);

  // Auto-tour: each station gets a full AUTO_TOUR_MS (paused automatically during guided scroll).
  useEffect(() => {
    if (!autoTour || !visible || scrollActive) return;
    const id = setTimeout(() => {
      setRoofOverride(null);
      setStation((s) => (s + 1) % STATIONS.length);
    }, AUTO_TOUR_MS);
    return () => clearTimeout(id);
  }, [autoTour, station, visible, scrollActive]);

  // Mutual-exclusion WebGL gating using exact visible viewport overlap pixels (no stale tall-section IO).
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    let isActiveSlot = true;
    const update = () => setVisible(isActiveSlot && !document.hidden);

    const measureVisibility = (force = false) => {
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const overlap = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      reportWebglVisibility("tour", overlap, force);
    };

    const unsub = subscribeWebglActive((slot) => {
      isActiveSlot = slot === "tour";
      update();
    });

    const onScrollVis = () => measureVisibility(false);
    const onVisibility = () => {
      if (document.hidden) {
        update();
      } else {
        measureVisibility(true);
        notifyWebglResume();
        update();
      }
    };

    measureVisibility(true);
    window.addEventListener("scroll", onScrollVis, { passive: true });
    window.addEventListener("resize", onScrollVis, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsub();
      reportWebglVisibility("tour", 0);
      window.removeEventListener("scroll", onScrollVis);
      window.removeEventListener("resize", onScrollVis);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const selectTable = useCallback((id: string) => {
    setAutoTour(false);
    setRoofOverride(true);
    setSelected((cur) => (cur === id ? null : id));
  }, []);
  const closeTable = useCallback(() => {
    setSelected(null);
    setRoofOverride(null);
  }, []);

  const currentStation = STATIONS[station];
  const roofOpen = roofOverride !== null ? roofOverride : currentStation.defaultRoofOpen;

  const goStation = useCallback((idx: number) => {
    setAutoTour(false);
    setRoofOverride(null);
    setSelected(null);
    setStation(idx);
  }, []);

  // Keyboard, only while the tour is active: ← → stations (or chapters in scroll mode), Space play/pause, Esc closes table.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (el && /^(BUTTON|A)$/.test(el.tagName) && (e.key === " " || e.key === "Enter")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const r = trackRef.current?.getBoundingClientRect();
      if (!r || r.top > window.innerHeight * 0.5 || r.bottom < window.innerHeight * 0.5) return;

      if (scrollActive) {
        const curCh = lastScrollChapterRef.current;
        if (e.key === "ArrowRight") {
          const next = Math.min(SCROLL_CHAPTERS.length - 1, curCh + 1);
          scrollToProgress(SCROLL_CHAPTERS[next].midpoint);
        } else if (e.key === "ArrowLeft") {
          if (curCh === 0) scrollToProgress(0);
          else scrollToProgress(SCROLL_CHAPTERS[curCh - 1].midpoint);
        } else return;
        e.preventDefault();
        return;
      }

      if (e.key === "ArrowRight") goStation((station + 1) % STATIONS.length);
      else if (e.key === "ArrowLeft") goStation((station + STATIONS.length - 1) % STATIONS.length);
      else if (e.key === " ") setAutoTour((v) => !v);
      else if (e.key === "Escape") closeTable();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, station, goStation, closeTable, scrollActive, scrollToProgress]);

  const dashboardHref = authenticated ? "/dashboard" : "/login?callbackUrl=/dashboard";

  return (
    <section
      id="tour"
      ref={trackRef}
      aria-label="Interactive 3D Restaurant Tour and Exterior-to-Interior Guided Scroll"
      className="relative h-[360vh] w-full border-b border-[#DFDAD2] bg-[#F5F3EE] text-[#18181B]"
    >
      {/* Sticky 100dvh Architectural 3D Viewport (compositor-pinned below 56px navbar) */}
      <div className="sticky top-14 h-[calc(100dvh-3.5rem)] min-h-[560px] w-full overflow-hidden bg-[#F5F3EE]">
        {/* Full-stage 3D Architectural Canvas (with WebGL fallback) */}
        <div className="absolute inset-0">
          {webglOk ? (
            <WebGLErrorBoundary fallback={<IsometricFallback station={station} roofOpen={roofOpen} />}>
              <RestaurantDiorama
                station={station}
                roofOpen={roofOpen}
                resetTick={resetTick}
                showLabels={showLabels}
                onMetrics={debugMode ? setPerf : undefined}
                focusTableId={selected}
                onSelectTable={selectTable}
                active={visible}
                scrollProgressRef={scrollProgressRef}
                dampedProgressRef={dampedProgressRef}
                reducedMotionRef={reducedMotionRef}
                scrollActive={scrollActive}
                onScrollModeChange={handleScrollModeChange}
                onDampedFrame={handleDampedFrame}
              />
            </WebGLErrorBoundary>
          ) : (
            <IsometricFallback station={station} roofOpen={roofOpen} />
          )}
        </div>

        {/* Optional ?debug=1 performance readout (hidden on default UI) */}
        {debugMode && perf && (
          <div
            data-testid="perf-debug"
            className="absolute left-5 top-14 z-30 rounded-full border border-[#3A3633] bg-[#18181B] px-3 py-1 font-mono text-[11px] font-semibold text-white"
          >
            {perf.calls} draw calls, {perf.fps} FPS, {perf.triangles.toLocaleString()} tris
          </div>
        )}

        {/* Guided Scroll Chapter HUD (fades in smoothly as camera arrives inside at p >= 0.28) */}
        <ScrollGuideHud
          dashboardHref={dashboardHref}
          authenticated={authenticated}
          guideContainerRef={guideContainerRef}
          progressBarRef={progressBarRef}
          chapterCardRefs={chapterCardRefs}
          chapterDotRefs={chapterDotRefs}
          chapterNumRef={chapterNumRef}
          chapterNameRef={chapterNameRef}
          onJumpToProgress={scrollToProgress}
          onSkipGuide={skipGuide}
        />

        {/* Interactive Hero 3D Tour HUD (fades out cleanly before threshold penetration at p = 0.06..0.16) */}
        <div ref={heroHudRef} className="pointer-events-none absolute inset-0 z-20 will-change-[opacity]">
          {/* Top-left: what the colours mean, and a hint that tables are clickable */}
          <div className="pointer-events-none absolute left-5 top-4 z-20 hidden flex-col items-start gap-1.5 lg:flex">
            <StatusLegend />
            <span className="rounded-full border border-[#DFDAD2] bg-white/94 px-2.5 py-0.5 text-[11px] text-[#6E6761]">
              Drag to orbit, click any table for details, or scroll to zoom inside
            </span>
          </div>

          {/* Phones: live rush control top-right (the desktop strip is hidden there) */}
          <div className="pointer-events-auto absolute right-3 top-3 z-30 sm:hidden">
            <RushControl compact />
          </div>

          {/* Top-right Live Telemetry status strip (isolated memo leaf) */}
          <HeroTopRightTelemetry dashboardHref={dashboardHref} selected={selected} onPickTable={selectTable} />

          {/* Table details: a side card on larger screens, a bottom sheet on phones */}
          <AnimatePresence>
            {selected && (
              <div
                key="inspector"
                className="pointer-events-auto absolute inset-x-3 bottom-3 z-40 sm:inset-x-auto sm:bottom-auto sm:right-5 sm:top-[150px] sm:w-[330px]"
              >
                <TableInspector tableId={selected} onClose={closeTable} dashboardHref={dashboardHref} />
              </div>
            )}
          </AnimatePresence>

          {/* Station 5 Interactive Live HITL Approval Card (isolated memo leaf) */}
          <AnimatePresence>
            {station === 4 && !selected && !scrollActive && <Station5HitlCard />}
          </AnimatePresence>

          {/* Bottom-Left Anchored Storytelling HUD Card + Horizontal 6-Station Dock */}
          <div className={`pointer-events-auto absolute bottom-5 left-4 z-30 w-[calc(100vw-2rem)] max-w-[408px] flex-col gap-2.5 sm:left-8 ${selected ? "hidden sm:flex" : "flex"}`}>
            <AnimatePresence mode="wait">
              <motion.div
                key={station}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="rounded-2xl border border-[#DFDAD2] bg-white/95 p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EA580C]">
                    {currentStation.badge}
                  </span>
                  <span className="flex items-center gap-2">
                    <button
                      onClick={() => setAutoTour((v) => !v)}
                      aria-label={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
                      className="grid h-6 w-6 place-items-center rounded-full border border-[#DFDAD2] bg-white text-[#262321] sm:hidden"
                    >
                      {autoTour ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    </button>
                    <span className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-[#6E6761]">
                      {station + 1} / {STATIONS.length}
                    </span>
                  </span>
                </div>
                {autoTour && (
                  <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#EFECE7]" aria-hidden>
                    <motion.div
                      key={`progress-${station}`}
                      className="h-full rounded-full bg-[#EA580C]"
                      initial={{ width: "0%" }}
                      animate={{ width: "100%" }}
                      transition={{ duration: AUTO_TOUR_MS / 1000, ease: "linear" }}
                    />
                  </div>
                )}

                <h1 className="mt-2 font-display text-xl font-bold leading-snug tracking-tight text-[#18181B] sm:text-[22px]">
                  {currentStation.headline}
                </h1>

                <p className="mt-1.5 text-xs leading-relaxed text-[#4E4844] sm:text-[13px]">
                  {currentStation.body}
                </p>

                {/* Live store-computed telemetry readout (isolated memo leaf) */}
                <HeroStationTelemetryPill station={station} />

                {/* Dual CTA row: public no-login interactive demo + sign-in / dashboard */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {authenticated ? (
                    <Link
                      href={dashboardHref}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C] active:scale-[0.98]"
                    >
                      Open Dashboard
                    </Link>
                  ) : (
                    <Link
                      href="/chaos"
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C] active:scale-[0.98]"
                    >
                      Try Interactive Demo
                    </Link>
                  )}
                  {!authenticated && (
                    <Link
                      href={dashboardHref}
                      className="inline-flex items-center justify-center gap-1 rounded-full border border-[#DFDAD2] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60 active:scale-[0.98]"
                    >
                      <Lock className="h-3 w-3" />
                      Sign In
                    </Link>
                  )}
                  <button
                    onClick={() => goStation((station + 1) % STATIONS.length)}
                    className="inline-flex items-center justify-center rounded-full border border-[#DFDAD2] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60 active:scale-[0.98]"
                  >
                    {station === STATIONS.length - 1 ? "Restart" : "Next"}
                  </button>
                </div>
              </motion.div>
            </AnimatePresence>

            {/* Horizontal 6-Station Scene-Switcher Dock */}
            <div
              role="tablist"
              aria-label="3D Story Stations"
              className="grid grid-cols-6 gap-1 rounded-2xl border border-[#DFDAD2] bg-white/95 p-1.5"
            >
              {STATIONS.map((s) => {
                const Icon = s.icon;
                const active = station === s.id;
                return (
                  <button
                    key={s.id}
                    role="tab"
                    aria-selected={active}
                    title={`${s.short}: ${s.badge}`}
                    onClick={() => goStation(s.id)}
                    className={`group flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[10px] font-semibold transition-colors active:scale-95 ${
                      active
                        ? "bg-[#18181B] text-white"
                        : "bg-transparent text-[#4E4844] hover:bg-[#EFECE7] hover:text-[#18181B]"
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? "text-white" : "text-[#4E4844]"}`} />
                    <span className="truncate">{s.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom-Center "Zoom Inside the Restaurant" Button — smoothly drives ScrollTrigger into the interior */}
          <button
            type="button"
            onClick={() => scrollToProgress(INTERIOR_ARRIVAL_PROGRESS)}
            className="pointer-events-auto absolute bottom-5 left-1/2 z-20 hidden -translate-x-1/2 items-center rounded-full border border-[#DFDAD2] bg-white/95 px-4 py-2 text-xs font-semibold text-[#262321] transition-colors hover:border-[#EA580C] hover:text-[#EA580C] active:scale-[0.98] xl:inline-flex"
          >
            Zoom Inside the Restaurant
          </button>

          {/* Bottom-Right Micro Controls (solid bg, 1px borders, zero shadow stacks) */}
          <div className="pointer-events-auto absolute bottom-5 right-5 z-30 hidden items-center gap-2 sm:flex">
            <button
              onClick={() => setAutoTour((v) => !v)}
              title={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
              aria-label={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
              className={`grid h-10 w-10 place-items-center rounded-full border transition-colors active:scale-95 ${
                autoTour
                  ? "border-[#18181B] bg-[#18181B] text-white"
                  : "border-[#DFDAD2] bg-white/95 text-[#262321] hover:border-[#6E6761]"
              }`}
            >
              {autoTour ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
            <button
              onClick={() => setRoofOverride(!roofOpen)}
              title={roofOpen ? "Close Roof" : "Open Roof Cutaway"}
              aria-label="Toggle Roof Cutaway"
              className={`grid h-10 w-10 place-items-center rounded-full border transition-colors active:scale-95 ${
                roofOpen
                  ? "border-[#EA580C] bg-[#FFF4EC] text-[#EA580C]"
                  : "border-[#DFDAD2] bg-white/95 text-[#262321] hover:border-[#6E6761]"
              }`}
            >
              <Layers className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowLabels((v) => !v)}
              title={showLabels ? "Hide Table Labels" : "Show Table Labels"}
              aria-label="Toggle Labels"
              className={`grid h-10 w-10 place-items-center rounded-full border transition-colors active:scale-95 ${
                showLabels
                  ? "border-[#DFDAD2] bg-white/95 text-[#18181B] hover:border-[#6E6761]"
                  : "border-[#DFDAD2] bg-[#EFECE7] text-[#8C847D]"
              }`}
            >
              <Tag className="h-4 w-4" />
            </button>
            <button
              onClick={() => {
                setAutoTour(false);
                setRoofOverride(null);
                setResetTick((n) => n + 1);
              }}
              title="Reset Camera"
              aria-label="Reset Camera"
              className="grid h-10 w-10 place-items-center rounded-full border border-[#DFDAD2] bg-white/95 text-[#262321] transition-colors hover:border-[#6E6761] active:scale-95"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
