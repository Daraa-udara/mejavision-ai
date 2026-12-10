"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  FileVideo,
  Gauge,
  Link2,
  MonitorUp,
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
import { EVENT_TEXT } from "@/lib/eventText";
import { DEMO_H, DEMO_SRC, DEMO_W, DEMO_ZONES } from "@/lib/cafeCctv";
import { VisionPipeline, autoScanTables, expand, loadModel } from "@/lib/visionEngine";
import { STATUS_META } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock } from "@/lib/economics";
import type { ROI, TableState } from "@/lib/types";
import {
  CameraHealth,
  HEALTHY,
  ISSUE_TEXT,
  SHARP_H,
  SHARP_W,
  THUMB_H,
  THUMB_W,
  luminance,
  type HealthReport,
} from "@/lib/cameraHealth";
import { zoneKey } from "@/lib/visionEngine";
import {
  CAPTURE,
  attachFile,
  attachUrl,
  autoPerf,
  capabilities,
  checkStreamUrl,
  safeToRemember,
  type Capabilities,
  type PerfMode,
  type SourceKind,
  type UrlFormat,
} from "@/lib/videoSources";

type ModelLoad = "idle" | "loading" | "ready" | "error" | "off";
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

/** The single zone Instant mode uses: almost the whole picture. */
const INSTANT_ROI: ROI = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
const isInstantLayout = (tables: { roi: ROI }[]) => tables.length === 1 && tables[0].roi.w >= 0.85 && tables[0].roi.h >= 0.85;
/** The camera picked last time (a tripod phone or a USB camera is usually the same one). */
const CAMERA_KEY = "mejavision-camera-device";

type CamState = "idle" | "starting" | "live" | "lost";

/** What went wrong starting the camera, in words a manager can act on. */
function cameraErrorText(e: unknown): string {
  const name = e instanceof DOMException || e instanceof Error ? e.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow the camera for this site (the camera icon in the address bar), then press Start camera.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera was found. Plug one in, or pick another camera.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy: another app (Zoom, Teams, FaceTime…) or the system is using it. Close that app and press Start camera again.";
    default:
      return e instanceof Error && e.message ? `The camera could not start: ${e.message}` : "The camera could not start.";
  }
}

