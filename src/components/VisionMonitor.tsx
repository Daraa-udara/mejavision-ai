"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Crosshair,
  Film,
  Loader2,
  MousePointer2,
  Plus,
  RefreshCcw,
  ScanSearch,
  ShieldCheck,
  SwitchCamera,
  Trash2,
  Upload,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { getState, setState, useStore } from "@/lib/store";
import { DemoRenderer, DEMO_H, DEMO_W } from "@/lib/demoFootage";
import { VisionPipeline, autoScanTables, expand, loadModel } from "@/lib/visionEngine";
import { STATUS_META } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import type { ROI } from "@/lib/types";

type CocoModel = import("@tensorflow-models/coco-ssd").ObjectDetection;
type Mode = "demo" | "upload" | "webcam";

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
  const pipelineRef = useRef<VisionPipeline | null>(null);
  const rendererRef = useRef<DemoRenderer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const urlRef = useRef<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const selectedRef = useRef<string | null>(null);
  const gtRef = useRef(true);

  const [aspect, setAspect] = useState(16 / 9);
  const [hasVideo, setHasVideo] = useState(false);
  const [scan, setScan] = useState<{ p: number; label: string } | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [instant, setInstant] = useState(false);
  const [gtAssist, setGtAssist] = useState(true);
  const [camError, setCamError] = useState<string | null>(null);
  const vision = useStore((s) => s.vision);
  const tableCount = useStore((s) => s.tables.length);

  selectedRef.current = selected;
  gtRef.current = gtAssist;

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
      getTables: () => getState().tables,
      gt: () => (rendererRef.current && gtRef.current ? rendererRef.current.groundTruth() : []),
      onObservations: (obs) => floorEngine.setVisionObservations(obs),
      onStats: (st) => {
        const now = performance.now();
        if (now - lastStats < 400) return;
        lastStats = now;
        setState((s) => ({ vision: { ...s.vision, ...st } }), false);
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
        model = null; // ground truth / manual zones still work
      }
    }
    const res = await autoScanTables(model, video, {
      frames: 4,
      gt: rendererRef.current && gtRef.current ? () => rendererRef.current!.groundTruth() : undefined,
      onProgress: (p, label) => setScan({ p, label }),
    });
    if (res.zones.length) floorEngine.setZones(res.zones, `auto-scan: ${res.passes} inference passes over 4 frames`);
    setScan(res.zones.length ? null : { p: 1, label: "No tables found — draw zones with + Add Table Zone" });
    if (!res.zones.length) setTimeout(() => setScan(null), 3500);
    startPipeline();
  }, [startPipeline]);

  const onVideoReady = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    setAspect(v.videoWidth / v.videoHeight);
    setHasVideo(true);
    if (getState().tables.length === 0 && !instant) void runAutoScan();
    else startPipeline();
  }, [runAutoScan, startPipeline, instant]);

  // ---- sources --------------------------------------------------------------
  const teardownSource = () => {
    stopPipeline();
    rendererRef.current?.stop();
    rendererRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      v.load();
    }
    setHasVideo(false);
  };

  const loadDemo = useCallback(() => {
    teardownSource();
    if (!floorEngine.demoWorld) floorEngine.setSource("demo");
    const world = floorEngine.demoWorld!;
    const r = new DemoRenderer(world);
    rendererRef.current = r;
    const stream = r.start();
    const v = videoRef.current!;
    v.srcObject = stream;
    void v.play().catch(() => undefined);
  }, []);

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

  const onFile = (f: File | undefined) => {
    if (!f) return;
    teardownSource();
    floorEngine.setSource("upload");
    const url = URL.createObjectURL(f); // stays local: blob: URL, never uploaded
    urlRef.current = url;
    const v = videoRef.current!;
    v.src = url;
    v.loop = true;
    void v.play().catch(() => undefined);
  };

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

      // detections
      if (pipe) {
        for (const d of pipe.detections) {
          if (d.label === "dining table") continue;
          const person = d.label === "person";
          ctx.save();
          ctx.strokeStyle = person ? "#facc15" : "#22d3ee";
          ctx.lineWidth = person ? 1.5 : 1.2;
          if (d.source === "sim") ctx.setLineDash([4, 3]);
          ctx.strokeRect(X(d.x), Y(d.y), d.w * cr.w, d.h * cr.h);
          ctx.setLineDash([]);
          ctx.font = "10px ui-monospace, monospace";
          const tag = `${d.label}${d.source === "sim" ? " SIM" : d.source === "zoom" ? " ZOOM" : ""} ${(d.score * 100) | 0}%`;
          ctx.fillStyle = "rgba(6,8,13,0.75)";
          ctx.fillRect(X(d.x), Y(d.y) - 12, ctx.measureText(tag).width + 6, 12);
          ctx.fillStyle = person ? "#fde68a" : "#a5f3fc";
          ctx.fillText(tag, X(d.x) + 3, Y(d.y) - 3);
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
        if (z?.plate.circle && z.plate.score > 0.45) {
          const c = z.plate.circle;
          ctx.strokeStyle = "rgba(255,255,255,0.8)";
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(x + w * (0.2 + 0.6 * c.cx), y + h * (0.2 + 0.6 * c.cy), c.r * Math.min(w, h) * 0.6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const label = `${t.name} · ${m.label.toUpperCase()} ${formatClock(activeTimerMs(t, s.clock))}`;
        ctx.font = "600 11px ui-sans-serif, system-ui";
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = m.hex;
        ctx.fillRect(x, y - 17, tw, 17);
        ctx.fillStyle = "#06080d";
        ctx.fillText(label, x + 5, y - 5);
        if (s.vision.lastZoomTable === t.name) {
          const zt = `ZOOM ${s.vision.lastZoomFactor.toFixed(1)}x · plate ${(t.lastObs?.plateScore ?? 0).toFixed(2)}`;
          ctx.font = "10px ui-monospace, monospace";
          ctx.fillStyle = "rgba(6,8,13,0.78)";
          ctx.fillRect(x, y + h + 2, ctx.measureText(zt).width + 8, 14);
          ctx.fillStyle = "#67e8f9";
          ctx.fillText(zt, x + 4, y + h + 12);
        }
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
            Load Demo Restaurant CCTV
          </button>
        )}
        {mode === "upload" && (
          <label className="btn-ghost cursor-pointer !py-1.5 text-xs sm:text-sm">
            <Upload className="h-4 w-4 text-cyan-300" />
            Upload CCTV (.mp4/.webm)
            <input type="file" accept="video/mp4,video/webm,video/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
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
        {mode === "demo" && (
          <label
            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-black/10 bg-[#F6F6F4] px-2.5 py-1 text-xs font-medium text-zinc-700"
            title="COCO-SSD is trained on photos, not drawn top-down people. Ground-truth person boxes are drawn dashed and tagged SIM. Plates are still detected from pixels."
          >
            <input type="checkbox" checked={gtAssist} onChange={(e) => setGtAssist(e.target.checked)} className="accent-[#18181B]" />
            SIM person assist
          </label>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {statusChip}
          <span className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700">
            {vision.loopFps.toFixed(1)} inf/s · {vision.inferenceMs.toFixed(0)} ms
          </span>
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
        <video ref={videoRef} className="absolute inset-0 h-full w-full object-fill" muted playsInline onLoadedData={onVideoReady} />
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 h-full w-full ${drawMode ? "cursor-crosshair" : "cursor-default"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
        {!hasVideo && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-zinc-400">
            {mode === "upload" && "Upload a restaurant CCTV clip. It is decoded and analysed in this browser tab only."}
            {mode === "webcam" && (camError ?? "Start the camera. Use the back camera on a phone tripod for fixed zones, or Instant mode to point and detect.")}
            {mode === "demo" && (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
                Rendering demo footage…
              </span>
            )}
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

      <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
        Privacy-by-design: frames are processed in-browser with TensorFlow.js. No face recognition, no video upload. Drag zones to move, drag the white corner to resize.
      </p>
    </div>
  );
}
