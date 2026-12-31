"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Flame,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Settings2,
  Smartphone,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { lastRemoteSnapshotAt, useFloorStore } from "@/store/useFloorStore";
import { AuthProvider, useAuth } from "./AuthProvider";
import SettingsModal from "./SettingsModal";
import LandingSplashScreen from "./ui/LandingSplashScreen";

const DASHBOARD_LINKS = [
  { href: "/dashboard", label: "Command Center", icon: LayoutDashboard },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/staff", label: "Staff View", icon: Smartphone },
  { href: "/chaos", label: "Chaos Mode", icon: Flame },
  { href: "/connect", label: "Connect", icon: Smartphone },
  { href: "/time-machine", label: "Time Machine", icon: History },
];

const LANDING_ANCHORS = [
  { href: "/#tour", label: "3D Tour" },
  { href: "/#scroll-guide", label: "Floor Guide" },
  { href: "/#capabilities", label: "Capabilities" },
  { href: "/#how-it-works", label: "How It Works" },
  { href: "/#roi", label: "ROI Model" },
  { href: "/#privacy", label: "Privacy" },
];

function BrandMark({ href, compact = false }: { href: string; compact?: boolean }) {
  return (
    <Link
      href={href}
      aria-label="MejaVision AI home"
      className="group flex shrink-0 items-center gap-2 font-display text-sm font-bold tracking-tight text-[#18181B]"
    >
      <span className="relative grid h-7 w-7 place-items-center rounded-lg bg-[#18181B] text-white transition-transform duration-200 group-hover:scale-105">
        <Activity className="h-3.5 w-3.5 text-white" />
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#EA580C] ring-2 ring-white" />
      </span>
      <span className={compact ? "hidden sm:inline" : ""}>
        Meja<span className="text-[#EA580C]">Vision</span>{" "}
        <span className="font-medium text-[#6E6761]">AI</span>
      </span>
    </Link>
  );
}

