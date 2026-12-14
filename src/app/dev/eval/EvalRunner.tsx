"use client";

// Steps through the demo clip frame by frame (seek → detect → state machine),
// using the clip's own time as the clock, so every run of the same code
// gives the same score. ?fps=4 sets how many frames per clip-second are
// analysed (match the live loop's inf/s).

import { useEffect, useRef, useState } from "react";
import { DEMO_QUADS, DEMO_SRC, DEMO_ZONES, DEMO_ZONE_KEYS } from "@/lib/cafeCctv";
import { quadFromTableBox } from "@/lib/cv/zones";
import { cameraConfig, createTable, defaultConfig, stepTable } from "@/lib/stateMachine";
import { VisionPipeline, loadModel } from "@/lib/visionEngine";
import { loadTableClassifier, type TableClassifier } from "@/lib/tableClassifier";
import { loadPersonDetector, type PersonDetector } from "@/lib/personDetector";
import { CAFE_TRUTH, CLIP_END } from "@/lib/eval/cafeTruth";
import { scoreRun, type EventRecord, type FrameRecord, type ScoreReport } from "@/lib/eval/scorecard";
import type { CvObservation, FloorEventKind, TableState, TableStatus } from "@/lib/types";
import { CvEngine, type VerifyReason, type VerifyResult } from "@/lib/cv/cvEngine";
import { verifyTableEval } from "@/lib/cv/verifyClient";
import { CV_CONFIG, createCvState, stepCv, waitingMs, type CvTableState } from "@/lib/cv/cvStateMachine";
import { DEFAULT_LIVE_OPTIONS } from "@/lib/visionClasses";

declare global {
  interface Window {
    __evalReport?: ScoreReport & { fps: number; ms: number; model?: string; backend?: string };
    __evalProgress?: number;
    __evalCrops?: string[];
    __evalPersons?: { t: number; boxes: number[][] }[];
    __evalScenes?: { t: number; key: string; scene: number | null }[];
  }
}

