"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Compass,
  LayoutDashboard,
  Lock,
  Settings2,
  Smartphone,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { lastRemoteSnapshotAt, useFloorStore } from "@/store/useFloorStore";
import SettingsModal from "./SettingsModal";

const LINKS = [
  { href: "/", label: "3D Tour", icon: Compass },
  { href: "/dashboard", label: "Command Center", icon: LayoutDashboard },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/staff", label: "Staff View", icon: Smartphone },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [agentEngine, setAgentEngine] = useState<{ engine: string; model: string | null } | null>(null);
  const urgent = useFloorStore((s) => s.tables.filter((t) => t.status === "URGENT").length);
  const openTasks = useFloorStore((s) => s.staffTasks.filter((tk) => !tk.completed).length);

  // Engine bootstrap: Command Center owns the floor engine; other routes mirror or start cleanly.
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

  const isTour = path === "/";
  const staffBadge = urgent + openTasks;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`min-h-screen bg-[#F6F6F4] text-zinc-900 ${isTour ? "h-[100dvh] overflow-hidden" : ""}`}>
        {/* Slim Architectural Navbar (h-14, crisp bg-white/95 border-b border-black/5) */}
        <header
          className={`${
            isTour ? "fixed inset-x-0 top-0" : "sticky top-0"
          } z-40 h-14 border-b border-black/[0.06] bg-white/95`}
        >
          <div className="mx-auto flex h-full max-w-[1600px] items-center gap-3 px-4">
            <Link
              href="/"
              className="group flex shrink-0 items-center gap-2.5 font-display text-[15px] font-bold tracking-tight text-zinc-900"
            >
              <span className="relative grid h-8 w-8 place-items-center rounded-xl bg-[#18181B] text-white shadow-sm transition-transform duration-200 group-hover:scale-105">
                <Activity className="h-4 w-4 text-white" />
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#EA580C] ring-2 ring-white" />
              </span>
              <span className={path === "/staff" ? "hidden sm:inline" : ""}>
                Meja<span className="text-[#EA580C]">Vision</span>{" "}
                <span className="font-medium text-zinc-500">AI</span>
              </span>
            </Link>

            <nav aria-label="Primary" className="flex flex-1 items-center gap-1 overflow-x-auto">
              <div className="inline-flex items-center gap-1 rounded-xl border border-black/[0.06] bg-black/[0.03] p-1">
                {LINKS.map(({ href, label, icon: Icon }) => {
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
              {!isTour && agentEngine && (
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
          </div>
        </header>

        <main className={isTour ? "h-[100dvh] w-full overflow-hidden" : "relative z-10"}>
          {children}
        </main>

        <AnimatePresence>
          {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