/** Source settings remembered on this device (never an address with a password or token in it). */
const SOURCE_KEY = "mejavision-live-source";
type SavedSource = { kind?: SourceKind; url?: string; format?: UrlFormat; perf?: PerfMode };
const SOURCE_TABS: { kind: SourceKind; label: string; icon: typeof Camera }[] = [
  { kind: "camera", label: "Camera", icon: Camera },
  { kind: "url", label: "IP / CCTV stream", icon: Link2 },
  { kind: "screen", label: "Screen / NVR app", icon: MonitorUp },
  { kind: "file", label: "Video file", icon: FileVideo },
];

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
  const [camError, setCamError] = useState<string | null>(null);
  // Live camera
  const [camState, setCamState] = useState<CamState>("idle");
  const camStateRef = useRef<CamState>("idle");
  camStateRef.current = camState;
  const [cams, setCams] = useState<{ id: string; label: string }[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  deviceIdRef.current = deviceId;
  const [camInfo, setCamInfo] = useState<{ w: number; h: number; fps: number | null } | null>(null);
  const [mirror, setMirror] = useState(false);
  const mirrorRef = useRef(false);
  mirrorRef.current = mirror;
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const startSeq = useRef(0);
  /** Touch screen: bigger zone handles. */
  const coarseRef = useRef(false);
  useEffect(() => {
    coarseRef.current = !!window.matchMedia?.("(pointer: coarse)").matches;
  }, []);
  const mountedRef = useRef(true);
  // Which picture to watch, and how hard to work on it
  const [kind, setKind] = useState<SourceKind>("camera");
  const kindRef = useRef<SourceKind>("camera");
  kindRef.current = kind;
  const [caps, setCaps] = useState<Capabilities>({ camera: true, screen: false, secure: true });
  const [streamUrl, setStreamUrl] = useState("");
  const [urlFormat, setUrlFormat] = useState<UrlFormat>("auto");
  const [fileName, setFileName] = useState<string | null>(null);
  const [perf, setPerf] = useState<PerfMode>("auto");
  const [autoTier, setAutoTier] = useState<"lite" | "full">("full");
  const tier = perf === "auto" ? autoTier : perf;
  const tierRef = useRef<"lite" | "full">("full");
  tierRef.current = tier;
  /** Releases what the current stream or file holds (HLS player, MJPEG pump, file URL). */
  const cleanupRef = useRef<(() => void) | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Picture health (live camera only)
  const healthMon = useRef(new CameraHealth());
  const healthRef = useRef<HealthReport>(HEALTHY);
  const [health, setHealth] = useState<HealthReport>(HEALTHY);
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
  // Instant mode is simply "one zone over the whole picture", so it survives a reload.
  const instant = isInstantLayout(tables);
  const zoneSig = tables.map(zoneKey).join("|");

  selectedRef.current = selected;

  useEffect(() => {
    mountedRef.current = true;
    setCaps(capabilities());
    setAutoTier(autoPerf());
    try {
      setDeviceId(localStorage.getItem(CAMERA_KEY));
      const saved = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "{}") as SavedSource;
      if (saved.kind && SOURCE_TABS.some((t) => t.kind === saved.kind)) setKind(saved.kind);
      if (saved.url) setStreamUrl(saved.url);
      if (saved.format) setUrlFormat(saved.format);
      if (saved.perf) setPerf(saved.perf);
    } catch {
      /* storage blocked or unreadable */
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // ---- model -------------------------------------------------------------
  const loadModels = useCallback(() => {
    const cancelledNow = () => !mountedRef.current;
    setState((s) => ({ vision: { ...s.vision, modelStatus: "loading", error: null } }), false);
    loadModel()
      .then(({ model, backend }) => {
        if (cancelledNow()) return;
        modelRef.current = model;
        setState((s) => ({ vision: { ...s.vision, modelStatus: "ready", backend } }), false);
        loadExtras();
      })
      .catch((e: unknown) => {
        if (cancelledNow()) return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The live camera runs Lite: only the fast detector, no accuracy models. */
  const liteNow = () => mode === "webcam" && tierRef.current === "lite";

  /** The two accuracy models (84 MB, loaded once), unless this device runs Lite. */
  const loadExtras = useCallback(() => {
    const cancelledNow = () => !mountedRef.current;
    if (liteNow()) {
      setExtras((x) => ({ people: x.people === "ready" ? "ready" : "off", scene: x.scene === "ready" ? "ready" : "off" }));
      return;
    }
    setExtras((x) => ({ people: x.people === "ready" ? "ready" : "loading", scene: x.scene === "ready" ? "ready" : "loading" }));
    {
        loadPersonDetector()
          .then((d) => {
            detectorRef.current = d;
            if (!cancelledNow()) setExtras((x) => ({ ...x, people: "ready" }));
          })
          .catch((err) => {
            console.warn("[vision] person detector unavailable:", err);
            if (!cancelledNow()) setExtras((x) => ({ ...x, people: "error" }));
          });
        loadTableClassifier()
          .then((c) => {
            classifierRef.current = c;
            if (!cancelledNow()) setExtras((x) => ({ ...x, scene: "ready" }));
          })
          .catch((err) => {
            console.warn("[vision] table classifier unavailable:", err);
            if (!cancelledNow()) setExtras((x) => ({ ...x, scene: "error" }));
          });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Switched from Lite to Full: fetch the accuracy models now.
  useEffect(() => {
    if (tier === "full" && modelRef.current && (extras.people === "off" || extras.scene === "off")) loadExtras();
  }, [tier, extras.people, extras.scene, loadExtras]);

  useEffect(() => {
    if (!modelRef.current) loadModels();
  }, [loadModels]);

  // ---- pipeline lifecycle -----------------------------------------------------
  const startPipeline = useCallback(() => {
    const video = videoRef.current;
    if (!video || pipelineRef.current) return;
    let lastStats = 0;
    const p = new VisionPipeline(video, {
      getModel: () => modelRef.current,
      getClassifier: () => (liteNow() ? null : classifierRef.current),
      getPersonDetector: () => (liteNow() ? null : detectorRef.current),
      // Lite: about 5 passes a second, enough for tables and kind to a phone's battery.
      getMinLoopMs: () => (liteNow() ? 200 : 0),
      getTables: () => getState().tables,
      // Do not judge tables while the person detector is still loading: an
      // occupied table with a cup would read as "abandoned, dirty".
      onObservations: (obs) => {
        if (getState().vision.modelStatus === "loading") return;
        // A covered, black, frozen or paused camera is no evidence: the
        // tables are held as they are (as with no picture at all) instead of
        // reading "nobody there" as "the guests left".
        if (mode === "webcam" && (!healthRef.current.usable || mutedRef.current)) return;
        floorEngine.setVisionObservations(obs);
      },
      getFrameGain: () => (mode === "webcam" ? healthRef.current.gain : 1),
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
        floorEngine.resetTableStates(
          mode === "demo" ? `demo clip replay ${replay}: tables start fresh` : `video looped (replay ${replay}): tables start fresh`,
        );
        setClip((c) => ({ ...c, replay }));
      },
    });
    pipelineRef.current = p;
    p.start();
  }, [mode]);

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
    pipelineRef.current?.resetEvidence();
    floorEngine.setZones(DEMO_ZONES, "café camera calibration (fixed mount)");
    setSelected(null);
  };

  // ---- sources --------------------------------------------------------------
  const teardownSource = () => {
    startSeq.current++; // a camera still starting is stopped as soon as it arrives
    stopPipeline();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      v.removeAttribute("crossorigin");
      v.loop = false;
      v.load();
    }
    cleanupRef.current?.();
    cleanupRef.current = null;
    setHasVideo(false);
    mutedRef.current = false;
    setMuted(false);
    healthRef.current = HEALTHY;
    setHealth(HEALTHY);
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

  const refreshCameras = useCallback(async () => {
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId);
      if (mountedRef.current) setCams(list.map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })));
    } catch {
      /* not allowed yet */
    }
  }, []);

  const onCameraLost = useCallback((reason?: string) => {
    teardownSource();
    setCamState("lost");
    const k = kindRef.current;
    setCamError(
      k === "screen"
        ? "Screen sharing stopped. Share the window again to continue. Tables are held as they are."
        : k === "url"
          ? `${reason ?? "The stream stopped."} Trying again every 10 s; tables are held as they are.`
          : "The camera disconnected (unplugged, switched off, or taken by another app). Tables are held as they are.",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rememberSource = (patch: SavedSource) => {
    try {
      const prev = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "{}") as SavedSource;
      localStorage.setItem(SOURCE_KEY, JSON.stringify({ ...prev, ...patch }));
    } catch {
      /* storage blocked */
    }
  };

  const startCamera = useCallback(
    async (opts: { deviceId?: string | null; face?: "environment" | "user" } = {}) => {
      teardownSource();
      const seq = ++startSeq.current;
      setCamError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamState("idle");
        setCamError("The camera needs a secure page (https:// or localhost) and a browser that allows camera access.");
        return;
      }
      setCamState("starting");
      // Full HD where the camera has it: the tile and table-zoom passes crop
      // from native pixels, so distant cups and guests get more detail.
      // Lite devices take 720p.
      const size = CAPTURE[tierRef.current];
      const quality: MediaTrackConstraints = { width: { ideal: size.width }, height: { ideal: size.height }, frameRate: { ideal: 30, max: 30 } };
      const byFacing: MediaTrackConstraints = { ...quality, facingMode: { ideal: opts.face ?? "environment" } };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: opts.deviceId ? { ...quality, deviceId: { exact: opts.deviceId } } : byFacing,
          audio: false,
        });
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        if (!opts.deviceId || (name !== "NotFoundError" && name !== "OverconstrainedError")) {
          if (seq === startSeq.current) {
            setCamState("idle");
            setCamError(cameraErrorText(e));
          }
          return;
        }
        // The camera used last time is gone: take any camera instead.
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: byFacing, audio: false });
        } catch (e2) {
          if (seq === startSeq.current) {
            setCamState("idle");
            setCamError(cameraErrorText(e2));
          }
          return;
        }
      }
      // Stopped, switched again or left the page while the browser was asking:
      // release this camera at once, or its light would stay on.
      if (seq !== startSeq.current || !mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const st = track.getSettings();
      // A selfie camera is shown mirrored, as people expect; detection always
      // runs on the true picture and the zones are stored unmirrored.
      setMirror(st.facingMode === "user" || (!st.facingMode && opts.face === "user"));
      setCamInfo({ w: st.width ?? 0, h: st.height ?? 0, fps: st.frameRate ? Math.round(st.frameRate) : null });
      if (st.deviceId) {
        setDeviceId(st.deviceId);
        try {
          localStorage.setItem(CAMERA_KEY, st.deviceId);
        } catch {
          /* storage blocked */
        }
      }
      track.addEventListener("ended", () => {
        if (streamRef.current === stream) onCameraLost();
      });
      // The device paused the camera (a phone call, another app, the lid closed).
      track.addEventListener("mute", () => {
        if (streamRef.current !== stream) return;
        mutedRef.current = true;
        setMuted(true);
      });
      track.addEventListener("unmute", () => {
        if (streamRef.current !== stream) return;
        mutedRef.current = false;
        setMuted(false);
      });
      const v = videoRef.current!;
      v.srcObject = stream;
      try {
        await v.play();
      } catch {
        /* muted inline video plays once the page is visible */
      }
      if (seq !== startSeq.current) return;
      setCamState("live");
      void refreshCameras();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCameraLost, refreshCameras],
  );

  /** Share a screen or a window, e.g. the CCTV / NVR viewer app on this computer. */
  const startScreen = useCallback(async () => {
    teardownSource();
    const seq = ++startSeq.current;
    setCamError(null);
    setCamState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch (e) {
      if (seq !== startSeq.current) return;
      setCamState("idle");
      const name = e instanceof DOMException ? e.name : "";
      setCamError(name === "NotAllowedError" ? "Screen sharing was cancelled. Press Share screen and pick the window with the camera picture." : cameraErrorText(e));
      return;
    }
    if (seq !== startSeq.current || !mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    streamRef.current = stream;
    const track = stream.getVideoTracks()[0];
    const st = track.getSettings();
    setMirror(false);
    setCamInfo({ w: st.width ?? 0, h: st.height ?? 0, fps: st.frameRate ? Math.round(st.frameRate) : null });
    track.addEventListener("ended", () => {
      if (streamRef.current === stream) onCameraLost();
    });
    const v = videoRef.current!;
    v.srcObject = stream;
    await v.play().catch(() => {});
    if (seq === startSeq.current) setCamState("live");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCameraLost]);

  /** An IP / CCTV camera's http(s) stream: HLS, MJPEG, MP4/WebM or a JPEG snapshot. */
  const startUrl = useCallback(
    async (raw: string, format: UrlFormat) => {
      const check = checkStreamUrl(raw, format, window.isSecureContext);
      if (!check.ok) {
        teardownSource();
        setCamState("idle");
        setCamError(check.reason);
        return;
      }
      teardownSource();
      const seq = ++startSeq.current;
      setCamError(null);
      setCamState("starting");
      rememberSource({ kind: "url", url: safeToRemember(raw) ? raw.trim() : undefined, format });
      const v = videoRef.current!;
      try {
        const stop = await attachUrl(v, check, (e) => {
          if (seq === startSeq.current) onCameraLost(e.reason);
        });
        if (seq !== startSeq.current || !mountedRef.current) {
          stop();
          return;
        }
        cleanupRef.current = stop;
        setMirror(false);
        setCamInfo({ w: v.videoWidth, h: v.videoHeight, fps: null });
        setCamState("live");
      } catch (e) {
        if (seq !== startSeq.current) return;
        teardownSource();
        setCamState("idle");
        setCamError(e instanceof Error ? e.message : "The stream could not be opened.");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCameraLost],
  );

  /** A recorded video from this device (played in a loop, never uploaded). */
  const startFile = useCallback(async (file: File) => {
    teardownSource();
    const seq = ++startSeq.current;
    setCamError(null);
    setCamState("starting");
    setFileName(file.name);
    replayRef.current = 1;
    const v = videoRef.current!;
    try {
      const stop = await attachFile(v, file);
      if (seq !== startSeq.current || !mountedRef.current) {
        stop();
        return;
      }
      cleanupRef.current = stop;
      setMirror(false);
      setCamInfo({ w: v.videoWidth, h: v.videoHeight, fps: null });
      setCamState("live");
    } catch (e) {
      if (seq !== startSeq.current) return;
      teardownSource();
      setCamState("idle");
      setCamError(e instanceof Error ? e.message : "That video could not be opened.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Pick another kind of source: whatever runs now stops; the zones stay. */
  const chooseKind = (k: SourceKind) => {
    if (k === kind) return;
    teardownSource();
    setScan(null);
    setCamState("idle");
    setCamError(null);
    setKind(k);
    rememberSource({ kind: k });
  };

  const choosePerf = (p: PerfMode) => {
    setPerf(p);
    rememberSource({ perf: p });
    // A running camera switches its capture size in place.
    const track = kindRef.current === "camera" ? streamRef.current?.getVideoTracks()[0] : undefined;
    const t = p === "auto" ? autoTier : p;
    if (track)
      void track
        .applyConstraints({ width: { ideal: CAPTURE[t].width }, height: { ideal: CAPTURE[t].height }, frameRate: { ideal: 30, max: 30 } })
        .then(() => {
          const st = track.getSettings();
          setCamInfo({ w: st.width ?? 0, h: st.height ?? 0, fps: st.frameRate ? Math.round(st.frameRate) : null });
        })
        .catch(() => {});
  };

  // A stream that dropped is retried every 10 s.
  useEffect(() => {
    if (mode !== "webcam" || camState !== "lost" || kind !== "url") return;
    const id = window.setTimeout(() => void startUrl(streamUrl, urlFormat), 10_000);
    return () => window.clearTimeout(id);
  }, [mode, camState, kind, startUrl, streamUrl, urlFormat]);

  // A lost camera comes back by itself when it is plugged in again or the
  // page is shown again (phones stop the camera in the background).
  useEffect(() => {
    if (mode !== "webcam" || !navigator.mediaDevices) return;
    const retry = () => {
      if (camStateRef.current === "lost" && kindRef.current === "camera") void startCamera({ deviceId: deviceIdRef.current, face: facing });
    };
    const onDevices = () => {
      void refreshCameras();
      retry();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    navigator.mediaDevices.addEventListener?.("devicechange", onDevices);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      navigator.mediaDevices.removeEventListener?.("devicechange", onDevices);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mode, startCamera, refreshCameras, facing]);

  // A phone on a tripod must not dim and lock: that would switch the camera off.
  useEffect(() => {
    if (mode !== "webcam" || camState !== "live") return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = async () => {
      try {
        if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
        const l = await navigator.wakeLock.request("screen");
        if (done) void l.release();
        else lock = l;
      } catch {
        /* not supported or not allowed: the screen may sleep */
      }
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void acquire(); // the lock is dropped whenever the page is hidden
      const v = videoRef.current;
      if (v?.srcObject && v.paused) void v.play().catch(() => {});
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [mode, camState]);

  // Picture health, twice a second, on tiny thumbnails.
  useEffect(() => {
    if (mode !== "webcam" || !hasVideo) return;
    const mk = (w: number, h: number) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c.getContext("2d", { willReadFrequently: true })!;
    };
    const tctx = mk(THUMB_W, THUMB_H);
    const sctx = mk(SHARP_W, SHARP_H);
    const id = window.setInterval(() => {
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth || document.hidden || v.paused) return;
      tctx.drawImage(v, 0, 0, THUMB_W, THUMB_H);
      sctx.drawImage(v, 0, 0, SHARP_W, SHARP_H);
      const r = healthMon.current.update(
        luminance(tctx.getImageData(0, 0, THUMB_W, THUMB_H).data),
        luminance(sctx.getImageData(0, 0, SHARP_W, SHARP_H).data),
        performance.now(),
      );
      healthRef.current = r;
      setHealth((prev) => (prev.issue === r.issue && prev.usable === r.usable && Math.abs(prev.gain - r.gain) < 0.1 ? prev : r));
    }, 500);
    return () => window.clearInterval(id);
  }, [mode, hasVideo]);

  // Zones drawn or moved: the current view is the one they belong to.
  useEffect(() => {
    healthMon.current.resetReference();
  }, [zoneSig]);

  // A phone turned between portrait and landscape: the picture changes shape
  // and the zones were drawn for the other orientation.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onResize = () => {
      if (!v.videoWidth) return;
      const a = v.videoWidth / v.videoHeight;
      setAspect((prev) => {
        if (mode === "webcam" && prev > 1 !== a > 1 && getState().tables.length && !isInstantLayout(getState().tables)) healthMon.current.flagViewChange();
        return a;
      });
      if (mode === "webcam") setCamInfo((c) => (c ? { ...c, w: v.videoWidth, h: v.videoHeight } : c));
    };
    v.addEventListener("resize", onResize);
    return () => v.removeEventListener("resize", onResize);
  }, [mode]);

  useEffect(() => {
    if (mode === "demo") loadDemo();
    return () => teardownSource();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const toggleInstant = (on: boolean) => {
    pipelineRef.current?.resetEvidence();
    setSelected(null);
    if (on) floorEngine.setZones([INSTANT_ROI], "instant point-and-detect mode");
    else {
      floorEngine.setZones([], "tripod zone mode");
      // Back to fixed zones: find the tables in the current view right away.
      if (hasVideo) void runAutoScan();
    }
  };

  /** The view changed but the zones are still right (or were fixed by hand): accept the current view. */
  const keepZones = () => {
    healthMon.current.resetReference();
    const r = { ...healthRef.current, issue: healthRef.current.issue === "moved" ? null : healthRef.current.issue };
    healthRef.current = r;
    setHealth(r);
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
      // A mirrored (selfie) preview: zones and boxes are stored for the true
      // picture and drawn mirrored to match the video.
      const M = mirrorRef.current;
      const X = (x: number) => cr.x + (M ? 1 - x : x) * cr.w;
      /** Left edge on screen of a box that starts at x and is w wide. */
      const RX = (x: number, w: number) => cr.x + (M ? 1 - x - w : x) * cr.w;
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
              ctx.strokeRect(RX(d.x, d.w), Y(d.y), d.w * cr.w, d.h * cr.h);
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
              ctx.strokeRect(RX(d.x, d.w), Y(d.y), d.w * cr.w, d.h * cr.h);
            }
          } else {
            ctx.strokeStyle = "#f472b6";
            ctx.lineWidth = 2;
            ctx.strokeRect(RX(d.x, d.w), Y(d.y), d.w * cr.w, d.h * cr.h);
          }
          ctx.restore();
        }
      }

      // table zones
      for (const t of s.tables) {
        const m = STATUS_META[t.status];
        const x = RX(t.roi.x, t.roi.w),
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
          ctx.strokeRect(RX(p.x, p.w), Y(p.y), p.w * cr.w, p.h * cr.h);
          ctx.setLineDash([]);
          ctx.fillStyle = "#fafafa";
          // Resize handle: the zone's bottom-right corner (bottom-left on screen when mirrored).
          const hs = coarseRef.current ? 18 : 12;
          ctx.fillRect((M ? x : x + w) - hs / 2, y + h - hs / 2, hs, hs);
        }
        // plate circle from the surface analyzer
        const z = pipe?.zooms.get(t.id);
        if (showBoxesRef.current && z?.plate.circle && t.lastObs?.tablewareLabels.includes("plate")) {
          const c = z.plate.circle;
          ctx.strokeStyle = "rgba(255,255,255,0.8)";
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          const fx = 0.2 + 0.6 * c.cx;
          ctx.arc(x + w * (M ? 1 - fx : fx), y + h * (0.2 + 0.6 * c.cy), c.r * Math.min(w, h) * 0.6, 0, Math.PI * 2);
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
          RX(Math.min(d.start.x, d.cur.x), Math.abs(d.cur.x - d.start.x)),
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
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left - cr.x) / cr.w));
    return {
      x: mirrorRef.current ? 1 - fx : fx,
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
    // A finger needs a bigger target than a mouse pointer.
    const tol = e.pointerType === "touch" ? 24 : 10;
    const handleTol = { x: tol / p.px, y: tol / p.py };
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

  /** The browser took the gesture over (e.g. to scroll): drop the drag. */
  const onPointerCancel = () => {
    dragRef.current = null;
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

  // In Instant mode the camera is meant to move: "view changed" is no problem there.
  const shownIssue = health.issue === "moved" && (instant || tables.length === 0) ? null : health.issue;

  const statusChip =
    vision.modelStatus === "ready" ? (
      <span className="chip border border-emerald-300 bg-emerald-50 text-emerald-800">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
        COCO-SSD · {vision.backend}
        {extras.people === "ready" && !(mode === "webcam" && tier === "lite") && " + RT-DETR"}
        {extras.scene === "ready" && !(mode === "webcam" && tier === "lite") && " + SigLIP2"}
        {mode === "webcam" && tier === "lite" && " · Lite"}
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
        <button className="ml-1 font-semibold underline underline-offset-2" onClick={loadModels}>
          Retry
        </button>
      </span>
    ) : null;

  return (
    <div className="space-y-3">
      {mode === "webcam" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Video source" className="flex flex-wrap gap-1 rounded-xl border border-black/[0.08] bg-[#F6F6F4] p-1">
              {SOURCE_TABS.filter((t) => t.kind !== "screen" || caps.screen).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.kind}
                    role="tab"
                    aria-selected={kind === t.kind}
                    onClick={() => chooseKind(t.kind)}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition sm:text-sm ${
                      kind === t.kind ? "bg-[#18181B] text-white shadow-sm" : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>
            <label className="ml-auto flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2 py-1 text-xs text-zinc-700" title="Lite: fast detector only, 720p, ~5 passes/s (phones, slow networks). Full: adds the accuracy models (84 MB once), 1080p.">
              <Gauge className="h-3.5 w-3.5" />
              Quality
              <select className="bg-transparent font-medium outline-none" value={perf} onChange={(e) => choosePerf(e.target.value as PerfMode)}>
                <option value="auto">Auto ({autoTier === "lite" ? "Lite" : "Full"})</option>
                <option value="lite">Lite</option>
                <option value="full">Full</option>
              </select>
            </label>
          </div>
          {kind === "url" && (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void startUrl(streamUrl, urlFormat);
              }}
            >
              <input
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://camera.example/stream.m3u8"
                aria-label="Camera stream address"
                className="min-w-0 flex-1 basis-64 rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 outline-none focus:border-black/40 sm:text-sm"
                value={streamUrl}
                onChange={(e) => setStreamUrl(e.target.value)}
              />
              <select
                aria-label="Stream format"
                className="rounded-lg border border-black/15 bg-white px-2 py-1.5 text-xs text-zinc-800 sm:text-sm"
                value={urlFormat}
                onChange={(e) => setUrlFormat(e.target.value as UrlFormat)}
              >
                <option value="auto">Format: auto</option>
                <option value="hls">HLS (.m3u8)</option>
                <option value="mjpeg">MJPEG</option>
                <option value="video">MP4 / WebM</option>
                <option value="snapshot">JPEG snapshot</option>
              </select>
              <button type="submit" className="btn-primary !py-1.5 text-xs sm:text-sm" disabled={camState === "starting"}>
                <Link2 className="h-4 w-4" />
                Connect
              </button>
              <p className="w-full text-[11px] text-zinc-500">
                Any http(s) camera stream: HLS, MJPEG, MP4/WebM or a JPEG snapshot address. RTSP-only cameras, and cameras that need a login,
                go through a small bridge such as go2rtc or MediaMTX. The stream is analysed in this tab and never uploaded.
              </p>
            </form>
          )}
          {kind === "screen" && (
            <p className="text-[11px] text-zinc-500">
              Open your CCTV / NVR viewer full-screen on one camera, press Share screen and pick that window. Works in desktop Chrome, Edge,
              Firefox and Safari.
            </p>
          )}
          {kind === "camera" && !caps.camera && (
            <p className="text-[11px] text-amber-700">
              This browser does not allow camera access here (it needs https:// or localhost). Use an IP stream or a video file instead.
            </p>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,.mp4,.webm,.mov,.m4v,.mkv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void startFile(f);
            }}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {mode === "demo" && (
          <button className="btn-ghost !py-1.5 text-xs sm:text-sm" onClick={loadDemo}>
            <Film className="h-4 w-4 text-emerald-300" />
            Reload Café CCTV
          </button>
        )}
        {mode === "webcam" && (
          <>
            {hasVideo || camState === "starting" ? (
              <button
                className="btn-ghost !py-1.5 text-xs sm:text-sm"
                onClick={() => {
                  teardownSource();
                  setCamState("idle");
                }}
              >
                <CameraOff className="h-4 w-4 text-rose-300" />
                Stop
              </button>
            ) : kind === "camera" ? (
              <button className="btn-primary !py-1.5 text-xs sm:text-sm" disabled={!caps.camera} onClick={() => void startCamera({ deviceId, face: facing })}>
                <Camera className="h-4 w-4" />
                Start camera
              </button>
            ) : kind === "screen" ? (
              <button className="btn-primary !py-1.5 text-xs sm:text-sm" disabled={!caps.screen} onClick={() => void startScreen()}>
                <MonitorUp className="h-4 w-4" />
                Share screen
              </button>
            ) : kind === "file" ? (
              <button className="btn-primary !py-1.5 text-xs sm:text-sm" onClick={() => fileInputRef.current?.click()}>
                <FileVideo className="h-4 w-4" />
                Open video
              </button>
            ) : null}
            {kind === "camera" &&
              (cams.length > 1 ? (
                <label className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2 py-1 text-xs text-zinc-700 sm:text-sm">
                  <SwitchCamera className="h-4 w-4 shrink-0" />
                  <span className="sr-only">Camera</span>
                  <select
                    className="max-w-[11rem] truncate bg-transparent outline-none"
                    value={deviceId ?? ""}
                    onChange={(e) => void startCamera({ deviceId: e.target.value })}
                  >
                    {cams.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <button
                  className="btn-ghost !py-1.5 text-xs sm:text-sm"
                  disabled={!caps.camera}
                  onClick={() => {
                    const f = facing === "environment" ? "user" : "environment";
                    setFacing(f);
                    void startCamera({ face: f });
                  }}
                >
                  <SwitchCamera className="h-4 w-4" />
                  {facing === "environment" ? "Back" : "Front"} camera
                </button>
              ))}
            {kind === "file" && fileName && hasVideo && (
              <span className="max-w-[12rem] truncate text-xs text-zinc-600" title={fileName}>
                {fileName}
              </span>
            )}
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
          {mode === "webcam" && hasVideo && camInfo && camInfo.w > 0 && (
            <span className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700" title="Camera resolution and frame rate">
              {camInfo.w}×{camInfo.h}
              {camInfo.fps ? ` · ${camInfo.fps} fps` : ""}
            </span>
          )}
          {mode === "webcam" && hasVideo && <PictureChip issue={shownIssue} muted={muted} gain={health.gain} />}
        </div>
      </div>

      {/* HUD Viewport Frame (kept dark so CCTV bounding boxes & optical zoom labels pop) */}
      <div
        ref={stageRef}
        className="relative mx-auto w-full overflow-hidden rounded-xl border border-black/15 bg-[#09090B] shadow-md"
        style={{ aspectRatio: String(aspect), maxHeight: "62vh", maxWidth: `calc(62vh * ${aspect})` }}
        onDragOver={(e) => {
          if (mode === "webcam" && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (mode !== "webcam") return;
          const f = e.dataTransfer.files?.[0];
          if (!f) return;
          e.preventDefault();
          setKind("file");
          rememberSource({ kind: "file" });
          void startFile(f);
        }}
      >
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-fill"
          style={mirror ? { transform: "scaleX(-1)" } : undefined}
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
          // Touch: while drawing or editing a zone the finger draws instead of scrolling the page.
          className={`absolute inset-0 h-full w-full ${drawMode ? "cursor-crosshair" : "cursor-default"} ${drawMode || selected ? "touch-none" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        />
        {mode === "webcam" && hasVideo && (muted || (shownIssue && shownIssue !== "dark")) && (
          <div
            role="status"
            className={`absolute inset-x-2 top-2 z-10 rounded-lg border px-3 py-2 text-xs shadow-lg backdrop-blur ${
              muted || shownIssue === "covered" || shownIssue === "frozen"
                ? "border-red-300/60 bg-red-950/85 text-red-50"
                : "border-amber-300/60 bg-amber-950/85 text-amber-50"
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{muted ? "Camera paused by the device" : ISSUE_TEXT[shownIssue!].title}</div>
                <div className="opacity-90">
                  {muted ? "Another app, a call or the system paused the camera. Tables are held until the picture returns." : ISSUE_TEXT[shownIssue!].hint}
                </div>
                {!muted && shownIssue === "moved" && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button className="rounded-md bg-white px-2 py-1 font-semibold text-zinc-900" disabled={!!scan} onClick={() => void runAutoScan()}>
                      Re-scan tables
                    </button>
                    <button className="rounded-md border border-white/40 px-2 py-1 font-semibold text-white" onClick={keepZones}>
                      Zones are still right
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {!hasVideo && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-zinc-400">
            {mode === "webcam" &&
              (camState === "starting" ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
                  {kind === "url"
                    ? "Connecting to the stream…"
                    : kind === "screen"
                      ? "Pick the window or screen to share…"
                      : kind === "file"
                        ? "Opening the video…"
                        : "Starting the camera… allow camera access if the browser asks."}
                </span>
              ) : camState === "lost" ? (
                <span className="flex max-w-md flex-col items-center gap-3">
                  <span>{camError}</span>
                  <button
                    className="btn-primary !py-1.5 text-xs"
                    onClick={() =>
                      void (kind === "screen" ? startScreen() : kind === "url" ? startUrl(streamUrl, urlFormat) : startCamera({ deviceId, face: facing }))
                    }
                  >
                    <RefreshCcw className="h-4 w-4" />
                    {kind === "screen" ? "Share again" : kind === "url" ? "Reconnect now" : "Reconnect camera"}
                  </button>
                </span>
              ) : (
                <span className="max-w-md">
                  {camError ??
                    (kind === "url"
                      ? "Enter the camera's stream address above and press Connect."
                      : kind === "screen"
                        ? "Press Share screen and pick the window that shows the camera."
                        : kind === "file"
                          ? "Open a recording (.mp4, .webm, .mov) or drop it here. It plays in a loop and never leaves this device."
                          : "Start the camera. For fixed table zones, mount a phone or webcam high up, pointing down at the tables, and keep it still. Instant mode lets you point the camera and detect.")}
                </span>
              ))}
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

/** The picture's health, at a glance. */
function PictureChip({ issue, muted, gain }: { issue: HealthReport["issue"]; muted: boolean; gain: number }) {
  const bad = muted || issue === "covered" || issue === "frozen";
  const warn = !bad && (issue === "moved" || issue === "blurry");
  const short: Record<NonNullable<HealthReport["issue"]>, string> = {
    covered: "no picture",
    frozen: "frozen",
    moved: "view changed",
    blurry: "blurry",
    dark: `low light · boosted ${gain.toFixed(1)}x`,
  };
  const text = `Picture: ${muted ? "paused" : issue === null ? "good" : short[issue]}`;
  return (
    <span
      className={`chip border ${
        bad ? "border-red-300 bg-red-50 text-red-800" : warn || issue === "dark" ? "border-amber-300 bg-amber-50 text-amber-800" : "border-emerald-300 bg-emerald-50 text-emerald-800"
      }`}
      title={issue ? ISSUE_TEXT[issue].hint : "Bright, sharp and steady: frames are used as evidence"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${bad ? "bg-red-600" : warn || issue === "dark" ? "bg-amber-500" : "bg-emerald-600"}`} />
      {text}
    </span>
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