function seek(v: HTMLVideoElement, t: number) {
  return new Promise<void>((res) => {
    const done = () => {
      v.removeEventListener("seeked", done);
      res();
    };
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}

export default function EvalRunner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [progress, setProgress] = useState("loading model…");
  const [report, setReport] = useState<(ScoreReport & { fps: number; ms: number; model?: string; backend?: string }) | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const qs = new URLSearchParams(location.search);
      const fps = Math.max(1, Math.min(10, Number(qs.get("fps")) || 4));
      // ?engine=cv scores the live camera engine (worker detector, tracker,
      // surface check, cv state machine) instead of the older pipeline.
      if (qs.get("engine") === "cv") {
        const r = await runCvEval(videoRef.current!, fps, qs, setProgress, () => cancelled);
        if (cancelled || !r) return;
        window.__evalReport = r;
        setReport(r);
        setProgress("done");
        return;
      }
      const { model } = await loadModel();
      // ?scene=0 scores the detector-only pipeline (no table-top classifier).
      let classifier: TableClassifier | null = null;
      if (qs.get("scene") !== "0") {
        setProgress("loading table classifier…");
        classifier = await loadTableClassifier();
      }
      // ?people=0 scores without the RT-DETR person detector.
      let detector: PersonDetector | null = null;
      if (qs.get("people") !== "0") {
        setProgress("loading person detector…");
        detector = await loadPersonDetector();
      }
      const v = videoRef.current!;
      if (v.readyState < 1) await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
      const cfg = cameraConfig(defaultConfig(15));
      let tables: TableState[] = DEMO_ZONES.map((roi, i) =>
        createTable(`T${i + 1}`, `Meja ${i + 1}`, roi.x + roi.w / 2 < 0.5 ? "A" : "B", roi, 0),
      );
      const keyOf = new Map(tables.map((t, i) => [t.id, DEMO_ZONE_KEYS[i]]));
      const pipe = new VisionPipeline(null, {
        getModel: () => model,
        getClassifier: () => classifier,
        getPersonDetector: () => detector,
        getTables: () => tables,
        onObservations: () => {},
        onStats: () => {},
      });
      pipe.fixedFps = fps;
      // How long one table-top classification takes live (ms); ?sceneMs= to override.
      pipe.sceneEveryMs = Number(qs.get("sceneMs")) || 800;
      // Same for one RT-DETR pass; ?peopleMs= to override.
      pipe.preciseEveryMs = Number(qs.get("peopleMs")) || 1200;
      const canvas = document.createElement("canvas");
      const frames: FrameRecord[] = [];
      const events: EventRecord[] = [];
      const scenes: { t: number; key: string; scene: number | null }[] = [];
      window.__evalScenes = scenes;
      const crops: string[] = [];
      const persons: { t: number; boxes: number[][] }[] = [];
      window.__evalPersons = persons;
      window.__evalCrops = crops;
      const started = performance.now();
      const end = Math.min(CLIP_END, v.duration - 0.05);
      for (let i = 0; i / fps <= end && !cancelled; i++) {
        const t = i / fps;
        await seek(v, t);
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        canvas.getContext("2d")!.drawImage(v, 0, 0);
        const before = new Map(pipe.scenes);
        const { obs, frameDets, still } = await pipe.step(canvas, tables, t * 1000);
        // ?persons=1: every person box with its "still" verdict, for offline checks.
        if (qs.get("persons"))
          persons.push({
            t,
            boxes: frameDets
              .filter((d) => d.label === "person")
              .map((d) => [d.x, d.y, d.w, d.h, d.score, still.has(d) ? 1 : 0].map((n) => Math.round(n * 1000) / 1000)),
          });
        for (const [id, sc] of pipe.scenes) {
          if (before.get(id) === sc) continue;
          scenes.push({ t, key: keyOf.get(id)!, scene: sc.score });
          // ?dump=1: keep the exact crops the classifier saw (first 20), for offline checks.
          if (qs.get("dump") && classifier && crops.length < 20) crops.push(classifier.canvas.toDataURL("image/png"));
        }
        if (qs.get("dump") && crops.length >= 20) break;
        tables = tables.map((tb) => {
          const r = stepTable(tb, obs[tb.id] ?? null, t * 1000, cfg);
          for (const e of r.events) events.push({ t, key: keyOf.get(tb.id)!, kind: e.kind });
          return r.table;
        });
        // ?debug=1: the tableware evidence each table got (which signal found the dish).
        if (qs.get("debug"))
          ((window as Window & { __evalOld?: unknown[] }).__evalOld ??= []).push({
            t,
            obs: Object.fromEntries(Object.entries(obs).map(([id, o]) => [keyOf.get(id), [o.tablewareLabels, Math.round((o.plateScore ?? 0) * 1000) / 1000, o.personCount]])),
          });
        frames.push({
          t,
          tables: tables.map((tb) => ({
            key: keyOf.get(tb.id)!,
            name: tb.name,
            status: tb.status,
            personCount: obs[tb.id]?.personPresent ? Math.max(1, obs[tb.id].personCount) : 0,
            tableware: !!obs[tb.id]?.tablewarePresent,
          })),
        });
        window.__evalProgress = t / end;
        setProgress(`${t.toFixed(1)} / ${end.toFixed(1)} s`);
      }
      if (cancelled) return;
      const r = { ...scoreRun(CAFE_TRUTH, frames, events, cfg), fps, ms: Math.round(performance.now() - started) };
      window.__evalReport = r;
      setReport(r);
      setProgress("done");
    })().catch((e) => setProgress(`error: ${String(e)}`));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main style={{ padding: 24, fontFamily: "system-ui", color: "#e5e7eb", background: "#0b0f17", minHeight: "100vh" }}>
      <h1 style={{ fontSize: 20, marginBottom: 8 }}>Demo clip accuracy scorecard</h1>
      <p style={{ opacity: 0.7, marginBottom: 16 }}>{progress}</p>
      <video ref={videoRef} src={DEMO_SRC} muted playsInline preload="auto" style={{ width: 424 }} />
      {report && (
        <>
          <p style={{ fontSize: 28, margin: "16px 0" }}>
            Overall {report.overall}% · seated {report.occupancy}% · food/drink {report.food}%
          </p>
          <p>
            False dirty: {report.falseDirty} · walk-aways: {report.falseWalkaways} · seated on empty tables:{" "}
            {report.falseSeated} · {report.frames} frames at {report.fps}/s · ±{report.toleranceS}s tolerance
          </p>
          <table style={{ marginTop: 16, borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Table", "Status", "Seated", "Food", "Expected", "AI", "Mistakes"].map((h) => (
                  <th key={h} style={{ textAlign: "left", padding: "4px 8px", borderBottom: "1px solid #334" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.tables.map((t) => (
                <tr key={t.key}>
                  <td style={{ padding: "4px 8px" }} title={t.note}>{t.name}</td>
                  <td style={{ padding: "4px 8px" }}>{t.status}%</td>
                  <td style={{ padding: "4px 8px" }}>{t.occupancy ?? "–"}%</td>
                  <td style={{ padding: "4px 8px" }}>{t.food ?? "–"}%</td>
                  <td style={{ padding: "4px 8px" }}>{t.expected}</td>
                  <td style={{ padding: "4px 8px" }}>{t.actual}</td>
                  <td style={{ padding: "4px 8px" }}>{t.mistakes.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}


/** Live-engine phase as the scorecard's table status. */
function cvStatus(cv: CvTableState, now: number, slaMs: number): TableStatus {
  const p = cv.phase === "AWAY_GRACE" ? (cv.awayFrom ?? "WAITING") : cv.phase;
  if (p === "WAITING") return waitingMs(cv, now) > slaMs ? "URGENT" : "WAITING";
  return p === "DINING" ? "DINING" : p === "NEEDS_CLEANING" ? "DIRTY" : "AVAILABLE";
}

async function runCvEval(
  v: HTMLVideoElement,
  fps: number,
  qs: URLSearchParams,
  setProgress: (s: string) => void,
  cancelled: () => boolean,
): Promise<(ScoreReport & { fps: number; ms: number; model?: string; backend?: string }) | null> {
  if (v.readyState < 1) await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
  const tier = qs.get("tier") === "lite" ? "lite" : "full";
  // ?ai=1: AI Dish Verify on, as live (needs a signed-in session and an API key; otherwise every call answers null).
  const ai = qs.get("ai") === "1";
  const settings = { ...DEFAULT_LIVE_OPTIONS, surface: qs.get("surface") !== "0", aiVerify: ai };
  // Every AI call of the run, for the cost / latency report (window.__evalAi).
  const aiLog: {
    t: number;
    table: string;
    reason: VerifyReason;
    far: boolean;
    refImage: boolean;
    ms: number;
    verdict: string | null;
    confidence?: number;
    evidence?: string;
    model?: string;
    cached?: boolean;
    attempts?: VerifyResult["attempts"];
  }[] = [];
  let clipT = 0;
  (window as Window & { __evalAi?: unknown }).__evalAi = aiLog;
  // ?zones=box: zones from the tables' upright boxes, as the live camera's auto-scan makes them.
  const quads = qs.get("zones") === "box" ? DEMO_ZONES.map(quadFromTableBox) : DEMO_QUADS;
  const zones = quads.map((quad, i) => ({ id: `T${i + 1}`, name: `Meja ${i + 1}`, quad, key: DEMO_ZONE_KEYS[i] }));
  const cv = new Map<string, CvTableState>(zones.map((z) => [z.id, createCvState(0)]));
  let obs: Record<string, CvObservation> = {};
  const engine = new CvEngine({
    video: v,
    tier: () => tier,
    // Table crops on D-FINE-L as live; ?crop=s: the small model only, ?crop=m: D-FINE-M.
    cropModel: () => (qs.get("crop") === "s" ? null : qs.get("crop") === "m" ? "m" : "l"),
    getTables: () => zones,
    getPhase: (id) => cv.get(id)?.phase,
    getSettings: () => settings,
    isUsable: () => true,
    getGain: () => 1,
    onObservations: (o) => (obs = o),
    onDiagnostics: (d) => d.progress && setProgress(d.progress),
    verify: ai
      ? async (q) => {
          const t0 = performance.now();
          const at = clipT;
          const r = await verifyTableEval(q);
          aiLog.push({
            t: at,
            table: q.tableId,
            reason: q.reason,
            far: q.far,
            refImage: q.reference !== null,
            ms: Math.round(performance.now() - t0),
            verdict: r?.verdict ?? null,
            confidence: r?.confidence,
            evidence: r?.evidence,
            model: r?.model,
            cached: r?.cached,
            attempts: r?.attempts,
          });
          return r;
        }
      : undefined,
  });
  const canvas = document.createElement("canvas");
  const frames: FrameRecord[] = [];
  const events: EventRecord[] = [];
  const started = performance.now();
  const end = Math.min(CLIP_END, v.duration - 0.05);
  const debug: unknown[] = [];
  (window as Window & { __evalCv?: unknown[] }).__evalCv = debug;
  const cfg = cameraConfig(defaultConfig(15));
  const slaMs = cfg.slaMs;
  const kindOf: Partial<Record<string, FloorEventKind>> = { SEATED: "SEATED", SERVED: "SERVED", CLEANED: "CLEANED" };
  try {
    for (let i = 0; i / fps <= end && !cancelled(); i++) {
      const t = i / fps;
      await seek(v, t);
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext("2d")!.drawImage(v, 0, 0);
      // ?scene=0: without the table-top classifier; ?sceneMs=: its pace (one table per 800 ms, as live).
      clipT = t;
      const raw = await engine.stepFrame(canvas, t * 1000, 2, qs.get("scene") === "0" ? null : Number(qs.get("sceneMs")) || 800);
      // A model that failed to download leaves the far weaker fallback detector: such a run says nothing about the engine.
      // ?fallback=1 scores it anyway, to measure the fallback path itself.
      if (i === 0 && engine.diag.fallback && qs.get("fallback") !== "1") throw new Error(`Detector fell back to ${engine.diag.model} (the D-FINE model did not load): this run is not scored.`);
      // Per-frame detail for offline analysis (?debug=1).
      if (qs.get("debug")) {
        const r3 = (n: number) => Math.round(n * 1000) / 1000;
        const tr = new Map(engine.tracker.tracks.map((x) => [x.id, x]));
        debug.push({
          t,
          people: engine.lastAssoc.map((a) => {
            const k = tr.get(a.trackId)!;
            return {
              id: a.trackId,
              box: [k.box.x, k.box.y, k.box.w, k.box.h].map(r3),
              aspect: r3(k.aspect),
              score: r3(k.score),
              speed: r3(k.speed),
              table: a.tableId,
              seated: a.seated,
              seat: a.seat ? [a.seat.score, a.seat.apron, a.seat.still, a.seat.chair, a.seat.framing].map(r3) : null,
              // Zone debounce (confirmed, pending, run), track bookkeeping.
              zone: [k.zone.zone, k.zone.pending, k.zone.run],
              dwell: a.dwellMs,
              coast: k.coasting,
              hits: k.hits,
              conf: r3(k.conf),
            };
          }),
          raw: raw.filter((d) => d.label !== "person").map((d) => [d.label, r3(d.score), r3(d.x), r3(d.y), r3(d.w), r3(d.h), d.stage]),
          obs: Object.fromEntries(Object.entries(obs).map(([id, o]) => [id, { s: o.seated, d: o.dish, u: o.utensils, sd: o.surfaceDirty, ss: r3(o.surfaceScore), l: o.labels }])),
          phase: Object.fromEntries([...cv].map(([id, c]) => [id, c.phase])),
          scene: Object.fromEntries([...engine.scenes].map(([id, x]) => [id, [Math.round(x.score * 1000) / 1000, x.t / 1000]])),
        });
      }
      for (const z of zones) {
        const o = obs[z.id];
        const r = stepCv(
          cv.get(z.id)!,
          o
            ? { seated: o.seated, arrivedAt: o.arrivedAgoMs != null ? t * 1000 - o.arrivedAgoMs : null, dish: o.dish, utensils: o.utensils, surfaceDirty: o.surfaceDirty, leaving: o.leaving, bootSettled: o.bootSettled, aiDish: o.aiDish }
            : { seated: 0, dish: false, utensils: 0, surfaceDirty: false },
          t * 1000,
          CV_CONFIG,
        );
        cv.set(z.id, r.state);
        for (const e of r.events) {
          const kind = e.kind === "LEFT" ? (e.walkaway ? "WALKAWAY" : "LEFT") : kindOf[e.kind];
          if (kind && !(e.kind === "SERVED" && e.boot)) events.push({ t, key: z.key, kind });
        }
      }
      frames.push({
        t,
        tables: zones.map((z) => ({
          key: z.key,
          name: z.name,
          status: cvStatus(cv.get(z.id)!, t * 1000, slaMs),
          personCount: obs[z.id]?.seated ?? 0,
          tableware: !!obs[z.id] && (obs[z.id].dish || obs[z.id].utensils > 0),
        })),
      });
      window.__evalProgress = t / end;
      setProgress(`${t.toFixed(1)} / ${end.toFixed(1)} s · ${engine.diag.model} · ${engine.diag.backend}`);
    }
  } finally {
    engine.dispose();
  }
  if (cancelled()) return null;
  return { ...scoreRun(CAFE_TRUTH, frames, events, cfg), fps, ms: Math.round(performance.now() - started), model: engine.diag.model, backend: engine.diag.backend };
}
