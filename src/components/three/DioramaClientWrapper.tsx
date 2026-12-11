"use client";

import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  BarChart3,
  Bot,
  Camera,
  CheckCircle2,
  Coins,
  Compass,
  Footprints,
  Home,
  Layers,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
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

// Strictly load Three.js / R3F client-only inside this Client Component wrapper (NEVER in page.tsx).
const RestaurantDiorama = dynamic(() => import("./RestaurantDiorama"), {
  ssr: false,
  loading: () => (
    <div className="grid h-full w-full place-items-center bg-[#F6F6F4]">
      <div className="flex items-center gap-2.5 rounded-full border border-black/8 bg-white/85 px-4 py-2 text-xs font-medium text-zinc-700 shadow-sm backdrop-blur-md">
        <span className="h-2 w-2 animate-ping rounded-full bg-[#EA580C]" />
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
    badge: "01 · Agentic Floor & Cashflow Copilot",
    headline: "Edge CV meets Human-in-the-Loop AI.",
    body: "Existing CCTV feeds run 100% locally in-browser while an autonomous AI copilot spots bottlenecks, calculates live opportunity cost, and pauses for your one-tap approval.",
    icon: Home,
    defaultRoofOpen: false,
  },
  {
    id: 1,
    short: "Edge CV",
    badge: "02 · Privacy-by-Design Edge Vision",
    headline: "Every table tracked. Zero pixels uploaded.",
    body: "The roof lifts onto Meja 1–8: 2×2 HD auto-scan, 6–8× optical ROI-Zoom for tableware, and a dwell-time filter track states without face recognition.",
    icon: Camera,
    defaultRoofOpen: true,
  },
  {
    id: 2,
    short: "Cashflow",
    badge: "03 · AI Cashflow Supervisor",
    headline: "Spot overtime low-yield tables in real time.",
    body: "MejaVision cross-checks live CV dwell time against POS spend and your minimum-order rule during rush queues to quantify exact opportunity cost in Rupiah.",
    icon: Coins,
    defaultRoofOpen: true,
  },
  {
    id: 3,
    short: "Dispatch",
    badge: "04 · Tool-Driven Floor Execution",
    headline: "Kitchen priority & runner paths orchestrated live.",
    body: "Low-stakes kitchen bumps execute automatically while dirty resets, upsell pairings, and zone reassignments dispatch runners along terracotta floor paths.",
    icon: Footprints,
    defaultRoofOpen: true,
  },
  {
    id: 4,
    short: "HITL Gate",
    badge: "05 · Human-in-the-Loop Approval Gate",
    headline: "AI plans the fix. You hold the final tap.",
    body: "High-stakes financial or guest-facing actions pause at the manager mezzanine with full CV + POS evidence. Approve below to dispatch a 3D runner to Meja 2 live.",
    icon: ShieldCheck,
    defaultRoofOpen: true,
  },
  {
    id: 5,
    short: "Impact",
    badge: "06 · Live Economic Telemetry",
    headline: "Faster turns, higher SLA, verified audit trail.",
    body: "Every approval, reset, and upsell flows straight into your shared Zustand telemetry, hash-chained audit ledger, Staff runner app, and Economic Analytics.",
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
            <text x="450" y="242" textAnchor="middle" fill="#71717A" fontSize="13">
              Queue outside: {queueDepth} parties · Click Next Station to lift roof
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
  const rootRef = useRef<HTMLDivElement>(null);

  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const kpis = useFloorStore((s) => s.kpis);
  const ledger = useFloorStore((s) => s.ledger);
  const sim = useFloorStore((s) => s.sim);
  const audit = useFloorStore((s) => s.audit);
  const station5Approved = useFloorStore((s) => s.station5Approved);
  const source = useFloorStore((s) => s.source);
  const approveSoftUpsell = useFloorStore((s) => s.approveSoftUpsell);

  useEffect(() => {
    setWebglOk(detectWebGL());
    setDebugMode(new URLSearchParams(window.location.search).get("debug") === "1");
    floorEngine.attachPassive();
  }, []);

  // While the 3D floor is mounted, the live CV engine uses a smaller share of the machine.
  useEffect(() => {
    const w = window as Window & { __mejavision3d?: number };
    w.__mejavision3d = (w.__mejavision3d ?? 0) + 1;
    return () => {
      w.__mejavision3d = Math.max(0, (w.__mejavision3d ?? 1) - 1);
    };
  }, []);

  // Auto-tour: each station gets a full AUTO_TOUR_MS (shown by the progress
  // bar), counted from when it appeared, including right after pressing play.
  useEffect(() => {
    if (!autoTour || !visible) return;
    const id = setTimeout(() => {
      setRoofOverride(null);
      setStation((s) => (s + 1) % STATIONS.length);
    }, AUTO_TOUR_MS);
    return () => clearTimeout(id);
  }, [autoTour, station, visible]);

  // Scrolled away or tab hidden: stop rendering the 3D scene and the auto-tour.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let onScreen = true;
    const update = () => setVisible(onScreen && !document.hidden);
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.intersectionRatio > 0.15;
      update();
    }, { threshold: [0, 0.15, 0.5] });
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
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

  const metrics = useMemo(
    () =>
      selectLiveMetrics({
        rev: 0,
        wall: 0,
        source: "sim",
        clock,
        tables,
        settings,
        staff: [],
        events: [],
        ledger,
        audit,
        kpis,
        sim,
        vision: {
          modelStatus: "idle",
          backend: "-",
          inferenceMs: 0,
          loopFps: 0,
          lastZoomTable: null,
          lastZoomFactor: 0,
          error: null,
        },
        kitchenBacklog: 0,
        engineTab: null,
        staffTasks: [],
        activeDispatches: [],
        station5Approved,
        turns: [],
        alerts: [],
      }),
    [clock, tables, settings, ledger, audit, kpis, sim, station5Approved],
  );

  const meja2 = tables.find((t) => t.id === "T2");
  const meja2Dwell = meja2 ? tableDwellMinutes(meja2, clock, settings) : 0;
  const meja2Opp = meja2 ? tableOpportunityCostIdr(meja2, clock, settings, sim.queueDepth) : 0;
  const econ = useMemo(
    () => summarize({ tables: Math.max(4, tables.length), avgCheckIdr: settings.avgCheckIdr }),
    [tables.length, settings.avgCheckIdr],
  );

  const goStation = useCallback((idx: number) => {
    setAutoTour(false);
    setRoofOverride(null);
    setSelected(null);
    setStation(idx);
  }, []);

  // Keyboard, only while the tour is on screen: ← → stations, Space play/pause, Esc closes a table.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      // A focused button or link handles Space/Enter itself.
      if (el && /^(BUTTON|A)$/.test(el.tagName) && (e.key === " " || e.key === "Enter")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const r = rootRef.current?.getBoundingClientRect();
      if (!r || r.top > window.innerHeight * 0.5 || r.bottom < window.innerHeight * 0.5) return;
      if (e.key === "ArrowRight") goStation((station + 1) % STATIONS.length);
      else if (e.key === "ArrowLeft") goStation((station + STATIONS.length - 1) % STATIONS.length);
      else if (e.key === " ") setAutoTour((v) => !v);
      else if (e.key === "Escape") closeTable();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, station, goStation, closeTable]);

  // Dynamic store-computed telemetry pill per station (zero fabricated static numbers)
  const telemetryPill = useMemo(() => {
    if (station === 0) {
      return `${metrics.occupied}/${metrics.totalTables} tables active · ${sim.queueDepth} queued · ${metrics.urgentCount} urgent`;
    }
    if (station === 1) {
      return `${metrics.totalTables} zones · ${metrics.dirtyCount} dirty · ${metrics.urgentCount} SLA alerts · 0 frames uploaded`;
    }
    if (station === 2) {
      return meja2
        ? `Meja 2 · ${meja2Dwell}m dwell · POS ${formatIdr(meja2.posBillIdr)} · Opp. cost ${formatIdr(meja2Opp)}`
        : `${metrics.lowYieldCount} overtime tables · Opp. cost ${formatIdr(metrics.totalOpportunityCostIdr)}`;
    }
    if (station === 3) {
      return `${metrics.dirtyCount} dirty reset · ${ledger.length} actions executed · ${formatIdrShort(metrics.totalProtectedIdr)} protected`;
    }
    if (station === 4) {
      return station5Approved
        ? `Approved · Meja 2 POS ${formatIdr(meja2?.posBillIdr ?? 0)} · Audit #${audit.length}`
        : `Pending HITL · Action cost Rp16.000 vs Opp. cost ${formatIdr(Math.max(65_000, meja2Opp))}`;
    }
    return `SLA ${metrics.slaCompliancePct}% · Turns ${kpis.turns} · Est. monthly uplift ${formatIdrShort(econ.monthlyUplift)}`;
  }, [station, metrics, sim.queueDepth, meja2, meja2Dwell, meja2Opp, ledger.length, station5Approved, audit.length, kpis.turns, econ.monthlyUplift]);

  const dashboardHref = authenticated ? "/dashboard" : "/login?callbackUrl=/dashboard";

  return (
    <div
      id="tour"
      ref={rootRef}
      className="relative h-[calc(100dvh-3.5rem)] min-h-[620px] max-h-[960px] w-full overflow-hidden border-b border-black/[0.07] bg-[#F5F3EE] text-zinc-900"
    >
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
          className="absolute left-5 top-14 z-30 rounded-full border border-black/10 bg-[#18181B]/95 px-3 py-1 font-mono text-[11px] font-semibold text-white shadow-md"
        >
          {perf.calls} draw calls · {perf.fps} FPS · {perf.triangles.toLocaleString()} tris
        </div>
      )}

      {/* Top-left: what the colours mean, and a hint that tables are clickable */}
      <div className="pointer-events-none absolute left-5 top-4 z-20 hidden flex-col items-start gap-1.5 lg:flex">
        <StatusLegend />
        <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[10.5px] text-zinc-500">
          Click a table for details · ← → stations · Space auto-tour
        </span>
      </div>

      {/* Phones: live rush control top-right (the desktop strip is hidden there) */}
      <div className="absolute right-3 top-3 z-30 sm:hidden">
        <RushControl compact />
      </div>

      {/* Subtle top-right Simulated Live Telemetry status strip */}
      <div className="pointer-events-none absolute right-5 top-4 z-20 hidden flex-col items-end gap-1.5 sm:flex">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-black/8 bg-white/95 px-3 py-1.5 text-[11px] font-medium text-zinc-700 shadow-sm">
          <span className="h-2 w-2 rounded-full bg-[#10B981]" />
          <span>Interactive 3D Tour · {source === "sim" ? "Simulated Telemetry" : "Mirroring your live dashboard"}</span>
          <span className="text-zinc-300">·</span>
          <span className="font-mono font-semibold text-zinc-900">{formatIdrShort(kpis.revenueIdr)}</span>
        </div>
        {metrics.urgentCount > 0 && (
          <Link
            href={dashboardHref}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-red-600/45 bg-red-50/96 px-3 py-1 text-[11px] font-semibold text-red-700 shadow-sm transition-transform hover:scale-[1.02]"
          >
            <AlertTriangle className="h-3 w-3 text-red-600" />
            {metrics.urgentCount} Urgent SLA Alert{metrics.urgentCount > 1 ? "s" : ""}
          </Link>
        )}
        <div className="pointer-events-auto">
          <RushControl />
        </div>
        {!selected && <TourEventFeed onPick={selectTable} />}
      </div>

      {/* Table details: a side card on larger screens, a bottom sheet on phones */}
      <AnimatePresence>
        {selected && (
          <div
            key="inspector"
            className="absolute inset-x-3 bottom-3 z-40 sm:inset-x-auto sm:bottom-auto sm:right-5 sm:top-[150px] sm:w-[330px]"
          >
            <TableInspector tableId={selected} onClose={closeTable} dashboardHref={dashboardHref} />
          </div>
        )}
      </AnimatePresence>

      {/* Station 5 Interactive Live HITL Approval Card (floating right above bottom-right controls) */}
      <AnimatePresence>
        {station === 4 && !selected && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            className="absolute bottom-20 right-5 z-30 w-[calc(100vw-2.5rem)] max-w-[350px] rounded-2xl border border-black/10 bg-white/96 p-4 shadow-xl sm:bottom-20"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#EA580C]">
                <Bot className="h-3.5 w-3.5" />
                Live HITL Approval Gate
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  station5Approved
                    ? "bg-emerald-100 text-emerald-800"
                    : "border border-red-600/30 bg-red-50 text-red-700"
                }`}
              >
                {station5Approved ? "Executed" : "Paused · Review"}
              </span>
            </div>

            <div className="mt-2 font-display text-sm font-bold text-zinc-900">
              Soft Upsell Pairing → Meja 2
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600">
              CV ROI-Zoom sees 1 coffee cup after <span className="font-mono font-semibold text-zinc-900">{meja2Dwell}m</span>. POS bill{" "}
              <span className="font-mono font-semibold text-zinc-900">{formatIdr(meja2?.posBillIdr ?? 28_000)}</span> vs{" "}
              <span className="font-mono">{formatIdr(settings.minSpendIdr)}</span> rule while{" "}
              <span className="font-mono font-semibold">{sim.queueDepth}</span> parties wait.
            </p>

            <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-black/6 bg-zinc-50 p-2">
                <div className="text-[10px] text-zinc-500">Upsell Offer</div>
                <div className="font-mono font-bold text-emerald-700">+Rp65.000</div>
              </div>
              <div className="rounded-xl border border-violet-200 bg-violet-50 p-2">
                <div className="text-[10px] text-violet-700">Opp. Cost Protected</div>
                <div className="font-mono font-bold text-violet-800">
                  {formatIdr(Math.max(65_000, meja2Opp))}
                </div>
              </div>
            </div>

            {station5Approved ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                3D runner dispatched · POS updated · Audit #{audit.length} logged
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
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white shadow-md transition-all hover:bg-zinc-800 active:scale-[0.98]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />
                Approve Soft Upsell
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-Left Anchored Frosted Storytelling HUD Card + Horizontal 6-Station Icon Dock */}
      <div className={`absolute bottom-5 left-4 z-30 w-[calc(100vw-2rem)] max-w-[408px] flex-col gap-2.5 sm:left-8 ${selected ? "hidden sm:flex" : "flex"}`}>
        <AnimatePresence mode="wait">
          <motion.div
            key={station}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="rounded-2xl border border-black/8 bg-white/95 p-5 shadow-[0_12px_40px_rgba(24,24,27,0.1)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#EA580C]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" />
                {currentStation.badge}
              </span>
              <span className="flex items-center gap-2">
                {/* Phones have no room for the corner controls: auto-tour lives here. */}
                <button
                  onClick={() => setAutoTour((v) => !v)}
                  aria-label={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
                  className="grid h-6 w-6 place-items-center rounded-full border border-black/10 bg-white text-zinc-700 sm:hidden"
                >
                  {autoTour ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
                <span className="whitespace-nowrap font-mono text-[10px] font-semibold text-zinc-400">
                  {station + 1} / {STATIONS.length}
                </span>
              </span>
            </div>
            {autoTour && (
              <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-black/[0.06]" aria-hidden>
                <motion.div
                  key={`progress-${station}`}
                  className="h-full rounded-full bg-[#EA580C]"
                  initial={{ width: "0%" }}
                  animate={{ width: "100%" }}
                  transition={{ duration: AUTO_TOUR_MS / 1000, ease: "linear" }}
                />
              </div>
            )}

            <h1 className="mt-2 font-display text-xl font-bold leading-snug tracking-tight text-zinc-900 sm:text-[22px]">
              {currentStation.headline}
            </h1>

            <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 sm:text-[13px]">
              {currentStation.body}
            </p>

            {/* Live store-computed telemetry pill */}
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-black/6 bg-[#F6F6F4]/95 px-3 py-1.5 text-[11px] font-medium text-zinc-700">
              <Compass className="h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
              <span className="truncate font-mono text-[10.5px]">{telemetryPill}</span>
            </div>

            {/* Dual CTA row: Primary Matte Charcoal + Secondary Outline */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Link
                href={dashboardHref}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-800 active:scale-[0.98]"
              >
                {!authenticated && <Lock className="h-3 w-3 text-[#EA580C]" />}
                {authenticated ? "Open Live Dashboard" : "Sign In for Dashboard"}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                onClick={() => goStation((station + 1) % STATIONS.length)}
                className="inline-flex items-center justify-center gap-1 rounded-full border border-black/12 bg-white/90 px-4 py-2.5 text-xs font-semibold text-zinc-800 transition-all hover:border-black/25 hover:bg-white active:scale-[0.98]"
              >
                {station === STATIONS.length - 1 ? "Restart Tour" : "Next Station →"}
              </button>
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Horizontal 6-Station Scene-Switcher Icon Dock */}
        <div
          role="tablist"
          aria-label="3D Story Stations"
          className="grid grid-cols-6 gap-1.5 rounded-2xl border border-black/8 bg-white/95 p-1.5 shadow-lg"
        >
          {STATIONS.map((s) => {
            const Icon = s.icon;
            const active = station === s.id;
            return (
              <button
                key={s.id}
                role="tab"
                aria-selected={active}
                title={`${s.short} — ${s.badge}`}
                onClick={() => goStation(s.id)}
                className={`group flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[10px] font-semibold transition-all active:scale-95 ${
                  active
                    ? "bg-[#18181B] text-white shadow-sm"
                    : "bg-transparent text-zinc-600 hover:bg-black/[0.05] hover:text-zinc-900"
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? "text-white" : "text-zinc-700"}`} />
                <span className="truncate">{s.short}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom-Center Scroll Prompt to System Details */}
      <a
        href="#capabilities"
        className="absolute bottom-5 left-1/2 z-20 hidden -translate-x-1/2 items-center gap-1.5 rounded-full border border-black/10 bg-white/90 px-3.5 py-2 text-[11px] font-semibold text-zinc-700 shadow-sm backdrop-blur-md transition-all hover:border-black/25 hover:bg-white hover:text-zinc-950 xl:inline-flex"
      >
        <span>Explore System Architecture</span>
        <ArrowDown className="h-3.5 w-3.5 text-[#EA580C]" />
      </a>

      {/* Bottom-Right Micro Controls (Auto-Tour, Toggle Roof Cutaway, Toggle Labels, Reset Camera) */}
      <div className="absolute bottom-5 right-5 z-30 hidden items-center gap-2 sm:flex">
        <button
          onClick={() => setAutoTour((v) => !v)}
          title={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
          aria-label={autoTour ? "Pause Auto-Tour" : "Play Auto-Tour"}
          className={`grid h-10 w-10 place-items-center rounded-full border shadow-md transition-all active:scale-95 ${
            autoTour
              ? "border-[#18181B] bg-[#18181B] text-white"
              : "border-black/10 bg-white/95 text-zinc-800 hover:bg-white"
          }`}
        >
          {autoTour ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          onClick={() => setRoofOverride(!roofOpen)}
          title={roofOpen ? "Close Roof" : "Open Roof Cutaway"}
          aria-label="Toggle Roof Cutaway"
          className={`grid h-10 w-10 place-items-center rounded-full border shadow-md transition-all active:scale-95 ${
            roofOpen
              ? "border-[#EA580C]/40 bg-[#FFF4EE] text-[#EA580C]"
              : "border-black/10 bg-white/95 text-zinc-800 hover:bg-white"
          }`}
        >
          <Layers className="h-4 w-4" />
        </button>
        <button
          onClick={() => setShowLabels((v) => !v)}
          title={showLabels ? "Hide Table Labels" : "Show Table Labels"}
          aria-label="Toggle Labels"
          className={`grid h-10 w-10 place-items-center rounded-full border shadow-md transition-all active:scale-95 ${
            showLabels
              ? "border-[#18181B]/25 bg-white text-zinc-900 hover:bg-white"
              : "border-black/10 bg-white/85 text-zinc-400 hover:bg-white"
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
          className="grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white/95 text-zinc-800 shadow-md transition-all hover:bg-white active:scale-95"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
