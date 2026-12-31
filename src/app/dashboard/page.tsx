"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import { Camera, Film, LayoutGrid, Loader2, X } from "lucide-react";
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

// The detector and canvas code are browser-only.
const VisionMonitor = dynamic(() => import("@/components/VisionMonitor"), {
  ssr: false,
  loading: () => (
    <div className="grid aspect-video place-items-center rounded-xl border border-black/10 bg-zinc-950 text-sm text-zinc-400">
      <span className="flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
        Loading the on-device vision AI…
      </span>
    </div>
  ),
});

// The camera demo comes first: it is what MejaVision is.
const MODES: { id: SourceMode; label: string; icon: typeof Film; hint: string }[] = [
  { id: "demo", label: "Café CCTV demo", icon: Film, hint: "A real café CCTV clip. The AI finds each table and tracks guests, food and cleaning." },
  { id: "webcam", label: "Your camera", icon: Camera, hint: "Point your webcam or phone at a table. Nothing is uploaded." },
  { id: "sim", label: "Rush simulator", icon: LayoutGrid, hint: "A 2-hour lunch rush played twice: with MejaVision alerts and without." },
];

type Detail = "ab" | "cashflow" | "audit";
const DETAIL_LABEL: Record<Detail, string> = { ab: "With vs. without AI", cashflow: "Spend check", audit: "Activity log" };

const INTRO_KEY = "mejavision-intro-dismissed";

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** What MejaVision is, and the three things to try, for someone seeing it for the first time. */
function StartHere({ onDismiss, onWatch }: { onDismiss: () => void; onWatch: () => void }) {
  const steps: { n: number; title: string; body: string; go: () => void }[] = [
    { n: 1, title: "Watch the AI read the tables", body: "The CCTV clip shows each table's status as the AI sees it.", go: onWatch },
    { n: 2, title: "See which table needs you", body: "Red means guests waited too long. Orange means the table needs cleaning.", go: () => scrollTo("tables-now") },
    { n: 3, title: "Ask the AI agent for a plan", body: "It checks every table and asks before doing anything that costs money.", go: () => scrollTo("ai-agent") },
  ];
  return (
    <section aria-label="Getting started" className="panel relative p-3.5 sm:p-4">
      <button onClick={onDismiss} aria-label="Hide getting started" className="absolute right-2.5 top-2.5 rounded-md p-1 text-zinc-400 hover:bg-black/5 hover:text-zinc-800">
        <X className="h-4 w-4" />
      </button>
      <p className="pr-8 text-sm text-zinc-700">
        <b className="text-zinc-900">MejaVision watches your dining room through the cameras you already have.</b> It tells staff which table needs them next and shows the
        money that saves. Detection runs on this device.
      </p>
      <ol className="mt-3 grid gap-2 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.n}>
            <button onClick={s.go} className="flex h-full w-full gap-2.5 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-2.5 text-left transition-colors hover:border-black/20 hover:bg-white">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#18181B] text-xs font-bold text-white">{s.n}</span>
              <span>
                <span className="block text-[13px] font-semibold text-zinc-900">{s.title}</span>
                <span className="block text-xs text-zinc-500">{s.body}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function DashboardPage() {
  const source = useFloorStore((s) => s.source);
  // Nothing picked yet: the first tab (the A/B result in the simulator).
  const [detail, setDetail] = useState<Detail | null>(null);
  // Hidden until the browser says whether it was dismissed (no flash for returning users).
  const [intro, setIntro] = useState(false);

  useEffect(() => {
    try {
      setIntro(localStorage.getItem(INTRO_KEY) !== "1");
    } catch {
      setIntro(true);
    }
  }, []);

  const switchMode = (m: SourceMode) => {
    if (m !== source) floorEngine.setSource(m);
  };

  const details: Detail[] = source === "sim" ? ["ab", "cashflow", "audit"] : ["cashflow", "audit"];
  const shownDetail = detail && details.includes(detail) ? detail : details[0];
  const mode = MODES.find((m) => m.id === source) ?? MODES[0];

  return (
    <div className="mx-auto max-w-[1600px] space-y-3.5 p-3.5 pb-12 md:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-zinc-900 sm:text-xl">Command Center</h1>
          <p className="text-[13px] text-zinc-500">Which table needs your staff right now, and what it costs when they get there late.</p>
        </div>
        <span className="chip border border-black/[0.08] bg-white text-zinc-700 shadow-xs">
          <span className={`h-2 w-2 rounded-full ${source === "sim" ? "bg-zinc-400" : "bg-[#10B981]"}`} />
          {source === "sim" ? "Simulated floor (not live)" : source === "demo" ? "Recorded café CCTV" : "Live camera"}
        </span>
      </div>

      {intro && (
        <StartHere
          onDismiss={() => {
            setIntro(false);
            try {
              localStorage.setItem(INTRO_KEY, "1");
            } catch {
              /* private mode: it just shows again next visit */
            }
          }}
          onWatch={() => {
            switchMode("demo");
            scrollTo("camera-ai");
          }}
        />
      )}

      <KpiStrip />
      <SlaAlerts compact />

      {/* Main row: what the camera (or simulator) sees, and every table's status */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_390px] lg:items-start xl:grid-cols-[minmax(0,1fr)_470px] 2xl:grid-cols-[minmax(0,1fr)_520px]">
        <section id="camera-ai" className="panel min-w-0 scroll-mt-16 p-3.5 sm:p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#EA580C]" />
              <h2 className="panel-title whitespace-nowrap">Camera AI</h2>
            </div>

            <div role="tablist" aria-label="Input" className="flex flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-[#F6F6F4] p-1">
              {MODES.map(({ id, label, icon: Icon, hint }) => {
                const active = source === id;
                return (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={active}
                    title={hint}
                    onClick={() => switchMode(id)}
                    className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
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
          <p className="-mt-1 mb-2.5 text-xs text-zinc-500">{mode.hint}</p>

          {source === "sim" ? <SimulationBoard /> : <VisionMonitor key={source} mode={source} />}
        </section>

        <div id="tables-now" className="scroll-mt-16">
          <FloorTelemetry layout="side" />
        </div>
      </div>

      {/* Below: the AI agent always in view; the deeper numbers one tab at a time */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_440px] xl:items-start">
        <div className="min-w-0 space-y-2">
          <div role="tablist" aria-label="Details" className="flex w-fit flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-white p-1 shadow-xs">
            {details.map((d) => {
              const active = shownDetail === d;
              return (
                <button
                  key={d}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setDetail(d)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                    active ? "bg-[#18181B] text-white" : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {DETAIL_LABEL[d]}
                </button>
              );
            })}
          </div>
          {shownDetail === "ab" && <SimulationAnalytics />}
          {shownDetail === "cashflow" && <CashflowSupervisorPanel />}
          {shownDetail === "audit" && <AuditLedger />}
        </div>

        <div id="ai-agent" className="scroll-mt-16">
          <AgentCopilotPanel />
        </div>
      </div>
    </div>
  );
}
