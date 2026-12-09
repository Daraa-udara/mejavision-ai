"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  LayoutGrid,
  Loader2,
  MousePointer2,
  Plus,
  RefreshCcw,
  ScanSearch,
  ShieldCheck,
  SwitchCamera,
  Trash2,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { getState, setState, useStore } from "@/lib/store";
import { loadTableClassifier, type TableClassifier } from "@/lib/tableClassifier";
import { loadPersonDetector, type PersonDetector } from "@/lib/personDetector";
import { DEMO_H, DEMO_SRC, DEMO_W, DEMO_ZONES } from "@/lib/cafeCctv";
import { VisionPipeline, autoScanTables, expand, loadModel } from "@/lib/visionEngine";
import { STATUS_META } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import type { FloorEvent, ROI, TableState } from "@/lib/types";

type ModelLoad = "idle" | "loading" | "ready" | "error";
type CocoModel = import("@tensorflow-models/coco-ssd").ObjectDetection;
type Mode = "demo" | "webcam";

/** Where the video's pixels actually land inside the element (handles any letterbox). */
function contentRect(video: HTMLVideoElement, el: DOMRect) {
  const vw = video.videoWidth || DEMO_W,
    vh = video.videoHeight || DEMO_H;
  const s = Math.min(el.width / vw, el.height / vh);
  const w = vw * s,
    h = vh * s;
  return { x: (el.width - w) / 2, y: (el.height - h) / 2, w, h };
}

type Drag =
  | { kind: "move"; id: string; start: { x: number; y: number }; roi: ROI }
  | { kind: "resize"; id: string; start: { x: number; y: number }; roi: ROI }
  | { kind: "draw"; start: { x: number; y: number }; cur: { x: number; y: number } };

