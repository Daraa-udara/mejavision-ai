"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Activity,
  EyeOff,
  FileCheck2,
  KeyRound,
  Lock,
  ShieldCheck,
} from "lucide-react";
import DioramaClientWrapper from "@/components/three/DioramaClientWrapper";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import { useAuth } from "@/components/AuthProvider";

const RestaurantScrollGuide = dynamic(
  () => import("@/components/three/RestaurantScrollGuide"),
  {
    ssr: false,
    loading: () => (
      <section
        id="scroll-guide"
        aria-label="Inside MejaVision AI Guided Restaurant Scroll"
        className="h-[360vh] w-full border-b border-[#DFDAD2] bg-[#F6F6F4]"
      />
    ),
  },
);
import {
  AI,
  MANUAL,
  formatIdr,
  formatIdrShort,
  summarize,
  turnMinutes,
} from "@/lib/economics";

const PRODUCT_CALLOUTS = [
  {
    title: "Edge Computer Vision",
    summary:
      "Runs TensorFlow.js and ONNX in the manager browser with 2×2 tile scans, 6–8× table ROI-Zoom, and a surface plate analyzer.",
    specs: [
      "60 FPS overlay with decoupled ~20 FPS inference",
      "3 s seat filter, 10 s exit grace, 12-min service SLA",
      "2D Rush Simulator, Demo CCTV, and Live Camera",
    ],
  },
  {
    title: "AI Cashflow Supervisor",
    summary:
      "Pairs live CV dwell time with POS bills, minimum-spend rules, and door queues to price overtime tables in Rupiah.",
    specs: [
      "Live Rupiah opportunity-cost meter per table",
      "Dessert and coffee upsell suggestions for low-yield tables",
      "VIP-exempt flags so regulars are never interrupted",
    ],
  },
  {
    title: "Agentic HITL Copilot",
    summary:
      "Bumps urgent kitchen tickets automatically and pauses every guest-facing or payroll action for one-tap manager approval.",
    specs: [
      "Server-side payroll and voucher budget clamping",
      "Approve, modify, or reject with full tool-call trace",
      "Tamper-evident FNV-1a hash-chained audit ledger",
    ],
  },
];

const PIPELINE_STEPS = [
  {
    step: "1",
    title: "Local video capture",
    detail:
      "Connect a webcam, play the demo CCTV clip, or run the 2D rush simulator. Zero video frames leave the browser.",
  },
  {
    step: "2",
    title: "10 Hz state machine",
    detail:
      "Each table moves through AVAILABLE, WAITING, URGENT, DINING, DIRTY, and LOW_YIELD with hysteresis.",
  },
  {
    step: "3",
    title: "Agentic audit & gate",
    detail:
      "The copilot inspects floor state, POS bills, and shift budgets, then pauses gated proposals for sign-off.",
  },
  {
    step: "4",
    title: "Live floor dispatch",
    detail:
      "Approved actions sync across the Command Center, Analytics, and Staff Runner mobile view via BroadcastChannel.",
  },
];

const STATE_BADGES = [
  { name: "AVAILABLE", hex: "#10B981", desc: "Ready to seat" },
  { name: "WAITING", hex: "#F59E0B", desc: "Seated, awaiting food" },
  { name: "URGENT", hex: "#DC2626", desc: "SLA breached" },
  { name: "DINING", hex: "#06B6D4", desc: "Tableware detected" },
  { name: "DIRTY", hex: "#D97706", desc: "Vacated, plates left" },
  { name: "LOW_YIELD", hex: "#7C3AED", desc: "Overtime under min-spend" },
];

const WORKSPACE_MODULES = [
  {
    route: "/dashboard",
    title: "Live Operations Command Center",
    desc: "Switch between 2D Rush Simulator, Demo CCTV, and Live Camera, monitor Live Floor Telemetry, and approve HITL cards.",
  },
  {
    route: "/analytics",
    title: "Economic Impact and SLA Analytics",
    desc: "Compare Manual vs. MejaVision AI table turnover, SLA resilience, and 6-month IDR revenue uplift.",
  },
  {
    route: "/staff",
    title: "Mobile Staff Runner Queue",
    desc: "Zone-filtered floor queue prioritizing URGENT SLA serves, dirty table resets, and approved upsells.",
  },
];

