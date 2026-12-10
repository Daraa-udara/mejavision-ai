"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Camera,
  CheckCircle2,
  Coins,
  Cpu,
  EyeOff,
  FileCheck2,
  KeyRound,
  LayoutDashboard,
  Lock,
  Radio,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import DioramaClientWrapper from "@/components/three/DioramaClientWrapper";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import { useAuth } from "@/components/AuthProvider";
import {
  AI,
  MANUAL,
  formatIdr,
  formatIdrShort,
  summarize,
  turnMinutes,
} from "@/lib/economics";

const CORE_PILLARS = [
  {
    eyebrow: "01 · Edge Computer Vision",
    title: "Existing CCTV becomes a live floor sensor",
    desc: "TensorFlow.js COCO-SSD runs directly inside the manager browser with 2×2 overlapping HD tile scans, 6–8× optical ROI-Zoom per table, and a Sobel/Hough surface plate analyzer.",
    icon: Camera,
    accent: "text-[#EA580C]",
    points: [
      "Decoupled 60 FPS overlay & ~20 FPS WebGL inference",
      "3 s seat filter & 10 s exit grace (real time), 12-min service SLA",
      "Supports 2D Rush Simulator, Demo CCTV & Live Webcam",
    ],
  },
  {
    eyebrow: "02 · AI Cashflow Supervisor",
    title: "Quantify live Rupiah opportunity cost",
    desc: "Cross-checks computer-vision dwell duration against live POS bills, minimum-spend policies, and outdoor waiting queues to flag overtime low-yield tables before revenue leaks.",
    icon: Coins,
    accent: "text-[#7C3AED]",
    points: [
      "Real-time Rupiah opportunity-cost meter per table",
      "Hospitality-first dessert & coffee upsell pairing suggestions",
      "VIP-exempt flags so high-value regulars are never disturbed",
    ],
  },
  {
    eyebrow: "03 · Agentic HITL Copilot",
    title: "AI proposes the fix. Managers hold the tap.",
    desc: "Low-stakes kitchen prep bumps run autonomously, while every financial or guest-facing action pauses at a Human-in-the-Loop approval gate with full CV + POS evidence.",
    icon: Bot,
    accent: "text-[#0F766E]",
    points: [
      "Deterministic server-side payroll & voucher clamping",
      "Approve, Modify, or Reject with live reasoning trace",
      "Tamper-evident FNV-1a hash-chained audit ledger",
    ],
  },
];

const PIPELINE_STEPS = [
  {
    step: "01",
    title: "Local Edge Vision Capture",
    detail:
      "Connect a webcam, drop a local .mp4/.webm CCTV clip, or run the built-in rush simulator. Zero video frames ever leave the browser.",
    tag: "TensorFlow.js · WebGL",
  },
  {
    step: "02",
    title: "10 Hz Deterministic State Machine",
    detail:
      "Per-table evidence transitions smoothly across AVAILABLE → WAITING → URGENT → DINING → DIRTY while tracking LOW_YIELD overtime.",
    tag: "Pure TS · Hysteresis",
  },
  {
    step: "03",
    title: "Multi-Tool Agentic Reasoning",
    detail:
      "The AI copilot inspects floor telemetry, POS bills, and roster budgets, then pauses gated proposals for one-tap manager sign-off.",
    tag: "Claude / Local Planner",
  },
  {
    step: "04",
    title: "Synchronized Multi-Device Dispatch",
    detail:
      "Approved actions commit immediately to the Command Center, Economic Analytics, and Staff Runner mobile view over BroadcastChannel.",
    tag: "Zustand · BroadcastChannel",
  },
];

const STATE_BADGES = [
  { name: "AVAILABLE", hex: "#10B981", desc: "Ready to seat" },
  { name: "WAITING", hex: "#F59E0B", desc: "Seated, awaiting food" },
  { name: "URGENT", hex: "#DC2626", desc: "SLA threshold breached" },
  { name: "DINING", hex: "#06B6D4", desc: "Tableware detected" },
  { name: "DIRTY", hex: "#D97706", desc: "Vacated, plates left" },
  { name: "LOW_YIELD", hex: "#7C3AED", desc: "Overtime under min-spend" },
];

