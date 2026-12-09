"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, BarChart3, Bot, Eye, Settings2, Smartphone, LayoutDashboard } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { lastRemoteSnapshotAt, useStore } from "@/lib/store";
import SettingsModal from "./SettingsModal";

const LINKS = [
  { href: "/", label: "Overview", icon: Eye },
  { href: "/dashboard", label: "Command Center", icon: LayoutDashboard },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/staff", label: "Staff", icon: Smartphone },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [agentEngine, setAgentEngine] = useState<{ engine: string; model: string | null } | null>(null);
  const source = useStore((s) => s.source);
  const urgent = useStore((s) => s.tables.filter((t) => t.status === "URGENT").length);

  // Engine bootstrap: the Command Center always owns the floor engine; other
  // pages mirror an existing engine tab, or start one if none answers.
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

  const isStaff = path === "/staff";

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.07),transparent_55%)]">
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-4 px-4">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-emerald-500/15 ring-1 ring-emerald-500/40">
              <Activity className="h-4 w-4 text-emerald-400" />
            </span>
            <span className={isStaff ? "hidden sm:inline" : ""}>
              Meja<span className="text-emerald-400">Vision</span> AI
            </span>
          </Link>
          <nav className="flex flex-1 items-center gap-1 overflow-x-auto">
            {LINKS.map(({ href, label, icon: Icon }) => {
              const active = path === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors ${
                    active ? "bg-zinc-800 text-zinc-50" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="hidden md:inline">{label}</span>
                  {href === "/staff" && urgent > 0 && (
                    <span className="rounded bg-rose-500 px-1 text-[10px] font-bold text-white">{urgent}</span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="hidden items-center gap-2 lg:flex">
            <span className="chip bg-zinc-800 text-zinc-300">Input · {source}</span>
            <span
              className={`chip ${agentEngine?.engine === "claude" ? "bg-cyan-500/15 text-cyan-300" : "bg-amber-500/15 text-amber-300"}`}
              title={agentEngine?.engine === "claude" ? `Claude tool-calling (${agentEngine.model})` : "Deterministic local planner (no API key set)"}
            >
              <Bot className="h-3 w-3" />
              {agentEngine ? (agentEngine.engine === "claude" ? agentEngine.model : "Local planner") : "…"}
            </span>
          </div>
          <button className="btn-ghost !px-2" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <Settings2 className="h-4 w-4" />
          </button>
        </div>
      </header>
      <main>{children}</main>
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
