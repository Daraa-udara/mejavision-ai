"use client";

import dynamic from "next/dynamic";
import { Camera, Film, LayoutGrid, Upload } from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { useStore } from "@/lib/store";
import type { SourceMode } from "@/lib/types";
import KpiStrip from "@/components/KpiStrip";
import FloorTelemetry from "@/components/FloorTelemetry";
import AgentCopilotPanel from "@/components/AgentCopilotPanel";
import AuditLedger from "@/components/AuditLedger";
import SimulationBoard from "@/components/SimulationBoard";

// TensorFlow.js + canvas code is browser-only.
const VisionMonitor = dynamic(() => import("@/components/VisionMonitor"), {
  ssr: false,
  loading: () => <div className="grid aspect-video place-items-center rounded-lg border border-zinc-800 text-sm text-zinc-500">Loading vision engine…</div>,
});

const MODES: { id: SourceMode; label: string; icon: typeof Film; hint: string }[] = [
  { id: "demo", label: "Demo CCTV", icon: Film, hint: "Mode A · synthetic multi-table footage" },
  { id: "upload", label: "Upload CCTV", icon: Upload, hint: "Mode A · your .mp4/.webm" },
  { id: "webcam", label: "Live Camera", icon: Camera, hint: "Mode B · webcam / phone" },
  { id: "sim", label: "Floor Simulator", icon: LayoutGrid, hint: "Mode C · rush-hour A/B" },
];

export default function DashboardPage() {
  const source = useStore((s) => s.source);

  const switchMode = (m: SourceMode) => {
    if (m !== source) floorEngine.setSource(m);
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-3 p-3 md:p-4">
      <KpiStrip />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-3">
          <section className="panel p-3">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h1 className="panel-title mr-2">Vision Engine · Input mode</h1>
              {MODES.map(({ id, label, icon: Icon, hint }) => (
                <button
                  key={id}
                  title={hint}
                  onClick={() => switchMode(id)}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                    source === id ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200" : "border-zinc-800 bg-zinc-950/50 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
            {source === "sim" ? <SimulationBoard /> : <VisionMonitor key={source} mode={source} />}
          </section>
          <FloorTelemetry />
        </div>
        <div className="space-y-3">
          <AgentCopilotPanel />
          <AuditLedger />
        </div>
      </div>
    </div>
  );
}