const WORKSPACE_CARDS = [
  {
    icon: LayoutDashboard,
    route: "/dashboard",
    title: "Live Operations Command Center",
    desc: "Switch between 4 edge vision modes, inspect ROI overlays, supervise cashflow alerts, and approve AI agent HITL cards in real time.",
  },
  {
    icon: BarChart3,
    route: "/analytics",
    title: "Economic Impact & SLA Analytics",
    desc: "Interactive Recharts with tabular views comparing Manual vs. MejaVision AI table turnover, SLA resilience, and 6-month IDR revenue uplift.",
  },
  {
    icon: Smartphone,
    route: "/staff",
    title: "Mobile Staff Runner Queue",
    desc: "Zone-filtered floor queue prioritizing URGENT SLA serves, dirty table resets, and approved upsell pairings with 1-tap completion.",
  },
];

const PRIVACY_PILLARS = [
  {
    icon: EyeOff,
    title: "Zero Cloud Video Egress",
    desc: "The demo CCTV clip is analysed in the browser and webcams stay strictly in-memory under Permissions-Policy: camera=(self).",
  },
  {
    icon: ShieldCheck,
    title: "No Facial Recognition",
    desc: "Only anonymous bounding boxes, seating-perimeter overlap, and tableware signals are computed—zero biometric tracking or guest identity.",
  },
  {
    icon: FileCheck2,
    title: "Tamper-Evident Audit Chain",
    desc: "Every manager approval, rejection, and automated kitchen bump is appended to an FNV-1a hash-chained ledger with exact IDR impact.",
  },
  {
    icon: KeyRound,
    title: "Google OAuth Protected Portal",
    desc: "Live operational routes (/dashboard, /analytics, /staff) and AI agent execution are gated behind Google OAuth 2.0 + HttpOnly signed sessions.",
  },
];

