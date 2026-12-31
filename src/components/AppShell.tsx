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
  ClipboardList,
  Flame,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Settings2,
  Smartphone,
  X,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { lastRemoteSnapshotAt, useFloorStore } from "@/store/useFloorStore";
import { AuthProvider, useAuth } from "./AuthProvider";
import SettingsModal from "./SettingsModal";
import LandingSplashScreen from "./ui/LandingSplashScreen";

const OPERATIONS_LINKS = [
  { href: "/dashboard", label: "Command Center", description: "Live floor, priorities, and AI approvals", icon: LayoutDashboard },
  { href: "/staff", label: "Staff Queue", description: "Active runner & service tasks", icon: ClipboardList },
  { href: "/connect", label: "Connect", description: "Link staff or diner phones via QR", icon: Smartphone },
];

const PERFORMANCE_LINKS = [
  { href: "/analytics", label: "Analytics", description: "Shift metrics, turns, and ROI trends", icon: BarChart3 },
];

const PRACTICE_LINKS = [
  { href: "/chaos", label: "Chaos Mode", description: "Stress-test emergencies without live impact", icon: Flame },
  { href: "/time-machine", label: "Time Machine", description: "Replay a shift and test what-if decisions", icon: History },
];

const ALL_DASHBOARD_LINKS = [...OPERATIONS_LINKS, ...PERFORMANCE_LINKS, ...PRACTICE_LINKS];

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
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const practiceRef = useRef<HTMLDivElement>(null);
  const mobileBtnRef = useRef<HTMLButtonElement>(null);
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

  useEffect(() => {
    setMobileMenuOpen(false);
    setPracticeOpen(false);
  }, [path]);

  useEffect(() => {
    if (!practiceOpen && !mobileMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (practiceOpen && practiceRef.current && !practiceRef.current.contains(e.target as Node)) {
        setPracticeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (practiceOpen) setPracticeOpen(false);
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          mobileBtnRef.current?.focus();
        }
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [practiceOpen, mobileMenuOpen]);

  const staffBadge = urgent + openTasks;
  const activeRoute = ALL_DASHBOARD_LINKS.find((l) => l.href === path) ?? OPERATIONS_LINKS[0];
  const isPracticeRoute = PRACTICE_LINKS.some((l) => l.href === path);

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-zinc-900">
      <header className="sticky top-0 z-40 h-12 border-b border-black/[0.08] bg-white">
        <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2 lg:flex-initial">
            <BrandMark href="/dashboard" compact />

            <Link
              href="/"
              title="Return to Public 3D Tour & Landing Page"
              className="hidden items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F6F6F4] px-2.5 py-1 text-[11px] font-semibold text-zinc-600 transition-colors hover:border-black/20 hover:text-zinc-950 xl:inline-flex"
            >
              <ArrowLeft className="h-3 w-3" />
              3D Tour
            </Link>

            {/* Mobile & Tablet navigation button with visible current route label (< lg) */}
            <button
              ref={mobileBtnRef}
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-operations-nav"
              className="inline-flex min-h-[36px] min-w-0 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-[#F6F6F4] px-2.5 py-1 text-xs font-semibold text-zinc-900 transition hover:border-black/25 lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-3.5 w-3.5 shrink-0" /> : <Menu className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{activeRoute.label}</span>
              {staffBadge > 0 && (
                <span className="shrink-0 rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {staffBadge}
                </span>
              )}
            </button>
          </div>

          {/* Desktop grouped navigation (Operations | Performance | Practice) */}
          <nav aria-label="Operations Workspace" className="hidden flex-1 items-center gap-2 lg:flex">
            <div className="inline-flex items-center gap-1 rounded-xl border border-black/[0.06] bg-black/[0.03] p-1">
              {OPERATIONS_LINKS.map(({ href, label, icon: Icon }) => {
                const active = path === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch={true}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active ? "bg-[#18181B] text-white shadow-xs" : "text-zinc-600 hover:bg-white/70 hover:text-zinc-950"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-white" : "text-zinc-500"}`} />
                    <span>{label}</span>
                    {href === "/staff" && staffBadge > 0 && (
                      <span className="flex items-center gap-0.5 rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                        {urgent > 0 && <AlertTriangle className="h-2.5 w-2.5" />}
                        {staffBadge}
                      </span>
                    )}
                  </Link>
                );
              })}

              <span className="mx-0.5 h-4 w-px bg-black/10" aria-hidden />

              {PERFORMANCE_LINKS.map(({ href, label, icon: Icon }) => {
                const active = path === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch={true}
                    aria-current={active ? "page" : undefined}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active ? "bg-[#18181B] text-white shadow-xs" : "text-zinc-600 hover:bg-white/70 hover:text-zinc-950"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-white" : "text-zinc-500"}`} />
                    <span>{label}</span>
                  </Link>
                );
              })}

              <span className="mx-0.5 h-4 w-px bg-black/10" aria-hidden />

              <div ref={practiceRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPracticeOpen((v) => !v)}
                  aria-expanded={practiceOpen}
                  aria-haspopup="menu"
                  className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    isPracticeRoute || practiceOpen
                      ? "bg-[#18181B] text-white shadow-xs"
                      : "text-zinc-600 hover:bg-white/70 hover:text-zinc-950"
                  }`}
                >
                  <Flame className={`h-3.5 w-3.5 ${isPracticeRoute || practiceOpen ? "text-[#EA580C]" : "text-zinc-500"}`} />
                  <span>Practice</span>
                  <ChevronDown className="h-3 w-3 opacity-80" />
                </button>

                {practiceOpen && (
                  <div
                    role="menu"
                    aria-label="Practice and simulation tools"
                    className="absolute left-0 top-full z-50 mt-2 w-64 rounded-2xl border border-[#DFDAD2] bg-white p-1.5 shadow-lg"
                  >
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      Practice · No live impact
                    </div>
                    {PRACTICE_LINKS.map(({ href, label, description, icon: Icon }) => (
                      <Link
                        key={href}
                        href={href}
                        role="menuitem"
                        onClick={() => setPracticeOpen(false)}
                        className="flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition hover:bg-[#F6F6F4]"
                      >
                        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-800">
                          <Icon className="h-3.5 w-3.5 text-[#EA580C]" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-zinc-900">{label}</span>
                          <span className="block text-[11px] leading-snug text-zinc-500">{description}</span>
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden items-center gap-2 2xl:flex">
              <span
                className="chip border border-emerald-600/20 bg-emerald-50 text-emerald-800"
                title="Table detection runs in this browser. Video is never uploaded and there is no face recognition. Optional: AI Dish Verify sends one small table picture when the camera cannot see a dish."
              >
                <Lock className="h-3 w-3 text-emerald-600" />
                On-device AI
              </span>
            </div>

            <button
              type="button"
              className="btn-ghost !h-8 !w-8 !rounded-xl !p-0"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Operations & Cashflow Policy Settings"
            >
              <Settings2 className="h-4 w-4" />
            </button>

            <UserMenu />
          </div>
        </div>

        {/* Accessible Mobile & Tablet Navigation Drawer (visible labels + grouped descriptions) */}
        {mobileMenuOpen && (
          <div
            id="mobile-operations-nav"
            role="navigation"
            aria-label="Mobile workspace navigation"
            className="border-b border-black/10 bg-white px-3 pb-4 pt-2 shadow-lg lg:hidden"
          >
            <div className="space-y-3">
              {[
                { heading: "Operations", items: OPERATIONS_LINKS },
                { heading: "Performance", items: PERFORMANCE_LINKS },
                { heading: "Practice (Simulation only)", items: PRACTICE_LINKS },
              ].map((group) => (
                <div key={group.heading}>
                  <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                    {group.heading}
                  </div>
                  <div className="space-y-1">
                    {group.items.map(({ href, label, description, icon: Icon }) => {
                      const active = path === href;
                      return (
                        <Link
                          key={href}
                          href={href}
                          onClick={() => setMobileMenuOpen(false)}
                          aria-current={active ? "page" : undefined}
                          className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                            active
                              ? "bg-[#18181B] text-white"
                              : "bg-[#F6F6F4]/70 text-zinc-900 hover:bg-[#EFECE7]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#EA580C]" : "text-zinc-600"}`} />
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold">{label}</span>
                              <span className={`block text-[11px] ${active ? "text-zinc-300" : "text-zinc-500"}`}>
                                {description}
                              </span>
                            </span>
                          </span>
                          {href === "/staff" && staffBadge > 0 && (
                            <span className="shrink-0 rounded-full bg-[#DC2626] px-2 py-0.5 text-[10px] font-bold text-white">
                              {staffBadge}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2 border-t border-zinc-200 pt-2">
                <Link
                  href="/"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to 3D Tour
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Policy Settings
                </button>
              </div>
            </div>
          </div>
        )}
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
