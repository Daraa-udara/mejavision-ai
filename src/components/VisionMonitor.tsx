"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bug,
  Camera,
  CameraOff,
  Crosshair,
  Eye,
  Film,
  FileVideo,
  Gauge,
  Link2,
  PenLine,
  Pause,
  Play,
  ClipboardList,
  Sparkles,
  MonitorUp,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCcw,
  ChevronDown,
  ScanSearch,
  ShieldCheck,
  Activity,
  Settings2,
  SlidersHorizontal,
  Timer,
  SwitchCamera,
  Trash2,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { floorEngine } from "@/lib/floorEngine";
import { getState, setState, useStore } from "@/lib/store";
import { EVENT_TEXT } from "@/lib/eventText";
import { DEMO_H, DEMO_QUADS, DEMO_SRC, DEMO_W, demoZones } from "@/lib/cafeCctv";
import { CvEngine, type EngineDiagnostics } from "@/lib/cv/cvEngine";
import { aiVerifyNote, verifyConfigured, verifyTable } from "@/lib/cv/verifyClient";
import { inPoly, polyBounds, type Quad } from "@/lib/cv/geometry";
import { MAX_ZONES, loadZones, moveQuad, moveVertex, quadAt, quadFromRect, quadsFromTables, saveZones } from "@/lib/cv/zones";
import { PHASE_TEXT, drawOverlay, liveCounts, mainSeconds, mmss, quadOf } from "@/components/vision/drawOverlay";
import SlaAlerts from "@/components/SlaAlerts";
import FootageReportView from "@/components/FootageReportView";
import { buildFootageReport } from "@/lib/footageReport";
import { LIMITS } from "@/lib/timing";
import { useViewMode } from "@/components/vision/useViewMode";
import { useFloorStore } from "@/store/useFloorStore";
import { STATUS_META } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { guestsNow } from "@/lib/tableSnapshot";
import { formatWallTime } from "@/lib/wallTime";
import { formatClock } from "@/lib/economics";
import type { TableState } from "@/lib/types";
import { DEFAULT_LIVE_OPTIONS, GROUPS, GROUP_META, type LiveVisionOptions, type VisionGroup } from "@/lib/visionClasses";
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

type Mode = "demo" | "webcam";

/** Where the video's pixels actually land inside the element (handles any letterbox). */
function contentRect(video: HTMLVideoElement, el: { width: number; height: number }) {
  const vw = video.videoWidth || DEMO_W,
    vh = video.videoHeight || DEMO_H;
  const s = Math.min(el.width / vw, el.height / vh);
  const w = vw * s,
    h = vh * s;
  return { x: (el.width - w) / 2, y: (el.height - h) / 2, w, h };
}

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

const LIVE_KEY = "mejavision-live-vision";
type LiveUi = LiveVisionOptions & { show: Record<VisionGroup, boolean> };
const DEFAULT_LIVE_UI: LiveUi = { ...DEFAULT_LIVE_OPTIONS, show: { person: true, table: true, chair: true, utensil: true, food: true, personal: true } };

type Drag =
  | { kind: "vertex"; id: string; i: number }
  | { kind: "move"; id: string; start: { x: number; y: number }; quad: Quad }
  /** + Add Table: a rectangle dragged out on the video. */
  | { kind: "draw"; start: { x: number; y: number } };

const ZONE_KEY_SEP = "|";
const DEMO_CALIBRATION = "restaurant camera calibration (fixed mount)";
/** Saved zones are per source; the demo's are per clip too (zones drawn on another clip never come back). */
const zoneScope = (mode: string) => (mode === "demo" ? `demo:${DEMO_SRC}` : mode);
/** The same zones, corner for corner (within 0.2% of the picture). */
const sameZones = (a: Quad[], b: Quad[]) =>
  a.length === b.length && a.every((q, i) => q.every((p, j) => Math.abs(p.x - b[i][j].x) < 0.002 && Math.abs(p.y - b[i][j].y) < 0.002));
const quadSig = (t: TableState) => `${t.id}:${quadOf(t).map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(";")}`;

import type { CameraConnectionStatus } from "@/lib/dashboard/uxHelpers";

