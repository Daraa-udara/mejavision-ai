"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight, Bot, Camera, Cpu, EyeOff, Hand, LayoutGrid, Lock, ScanSearch, ShieldCheck, Timer, TrendingDown, UserCheck, Wrench,
} from "lucide-react";
import { formatIdr, formatIdrShort, summarize } from "@/lib/economics";

const STATES = [
  { k: "AVAILABLE", c: "bg-emerald-400", t: "No guests, no tableware" },
  { k: "WAITING", c: "bg-amber-400", t: "Seated ≥1.5 s, no food yet" },
  { k: "URGENT", c: "bg-rose-500", t: "Waiting past the SLA" },
  { k: "DINING", c: "bg-cyan-400", t: "Food or plates detected" },
  { k: "DIRTY", c: "bg-purple-400", t: "Guests gone, plates remain" },
];

function RoiPreview() {
  const [tables, setTables] = useState(16);
  const [check, setCheck] = useState(85_000);
  const s = useMemo(() => summarize({ tables, avgCheckIdr: check }), [tables, check]);
  return (
    <div className="panel p-5">
      <div className="panel-title mb-4">Interactive ROI preview</div>
      <div className="space-y-4">
        <label className="block">
          <div className="mb-1 flex justify-between text-sm"><span className="text-zinc-400">Tables</span><span className="font-mono">{tables}</span></div>
          <input type="range" min={4} max={60} value={tables} onChange={(e) => setTables(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
        <label className="block">
          <div className="mb-1 flex justify-between text-sm"><span className="text-zinc-400">Average check per guest</span><span className="font-mono">{formatIdr(check)}</span></div>
          <input type="range" min={25_000} max={400_000} step={5_000} value={check} onChange={(e) => setCheck(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
      </div>
      <div className="mt-5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
        <div className="text-xs text-zinc-400">Projected monthly revenue uplift</div>
        <div className="font-mono text-3xl font-semibold text-emerald-300">{formatIdrShort(s.monthlyUplift)}</div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div><div className="text-zinc-500">Turns/table/day</div><div className="font-mono text-zinc-200">{s.manualTurnsPerTable.toFixed(1)} → {s.aiTurnsPerTable.toFixed(1)}</div></div>
          <div><div className="text-zinc-500">SLA</div><div className="font-mono text-zinc-200">{s.manualSla.toFixed(0)}% → {s.aiSla.toFixed(0)}%</div></div>
          <div><div className="text-zinc-500">Dirty min saved/day</div><div className="font-mono text-zinc-200">{Math.round(s.dirtyMinsSavedPerDay)}</div></div>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Modelled projection; assumptions are listed on the Analytics page.</p>
    </div>
  );
}

export default function Landing() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-20">
      {/* Hero */}
      <section className="grid items-center gap-10 py-14 md:grid-cols-[1.15fr_1fr] md:py-20">
        <div>
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
            <Bot className="h-3.5 w-3.5" />Agentic Era · Human-AI collaboration for F&amp;B
          </div>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight md:text-5xl">
            Every idle table is <span className="text-rose-400">lost revenue</span>.<br />
            MejaVision sees it, plans the fix, and <span className="text-emerald-400">asks you first</span>.
          </h1>
          <p className="mt-5 max-w-xl text-zinc-400">
            An autonomous floor &amp; revenue copilot for restaurant operators. Edge computer vision tracks every table&apos;s state from your existing CCTV, and an AI agent proposes staffing, kitchen and guest-recovery actions. Anything that costs money waits for your one-tap approval.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/dashboard" className="btn-primary !px-5 !py-2.5 text-base">Launch Live Command Center <ArrowRight className="h-4 w-4" /></Link>
            <Link href="/analytics" className="btn-ghost !px-5 !py-2.5 text-base">See the economics</Link>
          </div>
          <div className="mt-6 flex flex-wrap gap-4 text-xs text-zinc-500">
            <span className="flex items-center gap-1.5"><EyeOff className="h-3.5 w-3.5" />No facial recognition</span>
            <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />Video never leaves the browser</span>
            <span className="flex items-center gap-1.5"><Hand className="h-3.5 w-3.5" />Human approval on every high-stakes action</span>
          </div>
        </div>
        <RoiPreview />
      </section>

      {/* Problem */}
      <section className="grid gap-4 md:grid-cols-3">
        {[
          { icon: Timer, title: "Dirty tables sit idle", body: "At peak, a vacated table often waits 8-10 minutes before anyone resets it, while guests queue at the door." },
          { icon: TrendingDown, title: "Slow service → walk-aways", body: "Seated guests who wait too long for food leave, and you lose the whole check. Managers usually find out after it happens." },
          { icon: UserCheck, title: "Staffing is guesswork", body: "Overtime, zone coverage and comps are decided on gut feel, without live data or an audit trail." },
        ].map(({ icon: Icon, title, body }) => (
          <div key={title} className="panel p-5">
            <Icon className="mb-3 h-5 w-5 text-rose-400" />
            <div className="font-semibold">{title}</div>
            <p className="mt-1 text-sm text-zinc-400">{body}</p>
          </div>
        ))}
      </section>

      {/* Pipeline */}
      <section className="mt-16">
        <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
        <p className="mt-1 text-sm text-zinc-500">One table state machine fed by three input modes: CCTV upload / demo footage, a live phone or webcam, or the 2D floor simulator.</p>
        <div className="mt-6 grid gap-3 md:grid-cols-4">
          {[
            { icon: Camera, t: "1 · Edge vision", d: "COCO-SSD mobilenet_v2 in TensorFlow.js. A 2x2 HD tile auto-scan locks table zones; 6-8x per-table optical zoom finds cups, bowls and cutlery; a surface analyzer finds plates." },
            { icon: ScanSearch, t: "2 · State machine", d: "A 1.5 s dwell filter ignores passers-by, and a 5 s grace period covers restroom breaks. Wait, dining and dirty-idle timers run per table with SLA escalation." },
            { icon: Wrench, t: "3 · Agent + tools", d: "The agent decomposes your goal, reads telemetry and the roster/POS, then calls tools: kitchen priority, staff reassignment, recovery vouchers, floor policy." },
            { icon: ShieldCheck, t: "4 · HITL gate", d: "Payroll, voucher and policy actions pause for approval, showing the cost vs. revenue protected. Approved actions go into a hash-chained audit trail." },
          ].map(({ icon: Icon, t, d }) => (
            <div key={t} className="panel p-4">
              <Icon className="mb-2 h-5 w-5 text-emerald-400" />
              <div className="text-sm font-semibold">{t}</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">{d}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {STATES.map((s) => (
            <div key={s.k} className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs">
              <span className={`h-2.5 w-2.5 rounded-full ${s.c}`} /><span className="font-semibold">{s.k}</span><span className="text-zinc-500">{s.t}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Privacy */}
      <section className="mt-16 grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Privacy by design</h2>
          <ul className="mt-4 space-y-3 text-sm text-zinc-400">
            <li className="flex gap-2"><Cpu className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />Every frame is decoded and analysed inside the browser tab (WebGL). Uploaded clips become local <code className="text-zinc-300">blob:</code> URLs and are never sent anywhere.</li>
            <li className="flex gap-2"><EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />Only object classes are used: person, cup, bowl and so on. No faces, no identities, no re-identification across frames.</li>
            <li className="flex gap-2"><Bot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />The agent receives only table states, timers and counts. It never sees pixels.</li>
          </ul>
        </div>
        <div className="panel p-5 font-mono text-xs leading-6 text-zinc-400">
          <div className="text-zinc-500">{"// data that leaves the device"}</div>
          <div><span className="text-cyan-300">{"{"}</span> table: <span className="text-amber-300">&quot;Meja 3&quot;</span>, status: <span className="text-amber-300">&quot;URGENT&quot;</span>,</div>
          <div className="pl-4">wait_sec: <span className="text-emerald-300">31</span>, guests: <span className="text-emerald-300">3</span> <span className="text-cyan-300">{"}"}</span></div>
          <div className="mt-3 text-zinc-500">{"// data that never does"}</div>
          <div className="text-rose-300/80 line-through">video frames · faces · audio · images</div>
        </div>
      </section>

      {/* Modes CTA */}
      <section className="mt-16 panel flex flex-col items-start gap-4 p-6 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="text-lg font-semibold">Try it now, no setup needed</div>
          <p className="text-sm text-zinc-400">Load the demo restaurant CCTV, point your phone camera at a table, or run a 10x rush hour with and without AI side by side.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/dashboard" className="btn-primary"><LayoutGrid className="h-4 w-4" />Open Command Center</Link>
          <Link href="/staff" className="btn-ghost">Staff view</Link>
        </div>
      </section>
    </div>
  );
}
