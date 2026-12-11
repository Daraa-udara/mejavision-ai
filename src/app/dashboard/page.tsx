"use client";

import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import { Camera, Film, LayoutGrid, Loader2 } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { useFloorStore } from "@/store/useFloorStore";
import type { SourceMode } from "@/lib/types";
import KpiStrip from "@/components/KpiStrip";
import SlaAlerts from "@/components/SlaAlerts";
import FloorTelemetry from "@/components/FloorTelemetry";
import CashflowSupervisorPanel from "@/components/CashflowSupervisorPanel";
import AgentCopilotPanel from "@/components/AgentCopilotPanel";
import AuditLedger from "@/components/AuditLedger";
import SimulationBoard, { SimulationAnalytics } from "@/components/SimulationBoard";

// TensorFlow.js + canvas code is browser-only.
const VisionMonitor = dynamic(() => import("@/components/VisionMonitor"), {
  ssr: false,
  loading: () => (
    <div className="grid aspect-video place-items-center rounded-xl border border-black/10 bg-zinc-950 text-sm text-zinc-400">
      <span className="flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
        Loading TensorFlow.js vision engine…
      </span>
    </div>
  ),
});

const MODES: { id: SourceMode; label: string; icon: typeof Film; hint: string }[] = [
  { id: "sim", label: "2D Rush Simulator", icon: LayoutGrid, hint: "Mode 1 · Interactive rush-hour A/B" },
  { id: "demo", label: "Demo CCTV", icon: Film, hint: "Mode 2 · 35-s real café CCTV clip" },
  { id: "webcam", label: "Live Camera", icon: Camera, hint: "Mode 3 · Webcam / rear phone camera" },
];

export default function DashboardPage() {
  const source = useFloorStore((s) => s.source);

  const switchMode = (m: SourceMode) => {
    if (m !== source) floorEngine.setSource(m);
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-3.5 p-3.5 pb-12 md:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-base font-bold tracking-tight text-zinc-900 sm:text-lg">
            Live Operations Command Center
          </h1>
          <p className="text-[11px] text-zinc-500">
            Edge Computer Vision · AI Cashflow Supervisor · Autonomous Agentic HITL Copilot
          </p>
        </div>
        <span className="chip border border-black/[0.08] bg-white text-zinc-700 shadow-xs">
          <span className="h-2 w-2 rounded-full bg-[#10B981]" />
          {source === "sim" ? "Simulated Live Telemetry" : source === "demo" ? "Demo CCTV · Recorded Café Clip" : `Live Edge Input · ${source.toUpperCase()}`}
        </span>
      </div>

      <KpiStrip />
      <SlaAlerts compact />

      {/* Primary Operations Row: 2D Simulation / Edge Vision side-by-side with Live Floor Telemetry */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_470px] 2xl:grid-cols-[minmax(0,1fr)_520px]">
        <section className="panel min-w-0 p-3.5 sm:p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#EA580C]" />
              <h2 className="panel-title whitespace-nowrap !text-zinc-700">Edge Vision Engine</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-[#F6F6F4] p-1">
              {MODES.map(({ id, label, icon: Icon, hint }) => {
                const active = source === id;
                return (
                  <button
                    key={id}
                    title={hint}
                    onClick={() => switchMode(id)}
                    className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active ? "text-white" : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="vision-mode-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-[#18181B] shadow-sm"
                      />
                    )}
                    <Icon className={`relative z-10 h-3.5 w-3.5 ${active ? "text-white" : "text-zinc-500"}`} />
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {source === "sim" ? <SimulationBoard /> : <VisionMonitor key={source} mode={source} />}
        </section>

        <FloorTelemetry layout="side" />
      </div>

      {/* Secondary Row: Rush A/B Analytics & Cashflow Supervisor (left) + Agent Copilot & Audit Ledger (right) */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-4">
          {source === "sim" && <SimulationAnalytics />}
          <CashflowSupervisorPanel />
        </div>

        <div className="space-y-4">
          <AgentCopilotPanel />
          <AuditLedger />
        </div>
      </div>
    </div>
  );
}