export default function LandingPage() {
  const { authenticated, user } = useAuth();
  const [tableCount, setTableCount] = useState(12);
  const [avgCheckIdr, setAvgCheckIdr] = useState(85_000);

  const econ = useMemo(
    () => summarize({ tables: tableCount, avgCheckIdr }),
    [tableCount, avgCheckIdr],
  );
  const manualTurn = useMemo(
    () => turnMinutes(MANUAL, { tables: tableCount, avgCheckIdr }),
    [tableCount, avgCheckIdr],
  );
  const aiTurn = useMemo(
    () => turnMinutes(AI, { tables: tableCount, avgCheckIdr }),
    [tableCount, avgCheckIdr],
  );

  const dashboardHref = authenticated ? "/dashboard" : "/login?callbackUrl=/dashboard";

  return (
    <div className="bg-[#F6F6F4] text-zinc-900">
      {/* 1. Interactive 3D Architectural Tour Hero */}
      <DioramaClientWrapper />

      {/* 2. System Capabilities & Architecture Strip */}
      <section id="capabilities" className="scroll-mt-16 border-b border-black/[0.06] bg-white py-20 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-[#EA580C]/25 bg-[#FFF4EE] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#EA580C]">
                <Sparkles className="h-3.5 w-3.5" />
                System Architecture
              </span>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
                Autonomous restaurant floor &amp; cashflow intelligence, built for real dining rooms.
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-zinc-600 sm:text-[15px]">
              MejaVision AI turns passive overhead cameras and POS signals into an active operations
              copilot—reducing dirty-table idle time, protecting SLA compliance during dinner rush,
              and keeping human managers in charge of every guest-facing decision.
            </p>
          </div>

          {/* Real technical telemetry strip */}
          <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Video Processing", value: "100% Edge", sub: "0 pixels uploaded" },
              { label: "State Engine", value: "10 Hz", sub: "Pure deterministic FSM" },
              { label: "Overlay Rendering", value: "60 FPS", sub: "Decoupled WebGL inference" },
              { label: "Governance Gate", value: "HITL", sub: "1-tap manager approval" },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-2xl border border-black/[0.07] bg-[#F6F6F4]/80 p-4"
              >
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                  {item.label}
                </div>
                <div className="mt-1.5 font-display text-2xl font-bold text-zinc-950">
                  {item.value}
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">{item.sub}</div>
              </div>
            ))}
          </div>

          {/* Three Core Pillars */}
          <div className="mt-8 grid gap-5 lg:grid-cols-3">
            {CORE_PILLARS.map(({ eyebrow, title, desc, icon: Icon, accent, points }, idx) => (
              <motion.article
                key={title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.35, delay: idx * 0.06 }}
                className="flex flex-col justify-between rounded-3xl border border-black/[0.08] bg-[#F6F6F4]/55 p-6 shadow-[0_6px_24px_rgba(24,24,27,0.04)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.13em] text-zinc-500">
                      {eyebrow}
                    </span>
                    <span className="grid h-10 w-10 place-items-center rounded-2xl bg-white shadow-xs ring-1 ring-black/[0.07]">
                      <Icon className={`h-5 w-5 ${accent}`} />
                    </span>
                  </div>
                  <h3 className="mt-4 font-display text-xl font-bold tracking-tight text-zinc-950">
                    {title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-600">{desc}</p>
                </div>

                <ul className="mt-5 space-y-2 border-t border-black/[0.07] pt-4 text-xs text-zinc-700">
                  {points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* 3. How It Works & Dashboard Modules */}
      <section id="how-it-works" className="scroll-mt-16 border-b border-black/[0.06] bg-[#F6F6F4] py-20 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-black/10 bg-white px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-700">
              <Cpu className="h-3.5 w-3.5 text-[#EA580C]" />
              End-to-End Pipeline
            </span>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
              From overhead camera pixels to verified floor action in milliseconds.
            </h2>
          </div>

          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STEPS.map((item) => (
              <div
                key={item.step}
                className="flex flex-col justify-between rounded-2xl border border-black/[0.08] bg-white p-5 shadow-[0_4px_20px_rgba(24,24,27,0.04)]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#EA580C]">
                      STEP {item.step}
                    </span>
                    <span className="rounded-full bg-[#F6F6F4] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-600">
                      {item.tag}
                    </span>
                  </div>
                  <h3 className="mt-3 font-display text-base font-bold text-zinc-950">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-600">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Live State Machine Lifecycle Bar */}
          <div className="mt-8 rounded-3xl border border-black/[0.08] bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#EA580C]" />
                <span className="font-display text-sm font-bold text-zinc-900">
                  Real-Time Table State Machine
                </span>
              </div>
              <span className="font-mono text-[11px] text-zinc-500">
                3 s seat filter · 10 s exit grace · 12-min SLA escalation
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {STATE_BADGES.map((st) => (
                <div
                  key={st.name}
                  className="rounded-xl border border-black/[0.07] bg-[#F6F6F4]/80 p-3"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: st.hex }}
                    />
                    <span className="font-mono text-[11px] font-bold text-zinc-900">
                      {st.name}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500">{st.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* What's Inside the Authenticated Dashboard */}
          <div className="mt-10">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-bold text-zinc-950">
                  Inside the Protected Operations Workspace
                </h3>
                <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
                  Sign in with your Google account to unlock all three synchronized operational modules.
                </p>
              </div>
              <Link
                href={dashboardHref}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-800"
              >
                {!authenticated && <Lock className="h-3.5 w-3.5 text-[#EA580C]" />}
                {authenticated ? "Open Workspace" : "Sign In to Access"}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-3">
              {WORKSPACE_CARDS.map(({ icon: Icon, route, title, desc }) => (
                <Link
                  key={route}
                  href={authenticated ? route : `/login?callbackUrl=${encodeURIComponent(route)}`}
                  className="group flex flex-col justify-between rounded-2xl border border-black/[0.08] bg-white p-5 transition-all hover:-translate-y-0.5 hover:border-black/20 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#F6F6F4] text-zinc-900 ring-1 ring-black/[0.06] transition-colors group-hover:bg-[#18181B] group-hover:text-white">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-600">
                        {!authenticated && <Lock className="h-2.5 w-2.5 text-[#EA580C]" />}
                        {route}
                      </span>
                    </div>
                    <h4 className="mt-4 font-display text-base font-bold text-zinc-950">
                      {title}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">{desc}</p>
                  </div>
                  <div className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#EA580C]">
                    <span>{authenticated ? "Open module" : "Sign in to open"}</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Interactive Economic Impact & ROI Calculator */}
      <section id="roi" className="scroll-mt-16 border-b border-black/[0.06] bg-white py-20 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-center">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-emerald-600/25 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-800">
                <TrendingUp className="h-3.5 w-3.5" />
                Transparent Economics Model
              </span>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
                Estimate your floor’s monthly revenue uplift.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                Adjust your dining room size and average guest check below. Every figure is computed
                directly from our transparent hourly demand &amp; turnover model comparing manual
                operations ({manualTurn}m avg turn) against MejaVision AI ({aiTurn}m avg turn).
              </p>

              <div className="mt-7 space-y-5 rounded-2xl border border-black/[0.08] bg-[#F6F6F4]/80 p-5">
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <label htmlFor="roi-tables" className="text-zinc-700">
                      Dining Tables Monitored
                    </label>
                    <span className="font-mono text-sm font-bold text-zinc-950">
                      {tableCount} tables
                    </span>
                  </div>
                  <input
                    id="roi-tables"
                    type="range"
                    min={4}
                    max={30}
                    step={1}
                    value={tableCount}
                    onChange={(e) => setTableCount(Number(e.target.value))}
                    className="mv-slider mt-2.5 w-full"
                  />
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-400">
                    <span>4 tables</span>
                    <span>16 tables</span>
                    <span>30 tables</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <label htmlFor="roi-check" className="text-zinc-700">
                      Average Check per Guest (IDR)
                    </label>
                    <span className="font-mono text-sm font-bold text-zinc-950">
                      {formatIdr(avgCheckIdr)}
                    </span>
                  </div>
                  <input
                    id="roi-check"
                    type="range"
                    min={40_000}
                    max={250_000}
                    step={5_000}
                    value={avgCheckIdr}
                    onChange={(e) => setAvgCheckIdr(Number(e.target.value))}
                    className="mv-slider mt-2.5 w-full"
                  />
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-400">
                    <span>Rp40 rb</span>
                    <span>Rp125 rb</span>
                    <span>Rp250 rb</span>
                  </div>
                </div>
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
                Model assumptions: 2.6 guests/party, 48m dining time, 30 days/month. Manual baseline
                assumes {MANUAL.dirtyIdleMins}m dirty-idle &amp; {MANUAL.waitToServeMins}m wait-to-serve;
                MejaVision AI assumes {AI.dirtyIdleMins}m dirty-idle &amp; {AI.waitToServeMins}m
                wait-to-serve. Figures are modeled estimates, not customer telemetry.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-3xl bg-[#18181B] p-6 text-white shadow-xl sm:col-span-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
                    Modeled Monthly Revenue Uplift
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#EA580C]/20 px-2.5 py-0.5 text-[11px] font-bold text-[#FB923C]">
                    <Zap className="h-3 w-3" />
                    30-day projection
                  </span>
                </div>
                <div className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">
                  +{formatIdrShort(econ.monthlyUplift)}
                </div>
                <div className="mt-2 font-mono text-xs text-zinc-400">
                  {formatIdr(econ.monthlyUplift)} / month · +{formatIdr(econ.dailyUplift)} / day
                </div>
              </div>

              <div className="rounded-2xl border border-black/[0.08] bg-[#F6F6F4]/80 p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  SLA Compliance Lift
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-3xl font-bold text-[#0F766E]">
                    {econ.aiSla.toFixed(0)}%
                  </span>
                  <span className="font-mono text-xs text-zinc-500">
                    vs {econ.manualSla.toFixed(0)}% manual
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-600">
                  Proactive kitchen bumps &amp; runner dispatch keep peak service on time.
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.08] bg-[#F6F6F4]/80 p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Dirty-Idle Reclaimed
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-3xl font-bold text-zinc-950">
                    {Math.round(econ.dirtyMinsSavedPerDay)}m
                  </span>
                  <span className="font-mono text-xs text-zinc-500">/ day</span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-600">
                  ~{econ.recoveredWalkawaysPerDay.toFixed(1)} walk-away parties recovered daily.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Privacy-by-Design & Security */}
      <section id="privacy" className="scroll-mt-16 border-b border-black/[0.06] bg-[#F6F6F4] py-20 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-600/25 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-800">
              <Lock className="h-3.5 w-3.5" />
              Privacy-by-Design &amp; Governance
            </span>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
              Hospitality trust comes before automation.
            </h2>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PRIVACY_PILLARS.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border border-black/[0.08] bg-white p-5 shadow-[0_4px_20px_rgba(24,24,27,0.04)]"
              >
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/15">
                  <Icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-base font-bold text-zinc-950">{title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Embedded Google Sign-In Portal CTA */}
      <section id="login-portal" className="scroll-mt-16 bg-white py-20 sm:py-24">
        <div className="mx-auto max-w-[1120px] px-4 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl border border-black/10 bg-[#18181B] p-8 text-white shadow-2xl sm:p-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#EA580C]/25 blur-3xl"
            />
            <div className="relative grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr]">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#FB923C]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Dashboard Access
                </span>
                <h2 className="mt-4 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                  Ready to run your dining floor with MejaVision AI?
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-zinc-300 sm:text-[15px]">
                  Sign in with your Google account to enter the live Operations Command Center,
                  test Edge CV with demo CCTV footage or a live camera, and review Economic Analytics.
                </p>
              </div>

              <div className="rounded-2xl border border-white/12 bg-white/[0.06] p-6 backdrop-blur-md">
                {authenticated && user ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      {user.picture ? (
                        <img
                          src={user.picture}
                          alt={user.name}
                          referrerPolicy="no-referrer"
                          className="h-10 w-10 rounded-full object-cover ring-2 ring-white/20"
                        />
                      ) : (
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-[#EA580C] font-display text-sm font-bold text-white">
                          {user.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{user.name}</div>
                        <div className="truncate text-xs text-zinc-400">{user.email}</div>
                      </div>
                    </div>
                    <Link
                      href="/dashboard"
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-100 active:scale-[0.98]"
                    >
                      <LayoutDashboard className="h-4 w-4" />
                      Enter Operations Dashboard
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="text-sm font-semibold text-white">
                      Sign in with Google Account
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Required to access /dashboard, /analytics, and /staff dispatch routes.
                    </p>
                    <GoogleSignInButton
                      callbackUrl="/dashboard"
                      label="Continue with Google"
                      variant="outline"
                      className="w-full"
                    />
                    <div className="text-center">
                      <Link
                        href="/login"
                        className="text-xs font-medium text-zinc-300 underline-offset-4 hover:text-white hover:underline"
                      >
                        Open dedicated login page →
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-black/[0.07] bg-[#F6F6F4] py-8">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center justify-between gap-4 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2 font-display font-bold text-zinc-900">
            <span className="grid h-6 w-6 place-items-center rounded-lg bg-[#18181B] text-white">
              <Activity className="h-3.5 w-3.5" />
            </span>
            Meja<span className="text-[#EA580C]">Vision</span> AI
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 [&>a]:inline-flex [&>a]:min-h-[40px] [&>a]:items-center [&>a]:px-1.5 sm:gap-4 sm:[&>a]:min-h-0 sm:[&>a]:px-0">
            <a href="#tour" className="hover:text-zinc-900">
              3D Tour
            </a>
            <a href="#capabilities" className="hover:text-zinc-900">
              Capabilities
            </a>
            <a href="#how-it-works" className="hover:text-zinc-900">
              Pipeline
            </a>
            <a href="#roi" className="hover:text-zinc-900">
              ROI Model
            </a>
            <Link href="/login" className="font-semibold text-zinc-800 hover:text-[#EA580C]">
              Manager Login
            </Link>
          </div>
          <div className="font-mono text-[11px] text-zinc-400">
            Edge CV · Agentic HITL · Privacy-by-Design
          </div>
        </div>
      </footer>
    </div>
  );
}