const PRIVACY_PILLARS = [
  {
    icon: EyeOff,
    title: "On-device video analysis",
    desc: "Demo CCTV and live cameras run locally in memory under Permissions-Policy: camera=(self). Optional AI Dish Verify sends one small table crop only when enabled.",
  },
  {
    icon: ShieldCheck,
    title: "No facial recognition",
    desc: "Tracks anonymous bounding boxes, seating overlap, and tableware signals only—no biometric identity.",
  },
  {
    icon: FileCheck2,
    title: "Hash-chained audit log",
    desc: "Every approval, rejection, and kitchen bump writes to an FNV-1a chain with exact IDR impact.",
  },
  {
    icon: KeyRound,
    title: "Google OAuth portal",
    desc: "Operational routes (/dashboard, /analytics, /staff) and agent execution require signed HttpOnly sessions.",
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
    <div className="bg-[#F6F6F4] text-[#18181B]">
      {/* 1. Interactive 3D Architectural Tour + Exterior-to-Interior Zoom-In */}
      <DioramaClientWrapper />

      {/* 2. 6-Chapter Architectural Blueprint Floor Guide Scroll Animation */}
      <RestaurantScrollGuide />

      {/* 3. Real Product Preview + Capabilities (replaces icon-card grid with real screenshot & callouts) */}
      <section id="capabilities" className="scroll-mt-16 border-b border-[#DFDAD2] bg-white py-16 sm:py-22">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
            <h2 className="font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
              Overhead cameras and POS data in one live floor console.
            </h2>
            <p className="text-sm leading-relaxed text-[#4E4844] sm:text-[15px]">
              Cut dirty-table idle time, catch 12-minute SLA breaches early, and keep managers in
              control of every guest-facing decision.
            </p>
          </div>

          {/* Real product screenshot captured from /dashboard */}
          <figure className="mt-10 overflow-hidden rounded-2xl border border-[#DFDAD2] bg-[#F6F6F4]">
            <div className="flex items-center justify-between border-b border-[#DFDAD2] bg-[#EFECE7] px-4 py-2 text-xs text-[#4E4844]">
              <span className="font-semibold text-[#18181B]">Live Operations Command Center</span>
              <code className="font-mono text-[11px] text-[#6E6761]">/dashboard</code>
            </div>
            <img
              src="/images/dashboard-preview.png"
              alt="MejaVision AI Command Center showing the 2D Rush Simulator beside Live Floor Telemetry for Meja 1 to Meja 8"
              width={1440}
              height={860}
              className="block h-auto w-full"
            />
            <figcaption className="border-t border-[#DFDAD2] bg-white px-4 py-2.5 text-xs text-[#6E6761]">
              Side-by-side 2D Rush Simulator and Live Floor Telemetry tracking Meja 1 (14:00 Urgent SLA),
              Meja 2 (142m Low-Yield, POS Rp28 rb), and Meja 5 (07:00 Dirty reset overdue).
            </figcaption>
          </figure>

          {/* Compact horizontal specification bar */}
          <dl className="mt-8 grid grid-cols-2 divide-y divide-[#DFDAD2] border-y border-[#DFDAD2] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {[
              { label: "Video processing", value: "100% Edge", sub: "0 pixels uploaded" },
              { label: "State engine", value: "10 Hz", sub: "Deterministic FSM" },
              { label: "Overlay loop", value: "60 FPS", sub: "Decoupled WebGL" },
              { label: "Approval gate", value: "HITL", sub: "1-tap manager sign-off" },
            ].map((item) => (
              <div key={item.label} className="px-4 py-4 first:pl-0 last:pr-0">
                <dt className="text-xs font-medium text-[#6E6761]">{item.label}</dt>
                <dd className="mt-1 font-display text-2xl font-bold text-[#18181B]">{item.value}</dd>
                <dd className="mt-0.5 text-xs text-[#6E6761]">{item.sub}</dd>
              </div>
            ))}
          </dl>

          {/* Three editorial capability callouts (no icons, no stacked cards) */}
          <div className="mt-10 grid gap-8 lg:grid-cols-3">
            {PRODUCT_CALLOUTS.map((col) => (
              <div key={col.title} className="border-t-2 border-[#EA580C] pt-4">
                <h3 className="font-display text-lg font-bold tracking-tight text-[#18181B]">
                  {col.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#4E4844]">{col.summary}</p>
                <ul className="mt-4 space-y-1.5 text-xs text-[#262321]">
                  {col.specs.map((pt) => (
                    <li key={pt} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#EA580C]" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. How It Works + Protected Workspace Directory */}
      <section id="how-it-works" className="scroll-mt-16 border-b border-[#DFDAD2] bg-[#F6F6F4] py-16 sm:py-22">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <h2 className="max-w-2xl font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
            From camera frame to verified floor action.
          </h2>

          {/* Sequential 4-step editorial row (ordered steps, plain numbers) */}
          <ol className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STEPS.map((item) => (
              <li key={item.step} className="border-t border-[#DFDAD2] pt-4">
                <span className="font-display text-sm font-bold text-[#EA580C]">{item.step}</span>
                <h3 className="mt-1.5 font-display text-base font-bold text-[#18181B]">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4E4844]">{item.detail}</p>
              </li>
            ))}
          </ol>

          {/* Table State Machine Lifecycle */}
          <div className="mt-10 rounded-2xl border border-[#DFDAD2] bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-[#18181B]">
                Table State Machine
              </h3>
              <span className="text-xs text-[#6E6761]">
                3 s seat filter, 10 s exit grace, 12-min SLA escalation
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {STATE_BADGES.map((st) => (
                <div
                  key={st.name}
                  className="rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: st.hex }}
                    />
                    <span className="text-xs font-semibold text-[#18181B]">{st.name}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#6E6761]">{st.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Protected Workspace Modules — clean directory table instead of icon cards */}
          <div className="mt-12">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-bold text-[#18181B]">
                  Protected Operations Workspace
                </h3>
                <p className="mt-1 text-sm text-[#4E4844]">
                  Google sign-in unlocks three synchronized modules.
                </p>
              </div>
              <Link
                href={dashboardHref}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
              >
                {!authenticated && <Lock className="h-3.5 w-3.5" />}
                {authenticated ? "Open Workspace" : "Sign In to Access"}
              </Link>
            </div>

            <div className="mt-5 overflow-hidden rounded-2xl border border-[#DFDAD2] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#DFDAD2] bg-[#EFECE7] text-xs font-semibold text-[#4E4844]">
                  <tr>
                    <th className="px-4 py-3">Route</th>
                    <th className="px-4 py-3">Module</th>
                    <th className="hidden px-4 py-3 md:table-cell">What it runs</th>
                    <th className="px-4 py-3 text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFDAD2]">
                  {WORKSPACE_MODULES.map(({ route, title, desc }) => (
                    <tr key={route} className="transition-colors hover:bg-[#EFECE7]/60">
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs font-medium text-[#C2410C]">
                        {route}
                      </td>
                      <td className="px-4 py-3.5 font-display text-sm font-bold text-[#18181B]">
                        {title}
                        <p className="mt-0.5 font-sans text-xs font-normal text-[#4E4844] md:hidden">
                          {desc}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3.5 text-xs text-[#4E4844] md:table-cell">
                        {desc}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right">
                        <Link
                          href={authenticated ? route : `/login?callbackUrl=${encodeURIComponent(route)}`}
                          className="text-xs font-semibold text-[#EA580C] underline-offset-4 hover:underline"
                        >
                          {authenticated ? "Open" : "Sign in"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Interactive Economic Impact & ROI Calculator */}
      <section id="roi" className="scroll-mt-16 border-b border-[#DFDAD2] bg-white py-16 sm:py-22">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-center">
            <div>
              <h2 className="font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
                Estimate monthly revenue uplift.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#4E4844]">
                Compares manual operations ({manualTurn}m avg turn) against MejaVision AI ({aiTurn}m
                avg turn) from our hourly demand model.
              </p>

              <div className="mt-6 space-y-5 rounded-2xl border border-[#DFDAD2] bg-[#F6F6F4] p-5">
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <label htmlFor="roi-tables" className="text-[#262321]">
                      Dining tables monitored
                    </label>
                    <span className="text-sm font-bold tabular-nums text-[#18181B]">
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
                  <div className="mt-1 flex justify-between text-[11px] tabular-nums text-[#6E6761]">
                    <span>4 tables</span>
                    <span>16 tables</span>
                    <span>30 tables</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <label htmlFor="roi-check" className="text-[#262321]">
                      Average check per guest (IDR)
                    </label>
                    <span className="text-sm font-bold tabular-nums text-[#18181B]">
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
                  <div className="mt-1 flex justify-between text-[11px] tabular-nums text-[#6E6761]">
                    <span>Rp40 rb</span>
                    <span>Rp125 rb</span>
                    <span>Rp250 rb</span>
                  </div>
                </div>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-[#6E6761]">
                Assumptions: 2.6 guests/party, 48m dining time, 30 days/month. Manual baseline:{" "}
                {MANUAL.dirtyIdleMins}m dirty-idle and {MANUAL.waitToServeMins}m wait. MejaVision AI:{" "}
                {AI.dirtyIdleMins}m dirty-idle and {AI.waitToServeMins}m wait. Modeled estimates, not
                customer telemetry.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#3A3633] bg-[#181716] p-6 text-white sm:col-span-2">
                <div className="text-xs font-medium text-[#C5BDB6]">
                  Modeled 30-day revenue uplift
                </div>
                <div className="mt-2 font-display text-4xl font-bold tracking-tight tabular-nums sm:text-5xl">
                  +{formatIdrShort(econ.monthlyUplift)}
                </div>
                <div className="mt-2 text-xs tabular-nums text-[#C5BDB6]">
                  {formatIdr(econ.monthlyUplift)} per month, +{formatIdr(econ.dailyUplift)} per day
                </div>
              </div>

              <div className="rounded-2xl border border-[#DFDAD2] bg-[#F6F6F4] p-5">
                <div className="text-xs font-medium text-[#6E6761]">SLA compliance lift</div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-3xl font-bold tabular-nums text-[#EA580C]">
                    {econ.aiSla.toFixed(0)}%
                  </span>
                  <span className="text-xs tabular-nums text-[#6E6761]">
                    vs {econ.manualSla.toFixed(0)}% manual
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[#4E4844]">
                  Kitchen bumps and runner dispatch protect peak-hour service.
                </p>
              </div>

              <div className="rounded-2xl border border-[#DFDAD2] bg-[#F6F6F4] p-5">
                <div className="text-xs font-medium text-[#6E6761]">Dirty-idle reclaimed</div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-3xl font-bold tabular-nums text-[#18181B]">
                    {Math.round(econ.dirtyMinsSavedPerDay)}m
                  </span>
                  <span className="text-xs text-[#6E6761]">per day</span>
                </div>
                <p className="mt-1.5 text-xs text-[#4E4844]">
                  About {econ.recoveredWalkawaysPerDay.toFixed(1)} walk-away parties recovered daily.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Privacy-by-Design & Security (the single restrained icon grid on the page) */}
      <section id="privacy" className="scroll-mt-16 border-b border-[#DFDAD2] bg-[#F6F6F4] py-16 sm:py-22">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <h2 className="max-w-2xl font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
            Privacy and governance built into the pipeline.
          </h2>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PRIVACY_PILLARS.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border border-[#DFDAD2] bg-white p-5"
              >
                <Icon className="h-5 w-5 text-[#EA580C]" />
                <h3 className="mt-4 font-display text-base font-bold text-[#18181B]">{title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4E4844]">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Google Sign-In Portal CTA (solid surfaces, zero blur, zero glowing blobs) */}
      <section id="login-portal" className="scroll-mt-16 bg-white py-16 sm:py-22">
        <div className="mx-auto max-w-[1120px] px-4 sm:px-6">
          <div className="rounded-2xl border border-[#3A3633] bg-[#181716] p-8 text-white sm:p-12">
            <div className="grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr]">
              <div>
                <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                  Run your dining floor with MejaVision AI.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#D4CDC6] sm:text-[15px]">
                  Sign in with Google to open the Command Center, test Edge CV with demo CCTV or a
                  live camera, and review Economic Analytics.
                </p>
              </div>

              <div className="rounded-2xl border border-[#3A3633] bg-[#242220] p-6">
                {authenticated && user ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      {user.picture ? (
                        <img
                          src={user.picture}
                          alt={user.name}
                          referrerPolicy="no-referrer"
                          className="h-10 w-10 rounded-full object-cover ring-1 ring-[#524C47]"
                        />
                      ) : (
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-[#EA580C] font-display text-sm font-bold text-white">
                          {user.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{user.name}</div>
                        <div className="truncate text-xs text-[#C5BDB6]">{user.email}</div>
                      </div>
                    </div>
                    <Link
                      href="/dashboard"
                      className="flex w-full items-center justify-center rounded-xl bg-white px-5 py-3 text-sm font-bold text-[#18181B] transition-colors hover:bg-[#EFECE7]"
                    >
                      Enter Operations Dashboard
                    </Link>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="text-sm font-semibold text-white">
                      Sign in with Google Account
                    </div>
                    <p className="text-xs leading-relaxed text-[#C5BDB6]">
                      Required for <code className="font-mono text-[#EFECE7]">/dashboard</code>,{" "}
                      <code className="font-mono text-[#EFECE7]">/analytics</code>, and{" "}
                      <code className="font-mono text-[#EFECE7]">/staff</code>.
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
                        className="text-xs font-medium text-[#DFDAD2] underline-offset-4 hover:text-white hover:underline"
                      >
                        Open dedicated login page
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
      <footer className="border-t border-[#DFDAD2] bg-[#F6F6F4] py-8">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center justify-between gap-4 px-4 text-xs text-[#6E6761] sm:flex-row sm:px-6">
          <div className="flex items-center gap-2 font-display font-bold text-[#18181B]">
            <span className="grid h-6 w-6 place-items-center rounded-lg bg-[#18181B] text-white">
              <Activity className="h-3.5 w-3.5" />
            </span>
            Meja<span className="text-[#EA580C]">Vision</span> AI
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 [&>a]:inline-flex [&>a]:min-h-[40px] [&>a]:items-center sm:[&>a]:min-h-0">
            <a href="#tour" className="hover:text-[#18181B]">
              3D Tour
            </a>
            <a href="#scroll-guide" className="hover:text-[#18181B]">
              Floor Guide
            </a>
            <a href="#capabilities" className="hover:text-[#18181B]">
              Capabilities
            </a>
            <a href="#how-it-works" className="hover:text-[#18181B]">
              Pipeline
            </a>
            <a href="#roi" className="hover:text-[#18181B]">
              ROI Model
            </a>
            <Link href="/login" className="font-semibold text-[#262321] hover:text-[#EA580C]">
              Manager Login
            </Link>
          </div>
          <div className="text-xs text-[#6E6761]">
            Edge CV, Agentic HITL, Privacy-by-Design
          </div>
        </div>
      </footer>
    </div>
  );
}
