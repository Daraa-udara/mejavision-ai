"use client";

// Steps through the demo clip frame by frame (seek → detect → state machine),
// using the clip's own time as the clock, so every run of the same code
// gives the same score. ?fps=4 sets how many frames per clip-second are
// analysed (match the live loop's inf/s).

import { useEffect, useRef, useState } from "react";
import { DEMO_SRC, DEMO_ZONES, DEMO_ZONE_KEYS } from "@/lib/cafeCctv";
import { cameraConfig, createTable, defaultConfig, stepTable } from "@/lib/stateMachine";
import { VisionPipeline, loadModel } from "@/lib/visionEngine";
import { loadTableClassifier, type TableClassifier } from "@/lib/tableClassifier";
import { loadPersonDetector, type PersonDetector } from "@/lib/personDetector";
import { CAFE_TRUTH, CLIP_END } from "@/lib/eval/cafeTruth";
import { scoreRun, type EventRecord, type FrameRecord, type ScoreReport } from "@/lib/eval/scorecard";
import type { TableState } from "@/lib/types";

declare global {
  interface Window {
    __evalReport?: ScoreReport & { fps: number; ms: number };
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
  const [report, setReport] = useState<(ScoreReport & { fps: number; ms: number }) | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const qs = new URLSearchParams(location.search);
      const fps = Math.max(1, Math.min(10, Number(qs.get("fps")) || 4));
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
