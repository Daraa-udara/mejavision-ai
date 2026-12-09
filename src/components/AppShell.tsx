"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bot,
  ChevronDown,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Settings2,
  Smartphone,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { lastRemoteSnapshotAt, useFloorStore } from "@/store/useFloorStore";
import { AuthProvider, useAuth } from "./AuthProvider";
import SettingsModal from "./SettingsModal";

const DASHBOARD_LINKS = [
  { href: "/dashboard", label: "Command Center", icon: LayoutDashboard },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/staff", label: "Staff View", icon: Smartphone },
];

const LANDING_ANCHORS = [
  { href: "/#tour", label: "3D Tour" },
  { href: "/#capabilities", label: "Capabilities" },
  { href: "/#how-it-works", label: "How It Works" },
  { href: "/#roi", label: "ROI Model" },
  { href: "/#privacy", label: "Privacy" },
];

function BrandMark({ href, compact = false }: { href: string; compact?: boolean }) {
  return (
    <Link
      href={href}
      className="group flex shrink-0 items-center gap-2.5 font-display text-[15px] font-bold tracking-tight text-zinc-900"
    >
      <span className="relative grid h-8 w-8 place-items-center rounded-xl bg-[#18181B] text-white shadow-sm transition-transform duration-200 group-hover:scale-105">
        <Activity className="h-4 w-4 text-white" />
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#EA580C] ring-2 ring-white" />
      </span>
      <span className={compact ? "hidden sm:inline" : ""}>
        Meja<span className="text-[#EA580C]">Vision</span>{" "}
        <span className="font-medium text-zinc-500">AI</span>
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
        className="flex items-center gap-2 rounded-xl border border-black/[0.09] bg-white px-2 py-1 text-left transition-colors hover:border-black/20 hover:bg-zinc-50"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {user.picture ? (
          <img
            src={user.picture}
            alt={user.name}
            referrerPolicy="no-referrer"
            className="h-6 w-6 rounded-full object-cover ring-1 ring-black/10"
          />
        ) : (
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[#18181B] text-[10px] font-bold text-white">
            {initials || "OP"}
          </span>
        )}
        <span className="hidden max-w-[120px] truncate text-xs font-semibold text-zinc-800 sm:inline">
          {user.name}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            role="menu"
            className="absolute right-0 mt-2 w-60 rounded-2xl border border-black/10 bg-white p-2 shadow-xl"
          >
            <div className="border-b border-black/[0.06] px-2.5 py-2">
              <div className="truncate text-xs font-bold text-zinc-900">{user.name}</div>
              <div className="truncate text-[11px] text-zinc-500">{user.email}</div>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Google Account Verified
              </span>
            </div>

            <div className="mt-1.5 space-y-1">
              <Link
                href="/"
                onClick={() => setOpen(false)}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-zinc-500" />
                Public Landing &amp; 3D Tour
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
    <header className="sticky top-0 z-40 h-14 border-b border-black/[0.06] bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
        <BrandMark href="/" />

        {!isLogin ? (
          <>
            <nav aria-label="Landing sections" className="hidden items-center gap-1 md:flex">
              {LANDING_ANCHORS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 transition-colors hover:bg-black/[0.04] hover:text-zinc-950"
                >
                  {item.label}
                </a>
              ))}
            </nav>

            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-9 w-28 animate-pulse rounded-xl bg-black/[0.05]" />
              ) : authenticated && user ? (
                <>
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-800 active:scale-[0.98]"
                  >
                    <LayoutDashboard className="h-3.5 w-3.5" />
                    <span>Open Dashboard</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <UserMenu />
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.11] bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:border-black/25 hover:bg-zinc-50"
                  >
                    <LogIn className="h-3.5 w-3.5 text-zinc-500" />
                    <span>Sign In</span>
                  </Link>
                  <Link
                    href="/login?callbackUrl=/dashboard"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-zinc-800 active:scale-[0.98]"
                  >
                    <span className="hidden sm:inline">Access Dashboard</span>
                    <span className="sm:hidden">Dashboard</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </>
              )}
            </div>
          </>
        ) : (
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 transition-colors hover:border-black/25 hover:text-zinc-950"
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
  const [agentEngine, setAgentEngine] = useState<{ engine: string; model: string | null } | null>(null);
  const urgent = useFloorStore((s) => s.tables.filter((t) => t.status === "URGENT").length);
  const openTasks = useFloorStore((s) => s.staffTasks.filter((tk) => !tk.completed).length);

  // Command Center owns the floor engine; Analytics & Staff mirror or start cleanly.
  useEffect(() => {
    floorEngine.attachPassive();
    if (path === "/dashboard") {
      floorEngine.start();
      return;
    }
    const t = setTimeout(() => {
      if (!floorEngine.active && Date.now() - lastRemoteSnapshotAt() > 900) floorEngine.start();
    }, 900);
    return () => clearTimeout(t);
  }, [path]);

  useEffect(() => {
    fetch("/api/agent")
      .then((r) => r.json())
      .then(setAgentEngine)
      .catch(() => setAgentEngine({ engine: "local", model: null }));
  }, []);

  const staffBadge = urgent + openTasks;

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-zinc-900">
      <header className="sticky top-0 z-40 h-14 border-b border-black/[0.06] bg-white/95 backdrop-blur-md">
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
                    className={`relative flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:text-[13px] ${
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
            {agentEngine && (
              <span
                className="chip border border-black/[0.08] bg-white text-zinc-700"
                title={
                  agentEngine.engine !== "local"
                    ? `Live LLM tool-calling (${agentEngine.model})`
                    : "Deterministic multi-step reasoning engine"
                }
              >
                <Bot className="h-3 w-3 text-[#EA580C]" />
                {agentEngine.engine !== "local" ? agentEngine.model : "Local Reasoner"}
              </span>
            )}
            <span
              className="chip border border-emerald-600/20 bg-emerald-50 text-emerald-800"
              title="Edge CV runs 100% in-browser. No video frames or facial data ever leave the device."
            >
              <Lock className="h-3 w-3 text-emerald-600" />
              Privacy-by-Design
            </span>
          </div>

          <button
            className="btn-ghost !h-9 !w-9 !rounded-xl !p-0"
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

function ShellRouter({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const isLanding = path === "/";
  const isLogin = path === "/login";

  // Keep passive preview telemetry alive for the 3D Tour on the public landing page.
  useEffect(() => {
    if (!isLanding) return;
    floorEngine.attachPassive();
    const t = setTimeout(() => {
      if (!floorEngine.active && Date.now() - lastRemoteSnapshotAt() > 900) floorEngine.start();
    }, 900);
    return () => clearTimeout(t);
  }, [isLanding]);

  if (isLanding || isLogin) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] text-zinc-900">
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