function UserMenu() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  if (!user) return null;

  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-xl border border-[#DFDAD2] bg-white px-2 py-1 text-left transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {user.picture ? (
          <img
            src={user.picture}
            alt={user.name}
            referrerPolicy="no-referrer"
            className="h-6 w-6 rounded-full object-cover ring-1 ring-[#DFDAD2]"
          />
        ) : (
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[#18181B] text-[10px] font-bold text-white">
            {initials || "OP"}
          </span>
        )}
        <span className="hidden max-w-[120px] truncate text-xs font-semibold text-[#262321] sm:inline">
          {user.name}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-[#6E6761]" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            role="menu"
            className="absolute right-0 mt-2 w-60 rounded-2xl border border-[#DFDAD2] bg-white p-2 shadow-[0_6px_20px_rgba(24,23,22,0.08)]"
          >
            <div className="border-b border-[#EFECE7] px-2.5 py-2">
              <div className="truncate text-xs font-bold text-[#18181B]">{user.name}</div>
              <div className="truncate text-[11px] text-[#6E6761]">{user.email}</div>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#EFECE7] px-2 py-0.5 text-[10px] font-semibold text-[#262321]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                Google Account Verified
              </span>
            </div>

            <div className="mt-1.5 space-y-1">
              <Link
                href="/"
                onClick={() => setOpen(false)}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[#262321] transition-colors hover:bg-[#EFECE7] hover:text-[#18181B]"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#6E6761]" />
                Public Landing and 3D Tour
              </Link>
              <button
                onClick={() => {
                  setOpen(false);
                  void signOut();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function PublicLandingHeader({ isLogin }: { isLogin: boolean }) {
  const { authenticated, user, loading } = useAuth();

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-[#DFDAD2] bg-white">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
        <BrandMark href="/" />

        {!isLogin ? (
          <>
            <nav aria-label="Landing sections" className="hidden items-center gap-1 md:flex">
              {LANDING_ANCHORS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-[#4E4844] transition-colors hover:bg-[#EFECE7] hover:text-[#18181B]"
                >
                  {item.label}
                </a>
              ))}
            </nav>

            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-9 w-28 animate-pulse rounded-xl bg-[#EFECE7]" />
              ) : authenticated && user ? (
                <>
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
                  >
                    Open Dashboard
                  </Link>
                  <UserMenu />
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center rounded-xl border border-[#DFDAD2] bg-white px-3.5 py-2 text-xs font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60"
                  >
                    Sign In
                  </Link>
                  <Link
                    href="/login?callbackUrl=/dashboard"
                    className="inline-flex items-center rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
                  >
                    <span className="hidden sm:inline">Access Dashboard</span>
                    <span className="sm:hidden">Dashboard</span>
                  </Link>
                </>
              )}
            </div>
          </>
        ) : (
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDAD2] bg-white px-3.5 py-2 text-xs font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:text-[#18181B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to 3D Tour
          </Link>
        )}
      </div>
    </header>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const urgent = useFloorStore((s) => s.tables.filter((t) => t.status === "URGENT").length);
  const openTasks = useFloorStore((s) => s.staffTasks.filter((tk) => !tk.completed).length);

  // Command Center owns the floor engine; Analytics & Staff mirror or start cleanly.
  useEffect(() => {
    floorEngine.attachPassive();
    if (path === "/dashboard") {
      floorEngine.start();
      floorEngine.restoreAfterTour();
      return;
    }
    const t = setTimeout(() => {
      if (!floorEngine.active && Date.now() - lastRemoteSnapshotAt() > 900) floorEngine.start();
    }, 900);
    return () => clearTimeout(t);
  }, [path]);

  const staffBadge = urgent + openTasks;

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-zinc-900">
      <header className="sticky top-0 z-40 h-12 border-b border-black/[0.06] bg-white">
        <div className="mx-auto flex h-full max-w-[1600px] items-center gap-3 px-4">
          <BrandMark href="/dashboard" compact={path === "/staff"} />

          <Link
            href="/"
            title="Return to Public 3D Tour & Landing Page"
            className="hidden items-center gap-1 rounded-lg border border-black/[0.07] bg-[#F6F6F4] px-2.5 py-1 text-[11px] font-semibold text-zinc-600 transition-colors hover:border-black/20 hover:text-zinc-950 xl:inline-flex"
          >
            <ArrowLeft className="h-3 w-3" />
            3D Tour
          </Link>

          <nav aria-label="Operations Workspace" className="flex flex-1 items-center gap-1 overflow-x-auto">
            <div className="inline-flex items-center gap-1 rounded-xl border border-black/[0.06] bg-black/[0.03] p-1">
              {DASHBOARD_LINKS.map(({ href, label, icon: Icon }) => {
                const active = path === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch={true}
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active ? "text-white" : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="nav-active-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-[#18181B] shadow-sm"
                      />
                    )}
                    <Icon className={`relative z-10 h-3.5 w-3.5 ${active ? "text-white" : "text-zinc-500"}`} />
                    <span className="relative z-10 hidden md:inline">{label}</span>
                    {href === "/staff" && staffBadge > 0 && (
                      <span className="relative z-10 flex items-center gap-0.5 rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {urgent > 0 && <AlertTriangle className="h-2.5 w-2.5" />}
                        {staffBadge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </nav>

          <div className="hidden items-center gap-2 lg:flex">
            <span
              className="chip border border-emerald-600/20 bg-emerald-50 text-emerald-800"
              title="Table detection runs in this browser. Video is never uploaded and there is no face recognition. Optional: AI Dish Verify sends one small table picture when the camera cannot see a dish."
            >
              <Lock className="h-3 w-3 text-emerald-600" />
              On-device AI
            </span>
          </div>

          <button
            className="btn-ghost !h-8 !w-8 !rounded-xl !p-0"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Operations & Cashflow Policy Settings"
          >
            <Settings2 className="h-4 w-4" />
          </button>

          <UserMenu />
        </div>
      </header>

      <main className="relative z-10">{children}</main>

      <AnimatePresence>
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

function ChaosShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#18181B]">
      <header className="sticky top-0 z-40 h-12 border-b border-[#DFDAD2] bg-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark href="/" compact />
            <span className="h-4 w-px bg-[#DFDAD2]" aria-hidden />
            <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold tracking-tight text-[#18181B] sm:text-sm">
              <Flame className="h-3.5 w-3.5 text-[#EA580C]" />
              Chaos Mode
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844] md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulation · No live operations affected
            </span>
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>Overview</span>
            </Link>
            <Link
              href="/dashboard"
              className="hidden items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#EA580C] sm:inline-flex"
            >
              <span>Dashboard</span>
            </Link>
          </div>
        </div>
      </header>
      <main className="relative z-10">{children}</main>
    </div>
  );
}

function ConnectShell({ children, isJoin }: { children: React.ReactNode; isJoin: boolean }) {
  if (isJoin) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] text-[#18181B]">
        <main className="relative z-10">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#18181B]">
      <header className="sticky top-0 z-40 h-12 border-b border-[#DFDAD2] bg-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark href="/" compact />
            <span className="h-4 w-px bg-[#DFDAD2]" aria-hidden />
            <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold tracking-tight text-[#18181B] sm:text-sm">
              <Smartphone className="h-3.5 w-3.5 text-[#EA580C]" />
              Connect
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844] md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulated restaurant · No real orders or payments
            </span>
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>Overview</span>
            </Link>
            <Link
              href="/dashboard"
              className="hidden items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#EA580C] sm:inline-flex"
            >
              <span>Dashboard</span>
            </Link>
          </div>
        </div>
      </header>
      <main className="relative z-10">{children}</main>
    </div>
  );
}

function TimeMachineShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#18181B]">
      <header className="sticky top-0 z-40 h-12 border-b border-[#DFDAD2] bg-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark href="/" compact />
            <span className="h-4 w-px bg-[#DFDAD2]" aria-hidden />
            <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold tracking-tight text-[#18181B] sm:text-sm">
              <History className="h-3.5 w-3.5 text-[#EA580C]" />
              Time Machine
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2.5 py-0.5 text-[11px] font-medium text-[#4E4844] md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" aria-hidden />
              Simulated shift · Original vs. What if
            </span>
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#262321] transition-colors hover:border-[#6E6761] hover:bg-[#EFECE7]/60"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>Overview</span>
            </Link>
            <Link
              href="/dashboard"
              className="hidden items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#EA580C] sm:inline-flex"
            >
              <span>Dashboard</span>
            </Link>
          </div>
        </div>
      </header>
      <main className="relative z-10">{children}</main>
    </div>
  );
}

function ShellRouter({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const isLanding = path === "/";
  const isLogin = path === "/login";
  const isChaos = path === "/chaos";
  const isConnect = path === "/connect";
  const isConnectJoin = path === "/connect/join";
  const isTimeMachine = path === "/time-machine";

  // Keep passive preview telemetry alive for the 3D Tour on the public landing page.
  useEffect(() => {
    if (!isLanding) return;
    floorEngine.attachPassive();
    // If this tab already owns the floor engine (e.g. returning from /dashboard
    // while in Demo CCTV or Live Camera mode), switch straight to the simulated
    // tour café so tables never disappear; restoreAfterTour() restores camera mode
    // when reopening /dashboard.
    if (floorEngine.active) {
      floorEngine.startTourPreview();
      return;
    }
    const t = setTimeout(() => {
      if (!floorEngine.active && Date.now() - lastRemoteSnapshotAt() > 900) floorEngine.startTourPreview();
    }, 900);
    return () => clearTimeout(t);
  }, [isLanding]);

  if (isChaos) {
    return <ChaosShell>{children}</ChaosShell>;
  }

  if (isConnect || isConnectJoin) {
    return <ConnectShell isJoin={isConnectJoin}>{children}</ConnectShell>;
  }

  if (isTimeMachine) {
    return <TimeMachineShell>{children}</TimeMachineShell>;
  }

  if (isLanding || isLogin) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] text-[#18181B]">
        {isLanding && <LandingSplashScreen />}
        <PublicLandingHeader isLogin={isLogin} />
        <main className="relative z-10">{children}</main>
      </div>
    );
  }

  return <DashboardShell>{children}</DashboardShell>;
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <ShellRouter>{children}</ShellRouter>
      </AuthProvider>
    </MotionConfig>
  );
}