export default function VisionMonitor({ mode }: { mode: Mode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef<CocoModel | null>(null);
  // The two accuracy models (person detector + table-top classifier) load in
  // the background after COCO-SSD; until then, or if a download fails, the
  // pipeline simply runs without them.
  const classifierRef = useRef<TableClassifier | null>(null);
  const detectorRef = useRef<PersonDetector | null>(null);
  const [extras, setExtras] = useState<{ people: ModelLoad; scene: ModelLoad }>({ people: "idle", scene: "idle" });
  const pipelineRef = useRef<VisionPipeline | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const selectedRef = useRef<string | null>(null);

  const [aspect, setAspect] = useState(16 / 9);
  const [hasVideo, setHasVideo] = useState(false);
  const [scan, setScan] = useState<{ p: number; label: string } | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [instant, setInstant] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [showBoxes, setShowBoxes] = useState(true);
  const [clip, setClip] = useState({ t: 0, dur: 0, replay: 1 });
  const [needsPlay, setNeedsPlay] = useState(false);
  const replayRef = useRef(1);
  const showBoxesRef = useRef(true);
  showBoxesRef.current = showBoxes;
  const vision = useStore((s) => s.vision);
  const tableCount = useStore((s) => s.tables.length);
  const tables = useStore((s) => s.tables);
  const clock = useStore((s) => s.clock);

  selectedRef.current = selected;

  // ---- model -------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    if (modelRef.current) return;
    setState((s) => ({ vision: { ...s.vision, modelStatus: "loading", error: null } }), false);
    loadModel()
      .then(({ model, backend }) => {
        if (cancelled) return;
        modelRef.current = model;
        setState((s) => ({ vision: { ...s.vision, modelStatus: "ready", backend } }), false);
        setExtras({ people: "loading", scene: "loading" });
        loadPersonDetector()
          .then((d) => {
            detectorRef.current = d;
            if (!cancelled) setExtras((x) => ({ ...x, people: "ready" }));
          })
          .catch((err) => {
            console.warn("[vision] person detector unavailable:", err);
            if (!cancelled) setExtras((x) => ({ ...x, people: "error" }));
          });
        loadTableClassifier()
          .then((c) => {
            classifierRef.current = c;
            if (!cancelled) setExtras((x) => ({ ...x, scene: "ready" }));
          })
          .catch((err) => {
            console.warn("[vision] table classifier unavailable:", err);
            if (!cancelled) setExtras((x) => ({ ...x, scene: "error" }));
          });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setState(
          (s) => ({
            vision: {
              ...s.vision,
              modelStatus: "error",
              error: e instanceof Error ? e.message : String(e),
            },
          }),
          false,
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- pipeline lifecycle -----------------------------------------------------
  const startPipeline = useCallback(() => {
    const video = videoRef.current;
    if (!video || pipelineRef.current) return;
    let lastStats = 0;
    const p = new VisionPipeline(video, {
      getModel: () => modelRef.current,
      getClassifier: () => classifierRef.current,
      getPersonDetector: () => detectorRef.current,
      getTables: () => getState().tables,
      // Do not judge tables while the person detector is still loading: an
      // occupied table with a cup would read as "abandoned, dirty".
      onObservations: (obs) => {
        if (getState().vision.modelStatus === "loading") return;
        floorEngine.setVisionObservations(obs);
      },
      onStats: (st) => {
        const now = performance.now();
        if (now - lastStats < 400) return;
        lastStats = now;
        setState((s) => ({ vision: { ...s.vision, ...st } }), false);
      },
      // The demo clip loops. The pipeline sees the jump on the exact frame and
      // drops its evidence; the tables start fresh too, otherwise the end of
      // the clip (an empty seat, a glass left behind) would carry over onto
      // guests who are sitting there again.
      onSceneJump: () => {
        const replay = ++replayRef.current;
        floorEngine.resetTableStates(`demo clip replay ${replay}: tables start fresh`);
        setClip((c) => ({ ...c, replay }));
      },
    });
    pipelineRef.current = p;
    p.start();
  }, []);

  const stopPipeline = () => {
    pipelineRef.current?.stop();
    pipelineRef.current = null;
  };

  const runAutoScan = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    stopPipeline();
    setScan({ p: 0, label: "Waiting for model…" });
    let model = modelRef.current;
    if (!model) {
      try {
        model = (await loadModel()).model;
        modelRef.current = model;
      } catch {
        model = null; // manual zones still work
      }
    }
    const res = await autoScanTables(model, video, {
      frames: 4,
      onProgress: (p, label) => setScan({ p, label }),
    });
    if (res.zones.length) floorEngine.setZones(res.zones, `auto-scan: ${res.passes} inference passes`);
    const kept = getState().tables.length;
    setScan(
      res.zones.length
        ? null
        : { p: 1, label: kept ? `No tables detected with confidence — kept your ${kept} current zones` : "No tables found — draw zones with + Add Table Zone" },
    );
    if (!res.zones.length) setTimeout(() => setScan(null), 3500);
    startPipeline();
  }, [startPipeline]);

  const onVideoReady = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    setAspect(v.videoWidth / v.videoHeight);
    setHasVideo(true);
    if (getState().tables.length === 0 && !instant) {
      if (mode === "demo") {
        floorEngine.setZones(DEMO_ZONES, "café camera calibration (fixed mount)");
        startPipeline();
      } else void runAutoScan();
    } else startPipeline();
  }, [runAutoScan, startPipeline, instant, mode]);

  const applyCalibratedZones = () => {
    floorEngine.setZones(DEMO_ZONES, "café camera calibration (fixed mount)");
    setSelected(null);
  };

  // ---- sources --------------------------------------------------------------
  const teardownSource = () => {
    stopPipeline();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      v.load();
    }
    setHasVideo(false);
  };

  const playDemo = () => {
    const v = videoRef.current;
    if (!v) return;
    v.play()
      .then(() => setNeedsPlay(false))
      // Autoplay blocked (e.g. iPhone Low Power Mode): ask for one tap
      // instead of analysing a frozen first frame.
      .catch(() => setNeedsPlay(true));
  };

  const loadDemo = useCallback(() => {
    teardownSource();
    setCamError(null);
    setNeedsPlay(false);
    replayRef.current = 1;
    setClip({ t: 0, dur: 0, replay: 1 });
    // Reloading restarts the clip at 0:00: the tables start fresh with it.
    if (getState().tables.length) floorEngine.resetTableStates("café CCTV reloaded: tables start fresh");
    const v = videoRef.current!;
    v.loop = true;
    v.src = DEMO_SRC;
    playDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clip clock for the chip on the video.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || mode !== "demo") return;
    let lastUi = -1;
    const onTime = () => {
      const t = v.currentTime;
      if (Math.abs(t - lastUi) >= 0.25) {
        lastUi = t;
        setClip((c) => ({ ...c, t, dur: v.duration || c.dur }));
      }
    };
    v.addEventListener("timeupdate", onTime);
    return () => v.removeEventListener("timeupdate", onTime);
  }, [mode]);

  const startCamera = useCallback(async (face: "environment" | "user") => {
    teardownSource();
    setCamError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Camera API unavailable (needs HTTPS or localhost).");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
    } catch (e) {
      setCamError(e instanceof Error ? e.message : "Camera permission denied");
    }
  }, []);

  useEffect(() => {
    if (mode === "demo") loadDemo();
    return () => teardownSource();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const toggleInstant = (on: boolean) => {
    setInstant(on);
    if (on) floorEngine.setZones([{ x: 0.04, y: 0.04, w: 0.92, h: 0.92 }], "instant point-and-detect mode");
    else floorEngine.setZones([], "tripod zone mode");
  };

  // ---- overlay canvas sizing ------------------------------------------------
  useEffect(() => {
    const stage = stageRef.current,
      canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // ---- 60fps overlay render loop (independent of inference) ----------------
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current,
        video = videoRef.current;
      if (!canvas || !video) return;
      const ctx = canvas.getContext("2d")!;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cr = contentRect(video, new DOMRect(0, 0, canvas.width / dpr, canvas.height / dpr));
      const X = (x: number) => cr.x + x * cr.w;
      const Y = (y: number) => cr.y + y * cr.h;
      const s = getState();
      const sel = selectedRef.current;
      const pipe = pipelineRef.current;

      // detections: only the evidence the state machine used. No text on the
      // picture (the panel below lists it); a line links each guest to the
      // table they are counted at.
      if (pipe && showBoxesRef.current) {
        const byId = new Map(s.tables.map((t) => [t.id, t]));
        for (const d of pipe.detections) {
          ctx.save();
          if (d.label === "person") {
            const table = d.tableId ? byId.get(d.tableId) : undefined;
            if (table) {
              const ux = X(d.x + d.w / 2), uy = Y(d.y + d.h * 0.25);
              const tx = X(table.roi.x + table.roi.w / 2), ty = Y(table.roi.y + table.roi.h / 2);
              ctx.strokeStyle = "rgba(250,204,21,0.45)";
              ctx.lineWidth = 1;
              ctx.strokeRect(X(d.x), Y(d.y), d.w * cr.w, d.h * cr.h);
              ctx.strokeStyle = "#facc15";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(ux, uy);
              ctx.lineTo(tx, ty);
              ctx.stroke();
              ctx.fillStyle = "#facc15";
              ctx.beginPath();
              ctx.arc(ux, uy, 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = "#06080d";
              ctx.lineWidth = 1;
              ctx.stroke();
            } else {
              ctx.strokeStyle = "rgba(228,228,231,0.55)";
              ctx.lineWidth = 1;
              ctx.setLineDash([4, 3]);
              ctx.strokeRect(X(d.x), Y(d.y), d.w * cr.w, d.h * cr.h);
            }
          } else {
            ctx.strokeStyle = "#f472b6";
            ctx.lineWidth = 2;
            ctx.strokeRect(X(d.x), Y(d.y), d.w * cr.w, d.h * cr.h);
          }
          ctx.restore();
        }
      }

      // table zones
      for (const t of s.tables) {
        const m = STATUS_META[t.status];
        const x = X(t.roi.x),
          y = Y(t.roi.y),
          w = t.roi.w * cr.w,
          h = t.roi.h * cr.h;
        ctx.fillStyle = m.hex + "22";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = m.hex;
        ctx.lineWidth = t.id === sel ? 3 : 2;
        ctx.strokeRect(x, y, w, h);
        if (t.id === sel) {
          const p = expand(t.roi, 0.35);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = m.hex + "99";
          ctx.lineWidth = 1;
          ctx.strokeRect(X(p.x), Y(p.y), p.w * cr.w, p.h * cr.h);
          ctx.setLineDash([]);
          ctx.fillStyle = "#fafafa";
          ctx.fillRect(x + w - 6, y + h - 6, 12, 12);
        }
        // plate circle from the surface analyzer
        const z = pipe?.zooms.get(t.id);
        if (showBoxesRef.current && z?.plate.circle && t.lastObs?.tablewareLabels.includes("plate")) {
          const c = z.plate.circle;
          ctx.strokeStyle = "rgba(255,255,255,0.8)";
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(x + w * (0.2 + 0.6 * c.cx), y + h * (0.2 + 0.6 * c.cy), c.r * Math.min(w, h) * 0.6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // Compact tag: table number + status + timer. Details live in the panel below.
        const num = t.name.replace(/\D/g, "") || t.name;
        // Narrow screens (phones): number only, in the status colour, so tags do not overlap.
        const label = cr.w < 640 ? num : `${num} · ${m.label.toUpperCase()} ${formatClock(activeTimerMs(t, s.clock))}`;
        ctx.font = "700 11px ui-sans-serif, system-ui";
        const tw = ctx.measureText(label).width + 10;
        const lx = Math.min(Math.max(cr.x, x), cr.x + cr.w - tw);
        const ly = y - 17 >= cr.y ? y - 17 : y + 1; // keep the tag inside the picture
        ctx.fillStyle = m.hex;
        ctx.fillRect(lx, ly, tw, 17);
        ctx.fillStyle = "#06080d";
        ctx.fillText(label, lx + 5, ly + 12);
      }

      const d = dragRef.current;
      if (d?.kind === "draw") {
        ctx.strokeStyle = "#34d399";
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(
          X(Math.min(d.start.x, d.cur.x)),
          Y(Math.min(d.start.y, d.cur.y)),
          Math.abs(d.cur.x - d.start.x) * cr.w,
          Math.abs(d.cur.y - d.start.y) * cr.h,
        );
        ctx.setLineDash([]);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---- ROI editor ------------------------------------------------------------
  const toNorm = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!,
      video = videoRef.current!;
    const r = canvas.getBoundingClientRect();
    const cr = contentRect(video, new DOMRect(0, 0, r.width, r.height));
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left - cr.x) / cr.w)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top - cr.y) / cr.h)),
      px: cr.w,
      py: cr.h,
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!hasVideo) return;
    const p = toNorm(e);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (drawMode) {
      dragRef.current = { kind: "draw", start: p, cur: p };
      return;
    }
    const tables = getState().tables;
    const handleTol = { x: 10 / p.px, y: 10 / p.py };
    for (const t of [...tables].reverse()) {
      const bx = t.roi.x + t.roi.w,
        by = t.roi.y + t.roi.h;
      if (Math.abs(p.x - bx) < handleTol.x && Math.abs(p.y - by) < handleTol.y) {
        setSelected(t.id);
        dragRef.current = { kind: "resize", id: t.id, start: p, roi: t.roi };
        return;
      }
      if (p.x >= t.roi.x && p.x <= bx && p.y >= t.roi.y && p.y <= by) {
        setSelected(t.id);
        dragRef.current = { kind: "move", id: t.id, start: p, roi: t.roi };
        return;
      }
    }
    setSelected(null);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toNorm(e);
    if (d.kind === "draw") d.cur = p;
    else if (d.kind === "move") {
      const nx = Math.min(1 - d.roi.w, Math.max(0, d.roi.x + p.x - d.start.x));
      const ny = Math.min(1 - d.roi.h, Math.max(0, d.roi.y + p.y - d.start.y));
      floorEngine.updateZone(d.id, { ...d.roi, x: nx, y: ny });
    } else {
      floorEngine.updateZone(d.id, {
        ...d.roi,
        w: Math.min(1 - d.roi.x, Math.max(0.03, d.roi.w + p.x - d.start.x)),
        h: Math.min(1 - d.roi.y, Math.max(0.03, d.roi.h + p.y - d.start.y)),
      });
    }
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.kind === "draw") {
      const roi = {
        x: Math.min(d.start.x, d.cur.x),
        y: Math.min(d.start.y, d.cur.y),
        w: Math.abs(d.cur.x - d.start.x),
        h: Math.abs(d.cur.y - d.start.y),
      };
      if (roi.w > 0.02 && roi.h > 0.02) floorEngine.addZone(roi);
      setDrawMode(false);
    }
  };

  const statusChip =
    vision.modelStatus === "ready" ? (
      <span className="chip border border-emerald-300 bg-emerald-50 text-emerald-800">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
        COCO-SSD · {vision.backend}
        {extras.people === "ready" && " + RT-DETR"}
        {extras.scene === "ready" && " + SigLIP2"}
        {(extras.people === "loading" || extras.scene === "loading") && (
          <span className="inline-flex items-center gap-1 text-emerald-700/80" title="More accurate person detector and table-top classifier (84 MB, loaded once)">
            <Loader2 className="h-3 w-3 animate-spin" />
            accuracy models
          </span>
        )}
      </span>
    ) : vision.modelStatus === "loading" ? (
      <span className="chip border border-amber-300 bg-amber-50 text-amber-800">
        <Loader2 className="h-3 w-3 animate-spin" />
        Loading model
      </span>
    ) : vision.modelStatus === "error" ? (
      <span className="chip border border-red-300 bg-red-50 text-red-800" title={vision.error ?? ""}>
        Model offline · analyzer-only
      </span>
    ) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {mode === "demo" && (
          <button className="btn-ghost !py-1.5 text-xs sm:text-sm" onClick={loadDemo}>
            <Film className="h-4 w-4 text-emerald-300" />
            Reload Café CCTV
          </button>
        )}
        {mode === "webcam" && (
          <>
            {hasVideo ? (
              <button className="btn-ghost !py-1.5 text-xs sm:text-sm" onClick={teardownSource}>
                <CameraOff className="h-4 w-4 text-rose-300" />
                Stop
              </button>
            ) : (
              <button className="btn-primary !py-1.5 text-xs sm:text-sm" onClick={() => void startCamera(facing)}>
                <Camera className="h-4 w-4" />
                Start camera
              </button>
            )}
            <button
              className="btn-ghost !py-1.5 text-xs sm:text-sm"
              onClick={() => {
                const f = facing === "environment" ? "user" : "environment";
                setFacing(f);
                void startCamera(f);
              }}
            >
              <SwitchCamera className="h-4 w-4" />
              {facing === "environment" ? "Back" : "Front"} camera
            </button>
            <button className={instant ? "btn-primary !py-1.5 text-xs sm:text-sm" : "btn-ghost !py-1.5 text-xs sm:text-sm"} onClick={() => toggleInstant(!instant)}>
              <Crosshair className="h-4 w-4" />
              {instant ? "Instant point-and-detect" : "Tripod zones"}
            </button>
          </>
        )}
        {mode === "demo" && (
          <button className="btn-ghost !py-1.5 text-xs sm:text-sm" disabled={!hasVideo || !!scan} onClick={applyCalibratedZones} title="The 10 table outlines drawn for this fixed café camera">
            <LayoutGrid className="h-4 w-4 text-emerald-500" />
            Calibrated Zones
          </button>
        )}
        <button className="btn-ghost !py-1.5 text-xs sm:text-sm" disabled={!hasVideo || !!scan} onClick={() => void runAutoScan()}>
          <ScanSearch className="h-4 w-4 text-cyan-300" />
          Auto-Scan Tables
        </button>
        <button className={drawMode ? "btn-primary !py-1.5 text-xs sm:text-sm" : "btn-ghost !py-1.5 text-xs sm:text-sm"} disabled={!hasVideo} onClick={() => setDrawMode(!drawMode)}>
          {drawMode ? <MousePointer2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {drawMode ? "Drag on video…" : "Add Table Zone"}
        </button>
        {selected && (
          <button
            className="btn-danger !py-1.5 text-xs sm:text-sm"
            onClick={() => {
              floorEngine.removeZone(selected);
              setSelected(null);
            }}
          >
            <Trash2 className="h-4 w-4" />
            Delete zone
          </button>
        )}

        <button className="btn-ghost !py-1.5 text-xs sm:text-sm" onClick={() => setShowBoxes(!showBoxes)} aria-pressed={showBoxes}>
          {showBoxes ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          {showBoxes ? "AI boxes on" : "AI boxes off"}
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {statusChip}
          {/* While the model loads, the loop only runs the plate analyzer: its speed is not the detector's. */}
          {vision.modelStatus !== "loading" && (
            <span className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700">
              {vision.loopFps.toFixed(1)} inf/s · {vision.inferenceMs.toFixed(0)} ms
            </span>
          )}
          <span className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700">
            {tableCount} zones
          </span>
        </div>
      </div>

      {/* HUD Viewport Frame (kept dark so CCTV bounding boxes & optical zoom labels pop) */}
      <div
        ref={stageRef}
        className="relative mx-auto w-full overflow-hidden rounded-xl border border-black/15 bg-[#09090B] shadow-md"
        style={{ aspectRatio: String(aspect), maxHeight: "62vh", maxWidth: `calc(62vh * ${aspect})` }}
      >
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-fill"
          muted
          playsInline
          onLoadedData={onVideoReady}
          onError={() => {
            if (mode === "demo") setCamError("Could not load the café CCTV video.");
          }}
        />
        {mode === "demo" && hasVideo && needsPlay && (
          <button
            className="absolute inset-0 z-10 grid place-items-center bg-black/40 text-sm font-semibold text-white"
            onClick={playDemo}
          >
            <span className="rounded-full bg-black/70 px-4 py-2">▶ Play café CCTV</span>
          </button>
        )}
        {mode === "demo" && hasVideo && clip.dur > 0 && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/65 px-2 py-1 font-mono text-[11px] text-zinc-100">
            ▶ {formatClock(clip.t * 1000)} / {formatClock(clip.dur * 1000)}
            {clip.replay > 1 && <span className="text-zinc-400"> · replay {clip.replay}</span>}
          </div>
        )}
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 h-full w-full ${drawMode ? "cursor-crosshair" : "cursor-default"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
        {!hasVideo && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-zinc-400">
            {mode === "webcam" && (camError ?? "Start the camera. Use the back camera on a phone tripod for fixed zones, or Instant mode to point and detect.")}
            {mode === "demo" &&
              (camError ?? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
                  Loading café CCTV…
                </span>
              ))}
          </div>
        )}
        {scan && (
          <div className="absolute inset-x-3 bottom-3 rounded-xl border border-white/15 bg-[#18181B]/92 p-3 shadow-xl backdrop-blur-xl">
            <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-white">
              <RefreshCcw className="h-3.5 w-3.5 animate-spin text-[#EA580C]" />
              Multi-tile 2x2 HD auto-scan · {scan.label}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-[#10B981] transition-all duration-200"
                style={{ width: `${scan.p * 100}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {hasVideo && tables.length > 0 && (
        <TableEvidence
          tables={tables}
          clock={clock}
          selected={selected}
          starting={vision.modelStatus === "loading"}
          onSelect={(id) => setSelected(id === selected ? null : id)}
        />
      )}
      {hasVideo && tables.length > 0 && <ChangeFeed />}

      <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
        Privacy-by-design: frames are processed in-browser with TensorFlow.js. No face recognition, no video upload. Drag zones to move, drag the white corner to resize.
      </p>
    </div>
  );
}

/** Why each table has its status: what the camera saw, in plain words. */
function TableEvidence({
  tables,
  clock,
  selected,
  starting,
  onSelect,
}: {
  tables: TableState[];
  clock: number;
  selected: string | null;
  /** The person detector is still loading: nothing has been judged yet. */
  starting: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
        <span className="font-semibold uppercase tracking-wide text-zinc-600">What the AI sees</span>
        {starting && (
          <span className="flex items-center gap-1 text-amber-700">
            <Loader2 className="h-3 w-3 animate-spin" />
            loading the person detector, tables are judged once it is ready
          </span>
        )}
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#facc15] ring-1 ring-black/40" />guest, linked to their table</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-dashed border-zinc-400" />passer-by / not seated</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-[#f472b6]" />cup / plate / food</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
        {tables.map((t) => {
          const m = STATUS_META[t.status];
          const o = t.lastObs;
          const people = o?.personCount ?? 0;
          const ware = o?.tablewareLabels ?? [];
          return (
            <button
              key={t.id}
              onClick={() => onSelect(t.id)}
              className={`rounded-lg border bg-white px-2 py-1.5 text-left text-[11px] shadow-xs transition hover:border-black/30 ${
                selected === t.id ? "border-black/50 ring-1 ring-black/20" : "border-black/10"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5 font-semibold text-zinc-900">
                  <span className="h-2 w-2 rounded-full" style={{ background: m.hex }} />
                  {t.name}
                </span>
                <span className="font-mono text-zinc-500">{formatClock(activeTimerMs(t, clock))}</span>
              </div>
              <div className={`mt-0.5 font-semibold ${m.textLight}`}>{m.label}</div>
              <div className="mt-0.5 flex items-center gap-1 text-zinc-600">
                <Users className="h-3 w-3 shrink-0" />
                {starting && !o ? "not looked yet" : people === 0 ? "nobody seated" : `${people} ${people === 1 ? "guest" : "guests"}`}
              </div>
              <div className="flex items-center gap-1 text-zinc-600">
                <UtensilsCrossed className="h-3 w-3 shrink-0" />
                <span className="truncate">{starting && !o ? "not looked yet" : ware.length ? ware.join(", ") : "no tableware seen"}</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const EVENT_TEXT: Record<FloorEvent["kind"], (e: FloorEvent) => string> = {
  SEATED: () => "guests sat down → Waiting",
  SERVED: (e) => `food or drinks seen → Dining${e.waitMs !== undefined ? ` (waited ${formatClock(e.waitMs)})` : ""}`,
  SLA_ESCALATED: () => "no food or drinks within the SLA → Urgent",
  LEFT: () => "guests left",
  CLEANED: () => "table clear → Available",
  WALKAWAY: () => "guests left before being served",
};

/** The last status changes, in plain words, so a viewer can follow the clip. */
function ChangeFeed() {
  const events = useStore((s) => s.events);
  const recent = events.slice(0, 5);
  return (
    <div className="rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[11px] shadow-xs">
      <div className="mb-0.5 font-semibold uppercase tracking-wide text-zinc-600">Latest changes</div>
      {recent.length === 0 ? (
        <div className="text-zinc-500">Watching… changes appear here as guests arrive, eat and leave.</div>
      ) : (
        <ul className="space-y-0.5">
          {recent.map((e) => (
            <li key={e.id} className="flex gap-2 text-zinc-700">
              <span className="shrink-0 font-mono text-zinc-400">{new Date(e.wall).toLocaleTimeString([], { hour12: false })}</span>
              <span className="font-semibold text-zinc-900">{e.tableName}</span>
              <span>{EVENT_TEXT[e.kind](e)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