/** The AI dish check (server route). Silent on any failure: the camera works without it. */
export default function VisionMonitor({
  mode,
  onCameraStatusChange,
  hideEmbeddedAlerts = false,
}: {
  mode: Mode;
  onCameraStatusChange?: (status: CameraConnectionStatus) => void;
  hideEmbeddedAlerts?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** The live CV engine: detection in a worker, tracking, surface check (cv/cvEngine.ts). */
  const engineRef = useRef<CvEngine | null>(null);
  const [diag, setDiag] = useState<EngineDiagnostics | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const selectedRef = useRef<string | null>(null);

  const [aspect, setAspect] = useState(16 / 9);
  const [hasVideo, setHasVideo] = useState(false);
  const hasVideoRef = useRef(false);
  hasVideoRef.current = hasVideo;
  const [scan, setScan] = useState<{ p: number; label: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editing;
  /** + Add Table armed: the next drag on the video draws a new table zone. */
  const [drawing, setDrawing] = useState(false);
  /** The rectangle being dragged out (drawn by the overlay loop). */
  const draftRef = useRef<Quad | null>(null);
  /** The "picture is blurry" pill was closed (until the picture is sharp again). */
  const [blurDismissed, setBlurDismissed] = useState(false);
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
  // The "webcam" mode is the Footage Report: it starts on a recording.
  const [kind, setKind] = useState<SourceKind>("file");
  const kindRef = useRef<SourceKind>("file");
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
  // Live camera calibration: confidence, overlay groups, cutlery
  const [liveUi, setLiveUi] = useState<LiveUi>(DEFAULT_LIVE_UI);
  const liveUiRef = useRef<LiveUi>(DEFAULT_LIVE_UI);
  liveUiRef.current = liveUi;
  const [calOpen, setCalOpen] = useState(false);
  // Dev / calibration only: `await __mejavisionInspect()` in the console logs
  // every raw stage-1 and stage-2 box on the frame on screen (pause the video
  // first), with its score and why it was kept or dropped. Not exposed in a
  // production page unless the calibration panel is open or ?debug=1 is set.
  useEffect(() => {
    const allowed = process.env.NODE_ENV !== "production" || calOpen || new URLSearchParams(window.location.search).has("debug");
    if (!allowed) return;
    const w = window as Window & { __mejavisionInspect?: () => Promise<unknown> };
    w.__mejavisionInspect = async () => {
      const eng = engineRef.current;
      if (!eng) throw new Error("no vision engine running");
      const rows = await eng.inspectFrame();
      console.table(rows.map((r) => ({ ...r, bbox: r.bbox.join(",") })));
      return rows;
    };
    return () => {
      delete w.__mejavisionInspect;
    };
  }, [calOpen]);
  // Picture health (live camera only)
  const healthMon = useRef(new CameraHealth());
  const healthRef = useRef<HealthReport>(HEALTHY);
  const [health, setHealth] = useState<HealthReport>(HEALTHY);
  /** Clean View (default, for judges and managers) or Debug CV (raw detections, scores, latency, calibration). */
  const [view, setView] = useViewMode();
  const viewRef = useRef(view);
  viewRef.current = view;
  const debug = view === "debug";
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  /** Live Camera: the Input Source dropdown (camera, IP stream, screen, file, quality). */
  const [srcOpen, setSrcOpen] = useState(false);
  const srcRef = useRef<HTMLDivElement>(null);
  useDismiss(srcOpen, srcRef, () => setSrcOpen(false));
  const [clip, setClip] = useState({ t: 0, dur: 0, replay: 1, paused: false, loop: true });
  /** Footage Report: the clip played to its end, or the owner asked for the report early. */
  const [footageEnded, setFootageEnded] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  /** Where in the video each SLA alert happened (seconds). */
  const alertAtRef = useRef<Record<string, number>>({});
  /** Whether the server has a vision AI key (null until asked, or unknown). */
  const [aiKeyConfigured, setAiKeyConfigured] = useState<boolean | null>(null);
  const aiKeyRef = useRef<boolean | null>(null);
  aiKeyRef.current = aiKeyConfigured;
  const [needsPlay, setNeedsPlay] = useState(false);
  const replayRef = useRef(1);
  const vision = useStore((s) => s.vision);
  const tableCount = useStore((s) => s.tables.length);
  const tables = useStore((s) => s.tables);
  const zoneSig = tables.map(quadSig).join(ZONE_KEY_SEP);
  const alerts = useFloorStore((s) => s.alerts);
  const allTurns = useFloorStore((s) => s.turns);
  const kpis = useFloorStore((s) => s.kpis);
  const slaSec = useFloorStore((s) => s.settings.slaSeconds);
  const avgCheckIdr = useFloorStore((s) => s.settings.avgCheckIdr);

  selectedRef.current = selected;

  useEffect(() => {
    mountedRef.current = true;
    setCaps(capabilities());
    setAutoTier(autoPerf());
    try {
      setDeviceId(localStorage.getItem(CAMERA_KEY));
      const saved = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "{}") as SavedSource;
      // The saved input kind is not restored: the Footage Report always opens on "Video file".
      if (saved.url) setStreamUrl(saved.url);
      if (saved.format) setUrlFormat(saved.format);
      if (saved.perf) setPerf(saved.perf);
      const lv = JSON.parse(localStorage.getItem(LIVE_KEY) ?? "null") as Partial<LiveUi> | null;
      if (lv) setLiveUi({ ...DEFAULT_LIVE_UI, ...lv, show: { ...DEFAULT_LIVE_UI.show, ...(lv.show ?? {}) } });
    } catch {
      /* storage blocked or unreadable */
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useDismiss(menuOpen, menuRef, () => setMenuOpen(false));

  // ---- CV engine ------------------------------------------------------------
  const startEngine = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    let eng = engineRef.current;
    if (!eng) {
      let lastDiag = 0;
      eng = new CvEngine({
        video,
        tier: () => tierRef.current,
        // D-FINE-L on the zoomed table crops (full tier, WebGPU only): far cups
        // and glasses the small model misses. 63 MB, loaded once.
        cropModel: () => "l",
        getTables: () => getState().tables.map((t) => ({ id: t.id, name: t.name, quad: quadOf(t) })),
        getPhase: (id) => getState().tables.find((t) => t.id === id)?.cv?.phase,
        getSettings: () => liveUiRef.current,
        // A covered, black, frozen or paused camera is no evidence: the
        // tables are held as they are instead of reading "nobody there" as
        // "the guests left".
        isUsable: () => mode !== "webcam" || (healthRef.current.usable && !mutedRef.current),
        getGain: () => (mode === "webcam" ? healthRef.current.gain : 1),
        onObservations: (obs) => floorEngine.setCvObservations(obs),
        onDiagnostics: (d) => {
          const now = performance.now();
          if (d.status === "ready" && now - lastDiag < 400) return;
          lastDiag = now;
          if (!mountedRef.current) return;
          setDiag(d);
          setState(
            (s) => ({
              vision: {
                ...s.vision,
                modelStatus: d.status === "ready" ? "ready" : d.status === "error" ? "error" : "loading",
                backend: d.backend || s.vision.backend,
                inferenceMs: d.stage1Ms + d.stage2Ms,
                loopFps: d.fps,
                error: d.error ?? null,
              },
            }),
            false,
          );
        },
        // A recording looped back to its start: the end of the clip (an
        // empty seat, a glass left behind) must not carry over onto guests
        // who are sitting there again.
        onLoop: () => {
          const replay = ++replayRef.current;
          floorEngine.resetTableStates(
            mode === "demo" ? `demo clip replay ${replay}: tables, turns and KPIs start fresh` : `video looped (replay ${replay}): tables, turns and KPIs start fresh`,
            true,
            false, // automatic: not written to the audit log
          );
          setClip((c) => ({ ...c, replay }));
        },
        verify: verifyTable,
        // No key on the server: the engine never sends a check (and never shows an error for it).
        aiAvailable: () => aiKeyRef.current !== false,
      });
      engineRef.current = eng;
    }
    eng.start();
  }, [mode]);

  const stopEngine = () => engineRef.current?.stop();

  // AI Dish Verify on: ask the server once whether it has a key (local-only otherwise).
  useEffect(() => {
    if (!liveUi.aiVerify || aiKeyConfigured !== null) return;
    let live = true;
    void verifyConfigured().then((c) => {
      if (live && c !== null) setAiKeyConfigured(c);
    });
    return () => {
      live = false;
    };
  }, [liveUi.aiVerify, aiKeyConfigured]);
  const aiNote = aiVerifyNote(liveUi.aiVerify, aiKeyConfigured);
  /** Whether anything can leave this device: AI Dish Verify on, and the server not known to lack a key. */
  const cloudAssist = liveUi.aiVerify && aiKeyConfigured !== false;

  // The worker ends with the view (and a recording's frozen clock with it).
  useEffect(
    () => () => {
      engineRef.current?.dispose();
      floorEngine.stopFootage();
    },
    [],
  );

  // Lite ↔ Full: the engine restarts its worker with the other model.
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !hasVideo) return;
    eng.stop();
    eng.start();
  }, [tier, hasVideo]);

  /** Table tops from the tables the detector sees now (at most 8). */
  const autoSnap = useCallback(
    (quiet = false) => {
      const found = engineRef.current?.recentTables() ?? [];
      const quads = quadsFromTables(found);
      if (!quads.length) {
        if (!quiet) flash("No table detected in view yet. Add a zone and drag its corners onto the table.");
        return false;
      }
      engineRef.current?.resetEvidence();
      floorEngine.setQuads(quads, `auto-snap: ${quads.length} detected table${quads.length === 1 ? "" : "s"}`);
      setSelected(null);
      if (!quiet) flash(`Snapped ${quads.length} zone${quads.length === 1 ? "" : "s"} to the detected tables.`);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onVideoReady = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    setAspect(v.videoWidth / v.videoHeight);
    setHasVideo(true);
    if (mode === "demo") {
      // The demo clip's zones: the ones saved for THIS clip on this device, or
      // its calibration. A floor left over from another clip (or the showcase
      // floor) is replaced, so its zones never sit on the wrong tables.
      const { quads: want, restored } = demoZones(loadZones(zoneScope(mode)));
      if (!sameZones(getState().tables.map(quadOf), want))
        floorEngine.setQuads(want, restored ? "zones restored on this device" : DEMO_CALIBRATION);
    } else if (getState().tables.length === 0 && kindRef.current !== "file") {
      // (A new recording is scanned for its own tables: another camera's zones would sit on the wrong spots.)
      const saved = loadZones(zoneScope(mode));
      if (saved) floorEngine.setQuads(saved, "zones restored on this device");
    }
    startEngine();
  }, [startEngine, mode]);

  // Scanning: no zones on a live picture. Nothing is made up: a table seen
  // steadily for ~1.5 s (10-15 passes) is snapped, its outline averaged over
  // those passes, and locked (guests and dishes never move it afterwards).
  // Until then the view stays at 0 zones and offers + Add Table.
  const scanning = mode === "webcam" && hasVideo && tables.length === 0;
  useEffect(() => {
    if (!scanning || drawing || diag?.status !== "ready") return;
    const id = window.setInterval(() => {
      const eng = engineRef.current;
      if (!eng || getState().tables.length > 0) return;
      const quads = quadsFromTables(eng.steadyTables());
      if (!quads.length) return;
      eng.resetEvidence();
      floorEngine.setQuads(quads, `auto-snap: ${quads.length} table${quads.length === 1 ? "" : "s"} seen steadily for 1.5 s, locked`);
      flash(`Found ${quads.length} table${quads.length === 1 ? "" : "s"}: zone${quads.length === 1 ? "" : "s"} locked. Edit Zones to adjust.`);
    }, 300);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning, drawing, diag?.status]);

  // Zones are remembered on this device for this view.
  useEffect(() => {
    if (!hasVideo || !tables.length || (mode === "webcam" && kindRef.current === "file")) return;
    saveZones(zoneScope(mode), getState().tables.map(quadOf));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneSig, hasVideo, mode]);

  const applyCalibratedZones = () => {
    engineRef.current?.resetEvidence();
    floorEngine.setQuads(DEMO_QUADS, DEMO_CALIBRATION);
    setSelected(null);
  };

  // An SLA alert gets a small picture of its table.
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !hasVideo) return;
    for (const a of alerts) {
      if (a.thumb || (a.status !== "open" && a.status !== "dispatched")) continue;
      const t = getState().tables.find((x) => x.id === a.tableId);
      const jpeg = t ? eng.snapshot(quadOf(t), 160) : null;
      if (jpeg) useFloorStore.getState().attachAlertThumb(a.id, jpeg);
    }
  }, [alerts, hasVideo]);

  // Footage Report: each alert remembers where in the video it happened.
  useEffect(() => {
    const v = videoRef.current;
    if (mode !== "webcam" || kindRef.current !== "file" || !v || !hasVideo) return;
    for (const a of alerts) if (alertAtRef.current[a.id] === undefined) alertAtRef.current[a.id] = v.currentTime;
  }, [alerts, hasVideo, mode]);

  // "Mark Cleared" on a cleaning alert: once staff step away, the cleared
  // table top is the new empty reference (no phantom dish from an old one).
  const clearedRef = useRef(new Set<string>());
  useEffect(() => {
    for (const a of alerts) {
      if (a.kind !== "CLEANING_SLA" || a.status !== "cleared" || clearedRef.current.has(a.id)) continue;
      clearedRef.current.add(a.id);
      window.setTimeout(() => engineRef.current?.calibrateEmpty([a.tableId]), 2500);
    }
  }, [alerts]);

  // ---- sources --------------------------------------------------------------
  const teardownSource = () => {
    startSeq.current++; // a camera still starting is stopped as soon as it arrives
    stopEngine();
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
    setClip({ t: 0, dur: 0, replay: 1, paused: false, loop: true });
    // Reloading restarts the clip at 0:00: the tables start fresh with it.
    if (getState().tables.length) floorEngine.resetTableStates("café CCTV reloaded: tables, turns and KPIs start fresh", true);
    const v = videoRef.current!;
    v.loop = true;
    v.src = DEMO_SRC;
    playDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clip clock for the chip on the video.
  // Clip clock (Demo CCTV and a test video): position, pause, loop.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !(mode === "demo" || kind === "file")) return;
    let lastUi = -1;
    const onTime = () => {
      const t = v.currentTime;
      if (Math.abs(t - lastUi) >= 0.25) {
        lastUi = t;
        setClip((c) => ({ ...c, t, dur: v.duration || c.dur }));
      }
    };
    const onPlayState = () => setClip((c) => ({ ...c, paused: v.paused, loop: v.loop }));
    // Footage Report: the recording played to its end.
    const onEnded = () => {
      if (mode === "webcam" && !v.loop) setFootageEnded(true);
    };
    v.addEventListener("ended", onEnded);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("play", onPlayState);
    v.addEventListener("pause", onPlayState);
    onPlayState();
    return () => {
      v.removeEventListener("ended", onEnded);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("play", onPlayState);
      v.removeEventListener("pause", onPlayState);
    };
  }, [mode, kind, hasVideo]);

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
    setFootageEnded(false);
    setReportOpen(false);
    alertAtRef.current = {};
    // Footage Report: this recording is a session of its own (its own tables, visits and alerts).
    floorEngine.startFootage(file.name);
    const v = videoRef.current!;
    try {
      const stop = await attachFile(v, file);
      if (seq !== startSeq.current || !mountedRef.current) {
        stop();
        return;
      }
      // Played once: the report is written when it ends.
      v.loop = false;
      setClip((c) => ({ ...c, loop: false }));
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
    if (k !== "file") floorEngine.stopFootage();
    setFootageEnded(false);
    setReportOpen(false);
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

  // Cameras already allowed on this site are listed before Start camera, so the picker shows only on a device with 2+.
  useEffect(() => {
    if (mode === "webcam") void refreshCameras();
  }, [mode, refreshCameras]);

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

  // The blur pill comes back if the picture goes soft again after being sharp.
  useEffect(() => {
    if (health.issue !== "blurry") setBlurDismissed(false);
  }, [health.issue]);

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
        if (mode === "webcam" && prev > 1 !== a > 1 && getState().tables.length) healthMon.current.flagViewChange();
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

  const updateLive = (patch: Partial<LiveUi>) => {
    setLiveUi((prev) => {
      const next = { ...prev, ...patch, show: { ...prev.show, ...(patch.show ?? {}) } };
      try {
        localStorage.setItem(LIVE_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked */
      }
      return next;
    });
  };

  /** The table to act on: the selected zone, or the only one. */
  const targetTable = () => {
    const ts = getState().tables;
    return ts.find((t) => t.id === selected) ?? (ts.length === 1 ? ts[0] : null);
  };

  const flash = (label: string) => {
    setScan({ p: 1, label });
    setTimeout(() => setScan(null), 3500);
  };

  const resetTimer = () => {
    const t = targetTable();
    if (!t) return flash("Select a table zone first (tap it on the video).");
    engineRef.current?.resetEvidence();
    floorEngine.resetTable(t.id);
    flash(`${t.name}: timer reset.`);
  };

  /** The selected table (or every empty one) looks empty now: that look is its reference. */
  const calibrateEmpty = () => {
    const eng = engineRef.current;
    if (!eng) return;
    const t = targetTable();
    const ids = t ? [t.id] : getState().tables.filter((x) => !x.cv || x.cv.phase === "EMPTY").map((x) => x.id);
    const { done, busy } = eng.calibrateEmpty(ids);
    const busyNames = getState().tables.filter((x) => busy.includes(x.id)).map((x) => x.name);
    if (!done.length)
      return flash(busyNames.length ? `${busyNames.join(", ")}: someone is at the table. Calibrate once it is clear.` : "The table tops have not been seen yet: wait a second and try again.");
    const names = getState().tables.filter((x) => done.includes(x.id)).map((x) => x.name);
    flash(`${names.length > 3 ? `${names.length} tables` : names.join(", ")}: empty table top recorded.`);
  };

  /** + Add Table: the next drag on the video draws the table top (a tap drops a default-size one there). */
  const addZone = () => {
    if (getState().tables.length >= MAX_ZONES) return flash(`At most ${MAX_ZONES} table zones on one camera.`);
    setMenuOpen(false);
    setSelected(null);
    setEditing(true);
    setDrawing(true);
  };

  /** The drawn rectangle (or a tap) becomes a new table zone, selected for adjusting. */
  const finishDraw = (start: { x: number; y: number }, end: { x: number; y: number }) => {
    const ts = getState().tables;
    const q = quadFromRect(start, end) ?? quadAt(end.x, end.y);
    floorEngine.addZone(polyBounds(q), q);
    const added = getState().tables.find((t) => !ts.some((o) => o.id === t.id));
    if (added) setSelected(added.id);
    setDrawing(false);
  };

  // Esc cancels + Add Table.
  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      draftRef.current = null;
      dragRef.current = null;
      setDrawing(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawing]);

  /** The camera view changed: unlock every zone and scan for the tables again (no made-up zone). */
  const resnap = () => {
    engineRef.current?.resetEvidence();
    floorEngine.setQuads([], "camera view changed: zones unlocked, scanning for tables");
    saveZones(zoneScope(mode), []);
    setSelected(null);
    setEditing(false);
    setDrawing(false);
    keepZones();
  };

  /** The view changed but the zones are still right (or were fixed by hand): accept the current view. */
  const keepZones = () => {
    healthMon.current.resetReference();
    const r = { ...healthRef.current, issue: healthRef.current.issue === "moved" ? null : healthRef.current.issue };
    healthRef.current = r;
    setHealth(r);
  };

  // ---- overlay canvas sizing (DPR capped at <= 1.5 to prevent 4x-9x pixel blowup on HiDPI screens) ----
  useEffect(() => {
    const stage = stageRef.current,
      canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = stage.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // ---- Visibility-gated overlay render loop (60fps while dragging/editing, ~30fps monitoring, paused off-screen/hidden) ----
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let inView = true;
    let lastDrawMs = 0;
    const sizeScratch = { width: 0, height: 0 };

    const draw = (now: number) => {
      if (!inView || document.hidden) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(draw);

      const video = videoRef.current;
      if (!video || !hasVideoRef.current) return;

      const interactive = editingRef.current || dragRef.current !== null;
      if (!interactive && now - lastDrawMs < 32) return;
      lastDrawMs = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeScratch.width = canvas.width / dpr;
      sizeScratch.height = canvas.height / dpr;
      const cr = contentRect(video, sizeScratch);
      const eng = engineRef.current;
      drawOverlay(ctx, {
        cr,
        mirror: mirrorRef.current,
        tables: getState().tables,
        dets: eng?.overlay ?? [],
        show: liveUiRef.current.show,
        view: viewRef.current,
        selected: selectedRef.current,
        editing: editingRef.current,
        draft: draftRef.current,
        coarse: coarseRef.current,
        surface: (id) => eng?.surfaceOf(id),
      });
    };

    const start = () => {
      if (!raf && inView && !document.hidden) raf = requestAnimationFrame(draw);
    };
    const stop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const io = new IntersectionObserver(
      ([entry]) => {
        inView = entry.isIntersecting;
        if (inView) start();
        else stop();
      },
      { rootMargin: "0px", threshold: 0.01 },
    );
    io.observe(stage);

    const onVis = () => {
      if (document.hidden) stop();
      else start();
    };
    document.addEventListener("visibilitychange", onVis);
    start();

    return () => {
      stop();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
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

  /** Edit Zones: drag a corner to fit the table top, or drag inside to move it. Otherwise a tap selects. */
  const onPointerDown = (e: React.PointerEvent) => {
    if (!hasVideo) return;
    const p = toNorm(e);
    if (drawing) {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { kind: "draw", start: { x: p.x, y: p.y } };
      draftRef.current = null;
      return;
    }
    const ts = getState().tables;
    // A finger needs a bigger target than a mouse pointer.
    const tol = e.pointerType === "touch" ? 24 : 12;
    if (editing) {
      // Corners first (the selected zone's before the others).
      // Crowded views show handles on the selected zone only: only those can be grabbed.
      const crowded = ts.length > 4 || p.px < 640;
      const order = crowded ? ts.filter((t) => t.id === selected) : [...ts].sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
      for (const t of order) {
        const i = quadOf(t).findIndex((v) => Math.abs((v.x - p.x) * p.px) < tol && Math.abs((v.y - p.y) * p.py) < tol);
        if (i >= 0) {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          setSelected(t.id);
          dragRef.current = { kind: "vertex", id: t.id, i };
          return;
        }
      }
    }
    for (const t of [...ts].reverse()) {
      if (!inPoly(p.x, p.y, quadOf(t))) continue;
      setSelected(t.id);
      if (editing) {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        dragRef.current = { kind: "move", id: t.id, start: p, quad: quadOf(t) };
      }
      return;
    }
    setSelected(null);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toNorm(e);
    if (d.kind === "draw") {
      draftRef.current = quadFromRect(d.start, p);
      return;
    }
    if (d.kind === "vertex") {
      const t = getState().tables.find((x) => x.id === d.id);
      const q = t && moveVertex(quadOf(t), d.i, p);
      if (q) floorEngine.updateQuad(d.id, q);
    } else floorEngine.updateQuad(d.id, moveQuad(d.quad, p.x - d.start.x, p.y - d.start.y));
  };

  /** The browser took the gesture over (e.g. to scroll): drop the drag. */
  const onPointerCancel = () => {
    dragRef.current = null;
    draftRef.current = null;
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    draftRef.current = null;
    if (d?.kind === "draw") {
      const p = toNorm(e);
      finishDraw(d.start, { x: p.x, y: p.y });
      return;
    }
    if (d) engineRef.current?.resetEvidence();
  };

  const shownIssue = health.issue === "moved" && tables.length === 0 ? null : health.issue;
  const selTable = tables.find((t) => t.id === selected) ?? (tables.length === 1 ? tables[0] : null);
  const selSurface = selTable ? engineRef.current?.surfaceOf(selTable.id) : undefined;

  // Report honest camera connection state to the dashboard header (never says "Live" without a stream).
  useEffect(() => {
    if (!onCameraStatusChange) return;
    if (mode !== "webcam") {
      onCameraStatusChange("disconnected");
      return;
    }
    if (camState === "starting") {
      onCameraStatusChange("starting");
      return;
    }
    if (camState === "lost") {
      onCameraStatusChange("lost");
      return;
    }
    if (!hasVideo) {
      const denied = Boolean(camError && /denied|blocked|permission|not allowed/i.test(camError));
      onCameraStatusChange(denied ? "denied" : "disconnected");
      return;
    }
    // A recording is analysed like a camera but is never called "Live".
    if (kind === "file") {
      onCameraStatusChange("footage");
      return;
    }
    onCameraStatusChange(tables.length === 0 ? "no_zones" : "live");
  }, [mode, camState, hasVideo, camError, tables.length, onCameraStatusChange, kind]);

  const statusChip =
    vision.modelStatus === "ready" ? (
      <span
        className={`chip border ${diag?.fallback ? "border-amber-300 bg-amber-50 text-amber-800" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}
        title={diag?.fallback ? `Fallback model: D-FINE could not load on this device. ${diag.fallbackReason ?? ""}`.trim() : diag?.fallbackReason}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${diag?.fallback ? "bg-amber-500" : "bg-emerald-600"}`} />
        {debug ? `${diag?.model || "Detector"} · ${diag?.backend || vision.backend}` : "Detector ready"}
        {diag?.fallback ? " · fallback" : ""}
      </span>
    ) : vision.modelStatus === "loading" ? (
      <span
        className="chip border border-amber-300 bg-amber-50 text-amber-800"
        title={diag?.progress ?? "Loading on-device table detector"}
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        {debug ? (diag?.progress ?? "Loading model") : "Loading table detector…"}
      </span>
    ) : vision.modelStatus === "error" ? (
      <span className="chip border border-red-300 bg-red-50 text-red-800" title={vision.error ?? ""}>
        Detector offline
        <button
          className="ml-1 font-semibold underline underline-offset-2"
          onClick={() => {
            engineRef.current?.dispose();
            engineRef.current = null;
            startEngine();
          }}
        >
          Retry
        </button>
      </span>
    ) : null;

  // Clean View's one status line. Detection runs in this browser; the
  // tooltip says what (if anything) leaves the device.
  const edgeChip = (
    <span
      className="chip border border-emerald-300 bg-emerald-50 text-emerald-800"
      title={`${diag?.model ?? "Detector"} · ${diag?.backend ?? vision.backend}. Detection runs in this browser; no video is uploaded.${
        cloudAssist ? " AI Dish Verify may send a small picture of one table to the server to check for a dish." : " Nothing leaves this device."
      }${diag?.fallback ? " Running the fallback detector on this device." : ""}`}
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${diag?.fallback ? "bg-amber-500" : "bg-emerald-500"}`} />
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${diag?.fallback ? "bg-amber-500" : "bg-emerald-600"}`} />
      </span>
      Edge AI Active · AI {Math.round(diag?.fps ?? vision.loopFps ?? 0)} FPS · {cloudAssist ? "On-Device + Cloud Dish Check" : "On-Device"}
    </span>
  );

  const v = videoRef.current;
  const isFile = mode === "webcam" && kind === "file" && hasVideo;
  const showReport = mode === "webcam" && (footageEnded || reportOpen);
  const footageTurns = useMemo(() => allTurns.filter((t) => t.source === "webcam"), [allTurns]);
  const report = useMemo(
    () =>
      showReport
        ? buildFootageReport({
            clipName: kind === "file" ? fileName : null,
            watchedSec: kind === "file" ? clip.t : getState().clock / 1000,
            ended: footageEnded,
            turns: footageTurns,
            alerts,
            tables,
            kpis,
            slaSec,
            resetTargetSec: LIMITS.resetTargetMinutes * 60,
            alertVideoAt: alertAtRef.current,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showReport, kind, fileName, footageEnded, footageTurns, alerts, tables, kpis, slaSec, Math.floor(clip.t)],
  );
  /** Leave the report and open another recording. */
  const newFootage = () => {
    setFootageEnded(false);
    setReportOpen(false);
    setKind("file");
    fileInputRef.current?.click();
  };

  return (
    <div className="space-y-3">
      {mode === "webcam" && (
        <div className="space-y-2">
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
        {mode === "webcam" && (
          <>
            <div ref={srcRef} className="relative">
              <button
                className={`btn-ghost !py-1.5 text-xs sm:text-sm ${srcOpen ? "!border-black/30" : ""}`}
                aria-haspopup="menu"
                aria-expanded={srcOpen}
                onClick={() => setSrcOpen(!srcOpen)}
                title="Where the picture comes from, and how hard to work on it"
              >
                {(() => {
                  const cur = SOURCE_TABS.find((t) => t.kind === kind) ?? SOURCE_TABS[0];
                  const Icon = cur.icon;
                  return (
                    <>
                      <Icon className="h-4 w-4" />
                      <span className="text-zinc-500">Input:</span> {cur.label}
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                    </>
                  );
                })()}
              </button>
              {srcOpen && (
                <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-black/10 bg-white p-1 shadow-lg">
                  <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Input source</div>
                  {SOURCE_TABS.filter((t) => t.kind !== "screen" || caps.screen).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.kind}
                        role="menuitemradio"
                        aria-checked={kind === t.kind}
                        onClick={() => {
                          setSrcOpen(false);
                          chooseKind(t.kind);
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-zinc-100 sm:text-sm ${
                          kind === t.kind ? "font-semibold text-zinc-900" : "text-zinc-700"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        {t.label}
                        {kind === t.kind && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-emerald-600" />}
                      </button>
                    );
                  })}
                  <label
                    className="mt-1 flex items-center gap-1.5 border-t border-black/[0.06] px-2.5 pb-1 pt-2 text-xs text-zinc-700"
                    title="Lite: the small detector (D-FINE-N), 720p, up to 5 passes/s (phones, slow networks). Full: D-FINE-S, 1080p, up to 10 passes/s."
                  >
                    <Gauge className="h-3.5 w-3.5" />
                    Quality
                    <select className="ml-auto bg-transparent font-medium outline-none" value={perf} onChange={(e) => choosePerf(e.target.value as PerfMode)}>
                      <option value="auto">Auto ({autoTier === "lite" ? "Lite" : "Full"})</option>
                      <option value="lite">Lite</option>
                      <option value="full">Full</option>
                    </select>
                  </label>
                </div>
              )}
            </div>
            {hasVideo && !showReport && (
              <button
                className="btn-primary !py-1.5 text-xs sm:text-sm"
                title={kind === "file" ? "Stop watching here and write the report from what was seen so far" : "Write a report from what the camera has seen so far"}
                onClick={() => {
                  if (kind === "file") v?.pause();
                  setReportOpen(true);
                }}
              >
                <ClipboardList className="h-4 w-4" />
                {kind === "file" ? "Finish report now" : "Report so far"}
              </button>
            )}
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
                Choose video
              </button>
            ) : null}
            {/* A camera picker only when this device has more than one camera. */}
            {kind === "camera" &&
              cams.length > 1 && (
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
              )}
            {kind === "file" && fileName && hasVideo && (
              <span className="max-w-[12rem] truncate text-xs text-zinc-600" title={fileName}>
                {fileName}
              </span>
            )}
            {isFile && v && (
              <span className="flex items-center gap-1">
                <button
                  className="btn-ghost !px-2 !py-1.5 text-xs"
                  aria-label={clip.paused ? "Play" : "Pause"}
                  onClick={() => (v.paused ? void v.play().catch(() => {}) : v.pause())}
                >
                  {clip.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                </button>
                {clip.dur > 0 && (
                  <span className="font-mono text-[11px] text-zinc-600">
                    {formatClock(clip.t * 1000)} / {formatClock(clip.dur * 1000)}
                  </span>
                )}
              </span>
            )}
          </>
        )}
        <div ref={menuRef} className="relative">
          <button
            className={`btn-ghost !py-1.5 text-xs sm:text-sm ${menuOpen ? "!border-black/30" : ""}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
            title="Zones and video settings"
          >
            <Settings2 className="h-4 w-4" />
            Camera settings
          </button>
          {menuOpen && (
            <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-60 rounded-xl border border-black/10 bg-white p-1 shadow-lg">
              {mode === "demo" && (
                <MenuItem
                  icon={<Film className="h-4 w-4 text-emerald-500" />}
                  onClick={() => {
                    setMenuOpen(false);
                    loadDemo();
                  }}
                >
                  Reload Café CCTV
                </MenuItem>
              )}
              {mode === "demo" && (
                <MenuItem
                  icon={<LayoutGrid className="h-4 w-4 text-emerald-500" />}
                  disabled={!hasVideo}
                  title="The 4 table outlines drawn for this fixed restaurant camera"
                  onClick={() => {
                    setMenuOpen(false);
                    applyCalibratedZones();
                  }}
                >
                  Calibrated Zones
                </MenuItem>
              )}
              <MenuItem
                icon={<PenLine className="h-4 w-4" />}
                disabled={!hasVideo}
                onClick={() => {
                  setMenuOpen(false);
                  setEditing(!editing);
                }}
              >
                {editing ? "Done editing" : "Edit Zones"}
              </MenuItem>
              <MenuItem icon={<Plus className="h-4 w-4" />} disabled={!hasVideo || tables.length >= MAX_ZONES} onClick={addZone}>
                Add Table
              </MenuItem>
            </div>
          )}
        </div>
        {editing && (
          <>
            <button
              className="btn-primary !py-1.5 text-xs sm:text-sm"
              aria-pressed
              onClick={() => {
                setEditing(false);
                setDrawing(false);
              }}
            >
              <PenLine className="h-4 w-4" />
              Done editing
            </button>
            <button
              className={`${drawing ? "btn-primary" : "btn-ghost"} !py-1.5 text-xs sm:text-sm`}
              aria-pressed={drawing}
              disabled={tables.length >= MAX_ZONES}
              onClick={() => (drawing ? setDrawing(false) : addZone())}
              title="Drag a rectangle over the table top (any surface: a desk or a counter works too)"
            >
              <Plus className="h-4 w-4" />
              {drawing ? "Cancel Add Table" : "Add Table"}
            </button>
            <button className="btn-ghost !py-1.5 text-xs sm:text-sm" disabled={diag?.status !== "ready"} onClick={() => autoSnap()}>
              <ScanSearch className="h-4 w-4 text-cyan-500" />
              Auto-Snap to Detected Tables
            </button>
          </>
        )}
        {editing && selected && (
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

        <div role="radiogroup" aria-label="Overlay view" className="flex rounded-lg border border-black/[0.08] bg-[#F6F6F4] p-0.5">
          {(
            [
              ["clean", "Clean View", Eye, "Table status at a glance: zones, one label per table, seated guests"],
              ["debug", "Debug CV", Bug, "Every raw detection with its confidence, chairs, model latency and calibration"],
            ] as const
          ).map(([id, label, Icon, hint]) => (
            <button
              key={id}
              role="radio"
              aria-checked={view === id}
              title={hint}
              onClick={() => setView(id)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition sm:text-sm ${
                view === id ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {debug || vision.modelStatus !== "ready" ? statusChip : edgeChip}
          {(debug || scanning) && (
            <span className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700">
              {tableCount} zones{scanning ? " · scanning" : ""}
            </span>
          )}
          {debug && mode === "webcam" && hasVideo && camInfo && camInfo.w > 0 && (
            <span
              className="chip border border-black/[0.08] bg-[#F6F6F4] font-mono text-zinc-700"
              title={`Camera input ${camInfo.w}×${camInfo.h}${camInfo.fps ? ` at ${camInfo.fps} fps` : ""}. The AI analyses ${diag?.fps ? diag.fps.toFixed(1) : "–"} frames per second of it.`}
            >
              {Math.min(camInfo.w, camInfo.h)}p Input · AI {diag?.fps ? diag.fps.toFixed(1) : "–"} FPS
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
          className={`absolute inset-0 h-full w-full ${drawing ? "cursor-crosshair touch-none" : editing ? "cursor-move touch-none" : "cursor-default"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        />
        {/* Only a picture that cannot be used gets a banner; the rest are small pills below. */}
        {mode === "webcam" && hasVideo && (muted || shownIssue === "covered" || shownIssue === "frozen") && (
          <div
            role="status"
            className={`absolute inset-x-2 top-2 z-10 rounded-lg border px-3 py-2 text-xs shadow-lg ${
              muted || shownIssue === "covered" || shownIssue === "frozen"
                ? "border-red-300/60 bg-red-950/95 text-red-50"
                : "border-amber-300/60 bg-amber-950/95 text-amber-50"
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{muted ? "Camera paused by the device" : ISSUE_TEXT[shownIssue!].title}</div>
                <div className="opacity-90">
                  {muted ? "Another app, a call or the system paused the camera. Tables are held until the picture returns." : ISSUE_TEXT[shownIssue!].hint}
                </div>
              </div>
            </div>
          </div>
        )}
        {mode === "webcam" && hasVideo && !muted && (shownIssue === "moved" || (shownIssue === "blurry" && !blurDismissed)) && (
          <div
            role="status"
            className="absolute right-2 top-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full border border-amber-300/50 bg-zinc-950/80 py-1 pl-2.5 pr-1 text-[11px] text-amber-50 shadow-lg backdrop-blur"
            title={ISSUE_TEXT[shownIssue].hint}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            {shownIssue === "moved" ? (
              <>
                <span className="truncate font-medium">View changed</span>
                <button className="rounded-full bg-white px-2 py-0.5 font-semibold text-zinc-900" onClick={resnap}>
                  Re-snap zones
                </button>
                <button className="rounded-full border border-white/30 px-2 py-0.5 font-semibold text-white" onClick={keepZones}>
                  Zones are still right
                </button>
              </>
            ) : (
              <>
                <span className="truncate font-medium">Picture looks soft: clean the lens or refocus</span>
                <button className="rounded-full px-1.5 py-0.5 text-zinc-300 hover:text-white" aria-label="Dismiss" onClick={() => setBlurDismissed(true)}>
                  ✕
                </button>
              </>
            )}
          </div>
        )}
        {scanning && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
            <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border border-white/15 bg-zinc-950/80 px-3 py-2 text-center text-xs text-zinc-100 shadow-xl backdrop-blur">
              {drawing ? (
                <span>Drag over the table top to draw it · Esc to cancel</span>
              ) : (
                <>
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    Scanning for tables…
                  </span>
                  <span className="text-zinc-300">Point the camera at a table to auto-snap, or</span>
                  <button className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-zinc-900" onClick={addZone}>
                    + Add Table
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {drawing && !scanning && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
            <span className="rounded-full bg-zinc-950/80 px-3 py-1.5 text-xs text-zinc-100 shadow-xl">Drag over the table top to draw it · Esc to cancel</span>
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
                          ? (
                            <span className="flex flex-col items-center gap-2.5">
                              <FileVideo className="h-8 w-8 text-zinc-500" />
                              <span className="text-base font-semibold text-zinc-100">Drop a CCTV recording here</span>
                              <span className="text-xs leading-relaxed text-zinc-400">
                                A few minutes from a fixed camera that looks down at the tables works best. MejaVision watches it once, at normal
                                speed, then writes a report: how long guests waited, which table was slowest, tables left dirty and money lost. The
                                video never leaves this device.
                              </span>
                              <button
                                className="flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-sm font-semibold text-zinc-900 shadow-sm transition-colors hover:bg-zinc-200"
                                onClick={() => fileInputRef.current?.click()}
                              >
                                <FileVideo className="h-4 w-4" />
                                Choose video
                              </button>
                              <span className="text-[11px] text-zinc-500">Live camera instead? Change Input to Camera, IP stream or Screen.</span>
                            </span>
                          )
                          : "Start the camera. Mount a phone or webcam high up, pointing down at the tables, and keep it still. Zones snap to the tables it sees.")}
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
          <div className="absolute inset-x-3 bottom-3 rounded-xl border border-white/15 bg-[#18181B]/95 p-3 shadow-xl">
            <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-white">
              <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />
              {scan.label}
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

      {mode === "webcam" && isFile && !showReport && clip.dur > 0 && (
        <div className="rounded-xl border border-black/[0.08] bg-white px-3 py-2 shadow-xs">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-800">
              {clip.paused ? "Paused" : tables.length ? "Watching the footage" : "Looking for tables…"}
              <span className="font-normal text-zinc-500">
                {" "}· {footageTurns.length} visit{footageTurns.length === 1 ? "" : "s"} finished · {alerts.length} problem
                {alerts.length === 1 ? "" : "s"} so far
              </span>
            </span>
            <span className="font-mono text-[11px] text-zinc-500">
              {formatClock(clip.t * 1000)} / {formatClock(clip.dur * 1000)} · report when it ends
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-label="Footage watched" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((clip.t / clip.dur) * 100)}>
            <div className="h-full rounded-full bg-[#EA580C] transition-[width] duration-300" style={{ width: `${Math.min(100, (clip.t / clip.dur) * 100)}%` }} />
          </div>
        </div>
      )}
      {report && (
        <FootageReportView
          report={report}
          slaSec={slaSec}
          avgCheckIdr={avgCheckIdr}
          live={kind !== "file" && hasVideo}
          onNew={newFootage}
        />
      )}

      {debug && (
      <div className="rounded-lg border border-black/10 bg-white text-[11px] shadow-xs">
        <div className="flex w-full flex-wrap items-center gap-2 px-2.5 py-1.5">
          <button
            className="flex items-center gap-2 text-left font-semibold uppercase tracking-wide text-zinc-600"
            onClick={() => setCalOpen(!calOpen)}
            aria-expanded={calOpen}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Calibration
            <span className="font-normal normal-case tracking-normal text-zinc-400">{calOpen ? "hide" : "show"}</span>
          </button>
          {diag && diag.status === "ready" && (
            <span
              className="flex flex-wrap items-center gap-x-2 rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[10.5px] text-zinc-700"
              title="Model · runtime · full-frame ms · table zoom ms · passes per second · people tracked · table-top classifier · selected table's surface change"
            >
              <Activity className="h-3 w-3 text-emerald-600" />
              <span>{diag.model}</span>
              <span className="text-zinc-500">{diag.backend.replace(/^Worker · /, "")}</span>
              <span>s1 {diag.stage1Ms.toFixed(0)}ms</span>
              <span>s2 {diag.stage2Ms.toFixed(0)}ms</span>
              <span>{diag.fps.toFixed(1)} fps</span>
              <span>{diag.tracks} tracks</span>
              {diag.tableCheck && diag.tableCheck !== "off" && (
                <span className={diag.tableCheck === "failed" ? "text-amber-700" : undefined} title={diag.tableCheckError}>
                  table check {diag.tableCheck === "ready" ? (diag.tableCheckMs ? `${diag.tableCheckMs}ms` : "on") : diag.tableCheck === "loading" ? "loading…" : "failed to load"}
                </span>
              )}
              {diag.fallbackReason && (
                <span className="max-w-[28ch] truncate text-amber-700" title={diag.fallbackReason}>
                  {diag.fallback ? "fallback" : "model retry"}: {diag.fallbackReason}
                </span>
              )}
              {selTable && (
                <span>
                  {selTable.name} surface {selSurface?.hasReference ? `${Math.round(selSurface.score * 100)}%` : selSurface?.cluttered ? "– (top looks busy: calibrate it empty by hand)" : "–"}
                  {selSurface?.lighting ? " (light change)" : ""}
                </span>
              )}
            </span>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-1">
            {GROUPS.map((g) => (
              <span key={g} className="h-2.5 w-2.5 rounded-sm" style={{ background: liveUi.show[g] ? GROUP_META[g].hex : "#E4E4E7" }} title={GROUP_META[g].label} />
            ))}
          </span>
        </div>
        {calOpen && (
          <div className="grid gap-3 border-t border-black/[0.06] px-2.5 py-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
            <div className="space-y-2">
              {(
                [
                  ["large", "People & furniture", 0.15, 0.8],
                  ["small", "Utensils, food & personal", 0.1, 0.6],
                ] as const
              ).map(([key, label, min, max]) => (
                <label key={key} className="block">
                  <span className="flex justify-between text-zinc-700">
                    {label} confidence <span className="font-mono">{Math.round(liveUi[key] * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={0.05}
                    value={liveUi[key]}
                    onChange={(e) => updateLive({ [key]: Number(e.target.value) })}
                    className="w-full accent-zinc-900"
                  />
                </label>
              ))}
              <p className="text-zinc-500">Lower finds more (and more mistakes); higher finds less, but surer.</p>
            </div>
            <div className="space-y-1.5">
              <div className="text-zinc-700">Show on video</div>
              <div className="flex flex-wrap gap-1.5">
                {GROUPS.map((g) => (
                  <button
                    key={g}
                    onClick={() => updateLive({ show: { [g]: !liveUi.show[g] } as Record<VisionGroup, boolean> })}
                    aria-pressed={liveUi.show[g]}
                    className={`flex items-center gap-1 rounded-md border px-2 py-0.5 ${liveUi.show[g] ? "border-black/20 bg-zinc-50 text-zinc-900" : "border-black/10 text-zinc-400"}`}
                  >
                    <span className="h-2 w-2 rounded-sm" style={{ background: GROUP_META[g].hex, opacity: liveUi.show[g] ? 1 : 0.3 }} />
                    {GROUP_META[g].label}
                  </button>
                ))}
              </div>
              <label className="flex items-start gap-1.5 pt-1 text-zinc-700">
                <input type="checkbox" className="mt-0.5" checked={liveUi.cutlery} onChange={(e) => updateLive({ cutlery: e.target.checked })} />
                <span>
                  Count knives, forks &amp; spoons as &ldquo;used&rdquo;
                  <span className="block text-zinc-500">Off by default: tables are often laid with cutlery before guests arrive.</span>
                </span>
              </label>
              <label className="flex items-start gap-1.5 text-zinc-700">
                <input type="checkbox" className="mt-0.5" checked={liveUi.loneBottle} onChange={(e) => updateLive({ loneBottle: e.target.checked })} />
                <span>
                  Count a lone bottle as Dining
                  <span className="block text-zinc-500">Off by default: guests often bring their own water.</span>
                </span>
              </label>
            </div>
            <div className="space-y-1.5">
              <label className="flex items-start gap-1.5 text-zinc-700">
                <input type="checkbox" className="mt-0.5" checked={liveUi.surface} onChange={(e) => updateLive({ surface: e.target.checked })} />
                <span>
                  Surface Change Detection
                  <span className="block text-zinc-500">Finds dishes the detector has no name for, against the empty table top. Ignores lighting changes.</span>
                </span>
              </label>
              <label className={`block ${liveUi.surface ? "" : "opacity-50"}`}>
                <span className="flex justify-between text-zinc-700">
                  Surface sensitivity <span className="font-mono">{Math.round(liveUi.sensitivity * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={!liveUi.surface}
                  value={liveUi.sensitivity}
                  onChange={(e) => updateLive({ sensitivity: Number(e.target.value) })}
                  className="w-full accent-zinc-900"
                />
              </label>
              <label className="flex items-start gap-1.5 text-zinc-700">
                <input type="checkbox" className="mt-0.5" checked={liveUi.aiVerify} onChange={(e) => updateLive({ aiVerify: e.target.checked })} />
                <span>
                  AI Dish Verify
                  <span className="block text-zinc-500">
                    Checks seated parties with a small picture of their table when no dish is seen locally (most useful on far, low-resolution tables), and
                    double-checks tables that look dirty only from a table-top change. Runs in the background without slowing the camera, switches to a
                    backup Gemini model when one is busy, and falls back to local-only detection when the server has no API key.
                  </span>
                  {aiNote && (
                    <span className="mt-0.5 block text-[11px] text-amber-700" role="status">
                      {aiNote}
                    </span>
                  )}
                </span>
              </label>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="text-zinc-700">{targetTable()?.name ?? "Select a zone (tap it)"}</div>
              <button className="btn-ghost !py-1 text-xs" disabled={!hasVideo || diag?.status !== "ready"} onClick={calibrateEmpty} title="With the table cleared: record its empty table top">
                <Crosshair className="h-3.5 w-3.5" />
                Calibrate Empty Table
              </button>
              <button className="btn-ghost !py-1 text-xs" disabled={!hasVideo} onClick={resetTimer}>
                <Timer className="h-3.5 w-3.5" />
                Reset table timer
              </button>
            </div>
          </div>
        )}
      </div>
      )}
      {!hideEmbeddedAlerts && <SlaAlerts />}
      {debug && hasVideo && tables.length > 0 && (
        <TableEvidence
          tables={tables}
          selected={selected}
          starting={vision.modelStatus === "loading"}
          onSelect={(id) => setSelected(id === selected ? null : id)}
        />
      )}
      {hasVideo && tables.length > 0 && <ChangeFeed />}

      <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
        {cloudAssist
          ? "Privacy-by-design: detection runs on this device. No face recognition, no video upload. Optional cloud check: AI Dish Verify sends a small picture of one table to the server when the camera cannot see a dish (turn it off under Debug CV → Calibration)."
          : "Privacy-by-design: 100% on this device. Frames are analysed in this browser; no picture leaves it. No face recognition, no video upload."}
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

const SEVERITY_TEXT = { ok: "#71717A", warn: "#B45309", alert: "#B91C1C" } as const;

/** Why each table has its status: what the camera saw, in plain words. Isolated clock subscription! */
const TableEvidence = memo(function TableEvidence({
  tables,
  selected,
  starting,
  onSelect,
}: {
  tables: TableState[];
  selected: string | null;
  /** The person detector is still loading: nothing has been judged yet. */
  starting: boolean;
  onSelect: (id: string) => void;
}) {
  const clock = useStore((s) => s.clock);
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
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2" style={{ borderColor: GROUP_META.person.hex }} />seated guest</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-dashed" style={{ borderColor: GROUP_META.person.hex }} />passer-by / staff</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-dashed" style={{ borderColor: GROUP_META.food.hex }} />unclassed dish</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-dashed" style={{ borderColor: GROUP_META.personal.hex }} />personal item (never counts)</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
        {tables.map((t) => {
          const m = STATUS_META[t.status];
          const o = t.lastObs;
          const people = guestsNow(t);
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
                <span
                  className="font-mono"
                  style={t.live && t.live.severity !== "ok" ? { color: SEVERITY_TEXT[t.live.severity] } : undefined}
                  title={t.live ? (t.live.phase === "NEEDS_CLEANING" ? "Needs cleaning for" : "Seated for") : undefined}
                >
                  {t.live ? mmss(mainSeconds(t.live)) : formatClock(activeTimerMs(t, clock))}
                </span>
              </div>
              <div className={`mt-0.5 font-semibold ${m.textLight}`}>
                {m.label}
                {t.live && t.live.phase !== "EMPTY" && PHASE_TEXT[t.live.phase] !== m.label && (
                  <span className="font-normal text-zinc-500"> · {PHASE_TEXT[t.live.phase]}</span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-zinc-600">
                <Users className="h-3 w-3 shrink-0" />
                {starting && !o ? "not looked yet" : people === 0 ? "nobody seated" : `${people} ${people === 1 ? "guest" : "guests"}`}
              </div>
              <div className="flex items-center gap-1 text-zinc-600">
                <UtensilsCrossed className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {starting && !o
                    ? "not looked yet"
                    : t.live && (t.live.hasFood || t.live.utensilCount || t.live.personalCount || t.live.finalStaySeconds !== null)
                      ? liveCounts(t.live)
                      : ware.length
                        ? ware.join(", ")
                        : "no tableware seen"}
                </span>
              </div>
              {t.live?.aiNote && <div className="mt-0.5 truncate text-[10.5px] text-violet-700" title={t.live.aiNote}>AI: {t.live.aiNote}</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
});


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
              <span className="shrink-0 font-mono text-zinc-400">{formatWallTime(e.wall)}</span>
              <span className="font-semibold text-zinc-900">{e.tableName}</span>
              <span>{EVENT_TEXT[e.kind](e)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One row of the Settings menu. */
function MenuItem({
  icon,
  children,
  onClick,
  disabled,
  title,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      role="menuitem"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
    >
      {icon}
      {children}
    </button>
  );
}

/** Closes a dropdown on a tap outside it, or on Escape. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, ref]);
}
