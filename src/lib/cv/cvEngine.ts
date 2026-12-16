// Live CV engine (main thread). Captures frames from the <video>, sends them
// to the CV worker (cvWorker.ts), and turns the boxes it gets back into what
// each table needs:
//
//   worker boxes ─▶ confidence filter ─▶ PersonTracker (ids, EMA, coasting)
//                                      ─▶ ChairMemory (120 s)
//                                      ─▶ associate(): seated guest at ONE table, or passer-by / staff
//   table patch ─▶ SurfaceMonitor (masked ZNCC, lighting rejection) ─▶ unclassed dish
//   items on the table top ─▶ tableEvidence() ─▶ CvObservation per table ─▶ floor engine
//
// An adaptive governor keeps inference between 2 and 10 passes a second:
// it measures the worker's time per pass (stage 1 + stage 2) and how smooth
// the page itself is, and backs off when the page stutters or the 3D floor
// is on screen. Live webcam, a local test video and the Demo CCTV clip all
// go through this same engine, worker, tracker, zones and state machine.

import type { CvObservation, ROI } from "../types";
import { GROUP_META, PLATED_ITEM, groupOf, isSmall, type VisionGroup } from "../visionClasses";
import { CvClient } from "./cvClient";
import type { CropModel, CropRequest, ModelTier, RawDet, WorkerDet } from "./cvProtocol";
import type { CvPhase } from "./cvStateMachine";
import { liveGate } from "./readiness";
import { STARTUP_SCAN_MS, cleaningCheckNeeded, isLowResTable, liveStartupCrops, startupCropsPerFrame, startupOrder, waitingTrigger } from "./verifyPolicy";
import { AiVerifyLedger, type VerifyReason, type VerifyRequest, type VerifyResult } from "./aiVerifyLedger";
import { ChairMemory, FALLBACK_SCORE_SCALE, FALLBACK_SEAT_RULES, PersonTracker, SEAT_RULES, TRACKER_CONFIG, associate, leavingTables, type Association, type SeatTable, type Track } from "./cvTracker";
import { itemsOn, tableEvidence } from "./evidence";
import { apronOf, boxInPoly, inPoly, iou, mapPoint, nms, polyBounds, quadGrid, squareCrop, squareToQuad, type Pt, type Quad } from "./geometry";
import { CALIBRATE_MAX_PERSON_COVER, personCover, steadyTables, tablesSeen } from "./zones";
import { PERSON_NEW_TRACK_MIN, dedupePersons, insideShare } from "./workerFilter";
import { analyzePlate, isPlatePositive, sameCircle, type PlateResult } from "../plateAnalyzer";
import { loadTableClassifier, type TableClassifier } from "../tableClassifier";
import { MAX_AUTO_CLUTTER, PATCH, SurfaceMonitor, surfaceMask, type SurfaceVerdict } from "./surfaceDiff";

export interface EngineTable {
  id: string;
  name: string;
  quad: Quad;
}

export interface EngineSettings {
  /** People, tables, chairs. */
  large: number;
  /** Utensils, food, personal items. */
  small: number;
  cutlery: boolean;
  loneBottle: boolean;
  surface: boolean;
  /** Surface check sensitivity 0..1. */
  sensitivity: number;
  aiVerify: boolean;
}

export interface OverlayDet {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  group: VisionGroup;
  tableId?: string;
  /** People: a seated guest (solid) or passer-by / staff (dashed). */
  seated?: boolean;
  trackId?: string;
  coasting?: boolean;
  stage: 1 | 2 | 0;
}

export interface SurfaceView {
  score: number;
  dirty: boolean;
  hasReference: boolean;
  /** No reference yet: the table top looks too busy to be taken as empty automatically. */
  cluttered?: boolean;
  blobSeconds: number;
  lighting: boolean;
}

export interface EngineDiagnostics {
  status: "loading" | "ready" | "error";
  progress?: string;
  error?: string;
  model: string;
  backend: string;
  fallback: boolean;
  /** Why the preferred detector did not load (each failed attempt), when anything failed. */
  fallbackReason?: string;
  stage1Ms: number;
  stage2Ms: number;
  /** Passes per second actually achieved. */
  fps: number;
  /** Target interval between passes (governor). */
  intervalMs: number;
  tracks: number;
  cropsPerPass: number;
  /** Table-top classifier (SigLIP2: full tier, or any tier on the fallback detector). */
  tableCheck?: "off" | "loading" | "ready" | "failed";
  /** Why the table-top classifier failed to load. */
  tableCheckError?: string;
  /** One table-top classification (ms). */
  tableCheckMs?: number;
}

export type { VerifyReason, VerifyRequest, VerifyResult } from "./aiVerifyLedger";

/** One raw candidate box of a debug pass (CvEngine.inspectFrame), with what happened to it. */
export interface InspectRow {
  stage: 1 | 2;
  label: string;
  score: number;
  /** [x, y, w, h] in the video's pixels. */
  bbox: [number, number, number, number];
  /** Dropped in the worker, and why ("kept" if it was sent on). */
  worker: RawDet["verdict"];
  /** What the engine does with a box the worker sent on (its score bars), else "–". */
  engine: string;
  /** The zone whose seating apron holds the box's bottom centre (people) or centre (items). */
  table: string;
}

/** A failed table-top classifier is tried again this much later (twice at most): a network blip must not turn it off for good. */
const CLASSIFIER_RETRY_MS = 60_000;
/** People already at a table this soon after the camera started were there before it (it joined mid-service). */
const BOOT_WINDOW_MS = 500;
/** ...and once all of a table's guests have sat still this long, the party is confirmed without the full wait. */
const BOOT_STILL_MS = 2_000;
/** Padding around the table top in the AI's picture (hands, cups at the edge), and its size range in pixels. */
const VERIFY_PAD = 0.3;
const VERIFY_MIN_PX = 224;
const VERIFY_MAX_PX = 512;

export interface EngineDeps {
  video: HTMLVideoElement;
  tier: () => ModelTier;
  /** A larger model for the zoomed table crops (full tier, WebGPU only). */
  cropModel?: () => CropModel | null;
  getTables: () => EngineTable[];
  getPhase: (id: string) => CvPhase | undefined;
  getSettings: () => EngineSettings;
  /** The picture is usable (not covered, frozen or paused by the device). */
  isUsable: () => boolean;
  /** Brightness gain for a dark picture (camera health). */
  getGain: () => number;
  onObservations: (obs: Record<string, CvObservation>) => void;
  onDiagnostics?: (d: EngineDiagnostics) => void;
  /** A recording looped back to its start. */
  onLoop?: () => void;
  /** Optional AI dish check (rate-limited here, silent on failure). */
  verify?: (req: VerifyRequest) => Promise<VerifyResult | null>;
  /** False once the server is known to have no vision AI key: no check is sent. */
  aiAvailable?: () => boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN_INTERVAL = { full: 100, lite: 200 } as const; // 10 / 5 passes a second at most
/** Live: the startup scan's zoomed crops never take more than this per frame (the picture keeps its frame rate). */
const STARTUP_ZOOM_BUDGET_MS = 55;
const MAX_INTERVAL = 500; // aim for at least 2 passes a second
const VERIFY_EVERY_MS = 45_000;
const PHASE_WEIGHT: Record<CvPhase, number> = { SEATING_PENDING: 3, WAITING: 3, NEEDS_CLEANING: 2.5, AWAY_GRACE: 2, DINING: 1.5, EMPTY: 1 };

interface TableGeo {
  key: string;
  quad: Quad;
  apron: Pt[];
  grid: Float32Array;
}

/** A crop's items are held this long (until the table's next crop). */
const CROP_HOLD_MS = 8_000;
const VESSELS = new Set(["bowl", "cup", "wine glass"]);
/** What the table-top classifier's "food or drinks" verdict is counted as (one dish). */
const TABLE_TOP_LABEL = "food or drink";
const LOOSE_FOOD = new Set(["pizza", "cake", "sandwich", "donut", "hot dog", "apple", "banana", "orange", "broccoli", "carrot"]);

export class CvEngine {
  diag: EngineDiagnostics = { status: "loading", model: "", backend: "", fallback: false, stage1Ms: 0, stage2Ms: 0, fps: 0, intervalMs: MIN_INTERVAL.full, tracks: 0, cropsPerPass: 1 };
  /** What the overlay draws (replaced every pass). */
  overlay: OverlayDet[] = [];
  surfaces = new Map<string, SurfaceView>();
  /** Last pass's person → table decisions (diagnostics, scorecard). */
  lastAssoc: Association[] = [];
  /** Size in pixels of the last analysed frame (far tables are judged in the camera's own pixels). */
  private framePx = { w: 0, h: 0 };
  readonly tracker = new PersonTracker();
  readonly chairs = new ChairMemory();

  private client: CvClient | null = null;
  private clientTier: ModelTier | null = null;
  private running = false;
  private epoch = 0;
  private geo = new Map<string, TableGeo>();
  private monitors = new Map<string, SurfaceMonitor>();
  private lastPatch = new Map<string, Float32Array>();
  private lastCropAt = new Map<string, number>();
  /** Tables zoomed this pass. */
  private cropKeys: string[] = [];
  /** Small items each table's last zoomed crops found (down to a faint floor), newest last. */
  private cropHist = new Map<string, { t: number; dets: WorkerDet[] }[]>();
  private seenTables: { box: ROI; score: number; t: number }[] = [];
  /** When each detector pass of the last 10 s ran (a table's share of frames counts the passes that missed it). */
  private tablePasses: number[] = [];
  private lastVideoTime = 0;
  private busyEma = 0;
  private cropsPerPass = 1;
  private passTimes: number[] = [];
  private frameMs = 16.7;
  private jankRaf = 0;

  /** AI Dish Verify answers per table, and the requests in flight (aiVerifyLedger.ts). */
  private ai = new AiVerifyLedger(
    (q) => this.deps.verify?.(q) ?? Promise.resolve(null),
    (id) => {
      this.monitor(id).suppressed = true;
    },
    () => this.deps.aiAvailable?.() ?? true,
  );
  /** Each zone's look when its empty reference was taken (sent beside the current look). */
  private refJpeg = new Map<string, string>();
  /** When each table entered its current phase (engine clock). */
  private phaseAt = new Map<string, number>();
  /** The AI check in flight (the stepped scorecard waits for it). */
  private pendingVerify: Promise<void> | null = null;
  /** Tables whose current party was already seated when the camera started. */
  private bootParty = new Set<string>();
  /** First frame since start (or since evidence was reset). */
  private bootAt: number | null = null;
  /** When crops were last picked (the stepped frame interval). */
  private lastPickAt: number | null = null;
  /** A pass has run on a real frame since the camera started (the startup clock waits for it). */
  private warmed = false;
  /** Close looks each table got in the startup scan. */
  private startupLooks = new Map<string, number>();
  /** Measured cost of one zoomed crop (ms), for the startup zoom budget. */
  private perCropMs = 20;
  /** Driven frame by frame (the scorecard), which waits for AI answers; live never does. */
  private stepped = false;
  private lastVerify = new Map<string, number>();
  private blobAsked = new Set<string>();
  private prevPhase = new Map<string, CvPhase | undefined>();
  private verifyCanvas: HTMLCanvasElement | null = null;
  /**
   * Table-top classifier (SigLIP2 image encoder, zero-shot, in its own
   * worker): "does this table look like it has food or drinks on it?" A
   * far table's cups are a few blurry pixels no box detector names; the
   * whole-crop look still tells. One table at a time, round robin.
   */
  private classifier: TableClassifier | null = null;
  private classifierState: "off" | "loading" | "ready" | "failed" = "off";
  private classifierFailedAt = 0;
  private classifierTries = 0;
  readonly scenes = new Map<string, { score: number; t: number; key: string }>();
  /**
   * Plate / glass rim check (plateAnalyzer: white ceramic, edges, round rims)
   * on each zoomed table's centre, against the table's learned empty level.
   */
  readonly plates = new Map<string, { res: PlateResult; t: number; key: string; stable: boolean; used: boolean }>();
  private plateBase = new Map<string, number>();
  private plateCanvas: HTMLCanvasElement | null = null;
  private sceneRr = 0;
  private sceneMs = 1_000;
  private lastSceneAt = -Infinity;

  constructor(private deps: EngineDeps) {}

  // ---- lifecycle ----------------------------------------------------------

  start() {
    if (this.running) return;
    this.running = true;
    // A (re)started camera is a fresh session: startup scan, mid-service seating and AI checks begin again.
    this.resetEvidence();
    this.warmed = false;
    const epoch = ++this.epoch;
    this.watchJank();
    void this.ensureClient().then(() => this.loop(epoch));
  }

  stop() {
    this.running = false;
    this.epoch++;
    this.cancelVerify();
    cancelAnimationFrame(this.jankRaf);
  }

  /** Ends the worker too (component unmount). */
  dispose() {
    this.stop();
    this.client?.terminate();
    this.client = null;
    this.clientTier = null;
  }

  /** Forget people and per-table evidence (zones changed, the clip looped, a timer was reset). Table-top references are kept. */
  resetEvidence() {
    this.cancelVerify();
    this.tracker.clear();
    this.overlay = [];
    this.blobAsked.clear();
    this.cropHist.clear();
    this.scenes.clear();
    this.plates.clear();
    this.ai.clear();
    this.phaseAt.clear();
    this.bootParty.clear();
    this.bootAt = null;
    this.lastPickAt = null;
    this.startupLooks.clear();
    // Table-top references stay: the tables did not change, only who is at them.
  }

  /** Cancels the AI checks in flight, and drops any answer still on its way. */
  private cancelVerify() {
    this.ai.cancel();
    this.pendingVerify = null;
  }

  /**
   * "Calibrate empty table": the current look of these table tops is their
   * empty reference. A table with someone over more than 30% of it is
   * skipped (`busy`): their arm or plate would become "empty".
   */
  calibrateEmpty(ids: string[]): { done: string[]; busy: string[] } {
    const done: string[] = [];
    const busy: string[] = [];
    const now = performance.now();
    const people = this.tracker.tracks.filter((tr) => !tr.coasting).map((tr) => tr.box);
    for (const id of ids) {
      const p = this.lastPatch.get(id);
      if (!p) continue;
      const zone = this.deps.getTables().find((x) => x.id === id);
      if (zone && personCover(zone.quad, people) > CALIBRATE_MAX_PERSON_COVER) {
        busy.push(id);
        continue;
      }
      this.monitor(id).capture(p, now);
      // Marked empty: an earlier AI "food here" no longer holds, and the next party starts its checks afresh.
      this.ai.markEmpty(id);
      const t = this.deps.getTables().find((x) => x.id === id);
      const jpeg = t ? this.verifyCrop(t.quad) : null;
      const key = this.geo.get(id)?.key;
      if (jpeg && key) this.refJpeg.set(key, jpeg);
      done.push(id);
    }
    return { done, busy };
  }

  /** Dining tables the detector saw in the last few seconds (for Auto-Snap). */
  recentTables(): { box: ROI; score: number }[] {
    const now = performance.now();
    this.seenTables = this.seenTables.filter((s) => now - s.t < 10_000);
    // One entry per table with the share of passes it was in: a box seen for a moment is not a table (zones.ts).
    return tablesSeen(this.seenTables, now, 10_000, this.tablePasses);
  }

  /** Dining tables seen steadily over the last ~1.5 s, boxes averaged (adaptive snap while scanning). */
  steadyTables(): { box: ROI; score: number; share: number }[] {
    return steadyTables(this.seenTables, this.tablePasses, performance.now());
  }

  surfaceOf(id: string): SurfaceView | undefined {
    return this.surfaces.get(id);
  }

  /** A small JPEG of a table (alerts, AI check). */
  snapshot(quad: Quad, size: number): string | null {
    const v = this.deps.video;
    if (!v.videoWidth) return null;
    const r = squareCrop(polyBounds(quad), 0.15, v.videoWidth / v.videoHeight);
    const c = (this.verifyCanvas ??= document.createElement("canvas"));
    c.width = c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    try {
      ctx.drawImage(v, r.x * v.videoWidth, r.y * v.videoHeight, r.w * v.videoWidth, r.h * v.videoHeight, 0, 0, size, size);
      return c.toDataURL("image/jpeg", 0.72);
    } catch {
      return null; // a cross-origin picture cannot be read back
    }
  }

  /**
   * The AI's picture of one table: from the full-resolution video frame, the
   * table top plus 30% around it (cups at the edge, guests' hands), square,
   * and never smaller than 224 px (a far table is scaled up smoothly) nor
   * larger than 512 px.
   */
  verifyCrop(quad: Quad): string | null {
    const v = this.deps.video;
    if (!v.videoWidth) return null;
    const r = squareCrop(polyBounds(quad), VERIFY_PAD, v.videoWidth / v.videoHeight);
    const native = Math.round(r.h * v.videoHeight);
    const size = Math.max(VERIFY_MIN_PX, Math.min(VERIFY_MAX_PX, native));
    const c = (this.verifyCanvas ??= document.createElement("canvas"));
    c.width = c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    try {
      ctx.drawImage(v, r.x * v.videoWidth, r.y * v.videoHeight, r.w * v.videoWidth, r.h * v.videoHeight, 0, 0, size, size);
      return c.toDataURL("image/jpeg", 0.85);
    } catch {
      return null;
    }
  }

  private async ensureClient() {
    const tier = this.deps.tier();
    if (this.client && this.clientTier === tier) return;
    this.client?.terminate();
    this.client = null;
    this.diag = { ...this.diag, status: "loading", progress: "Starting the vision worker…", error: undefined };
    this.emit();
    try {
      const c = await CvClient.start(
        tier,
        (text) => {
          this.diag = { ...this.diag, progress: text };
          this.emit();
        },
        tier === "full" ? (this.deps.cropModel?.() ?? null) : null,
      );
      if (!this.running) {
        c.terminate();
        return;
      }
      this.client = c;
      // A new worker (or model): its first pass on a real frame warms it up again.
      this.warmed = false;
      this.clientTier = tier;
      this.geo.clear(); // re-send the table grids to the new worker
      this.diag = { ...this.diag, status: "ready", progress: undefined, model: c.info.model, backend: c.info.backend, fallback: c.info.fallback, fallbackReason: c.info.fallbackReason };
      if (c.info.fallbackReason) console.warn(`[cv] ${c.info.fallback ? "fallback detector in use" : "preferred model failed"}: ${c.info.fallbackReason}`);
      void this.loadClassifier();
    } catch (e) {
      this.diag = { ...this.diag, status: "error", error: e instanceof Error ? e.message : String(e) };
    }
    this.emit();
  }

  /**
   * The whole-crop table check runs on the full tier, and on any tier when
   * the detector is the COCO-SSD fallback: a weak detector that misses
   * plates needs the whole-crop look most.
   */
  private wantsClassifier(): boolean {
    return this.deps.tier() === "full" || this.diag.fallback;
  }

  /** The table-top classifier (63 MB, loaded once; a failure is retried twice, a minute apart). */
  private async loadClassifier(): Promise<void> {
    if (!this.wantsClassifier() || this.classifierState === "loading" || this.classifierState === "ready") return;
    if (this.classifierState === "failed" && (this.classifierTries >= 3 || performance.now() - this.classifierFailedAt < CLASSIFIER_RETRY_MS)) return;
    this.classifierState = "loading";
    this.classifierTries++;
    this.diag = { ...this.diag, tableCheck: "loading", tableCheckError: undefined };
    this.emit();
    let error: string | undefined;
    try {
      this.classifier = await loadTableClassifier();
      this.classifierState = "ready";
    } catch (e) {
      console.warn("[cv] table-top classifier unavailable:", e);
      error = e instanceof Error ? e.message : String(e);
      this.classifierState = "failed";
      this.classifierFailedAt = performance.now();
    }
    this.diag = { ...this.diag, tableCheck: this.classifierState, tableCheckError: error };
    this.emit();
  }

  /** Classify the next table (round robin). Returns the job, or null when nothing was started. */
  private classifyNext(frame: HTMLCanvasElement | HTMLVideoElement, tables: EngineTable[], now: number): Promise<void> | null {
    const c = this.classifier;
    if (!c || !this.wantsClassifier() || !tables.length || c.busy) return null;
    const t = tables[this.sceneRr++ % tables.length];
    const key = this.geo.get(t.id)?.key ?? "";
    const started = performance.now();
    this.lastSceneAt = now;
    return c
      .classify(frame, polyBounds(t.quad))
      .then((score) => {
        this.scenes.set(t.id, { score, t: now, key });
        this.sceneMs = this.sceneMs * 0.8 + (performance.now() - started) * 0.2;
        this.diag = { ...this.diag, tableCheckMs: Math.round(this.sceneMs) };
      })
      .catch(() => {});
  }

  /** Rim check on the tables zoomed this pass (main thread, 96x96 px each: well under a millisecond). */
  private checkPlates(frame: HTMLCanvasElement | HTMLVideoElement, tables: EngineTable[], now: number) {
    const FW = (frame as HTMLVideoElement).videoWidth || frame.width;
    const FH = (frame as HTMLVideoElement).videoHeight || frame.height;
    if (!FW || !FH) return;
    const c = (this.plateCanvas ??= document.createElement("canvas"));
    c.width = c.height = 96;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    for (const id of this.cropKeys) {
      const t = tables.find((x) => x.id === id);
      if (!t) continue;
      const r = polyBounds(t.quad);
      try {
        ctx.drawImage(frame, (r.x + r.w * 0.2) * FW, (r.y + r.h * 0.2) * FH, r.w * 0.6 * FW, r.h * 0.6 * FH, 0, 0, 96, 96);
        const res = analyzePlate(ctx.getImageData(0, 0, 96, 96));
        const key = this.geo.get(id)?.key ?? "";
        const prev = this.plates.get(id);
        // A plate does not move between two looks; a passer-by's "circles" do.
        this.plates.set(id, { res, t: now, key, stable: prev?.key === key && sameCircle(prev.res.circle, res.circle), used: false });
      } catch {
        return; // a cross-origin picture cannot be read back
      }
    }
  }

  /**
   * A plate or glass on the table by the rim check. The empty level of each
   * table is learned (and the rim checked) only while the table is empty,
   * nobody sits at it and nothing is detected on it.
   */
  private plateSaysDish(t: EngineTable, now: number, empty: boolean): boolean {
    const p = this.plates.get(t.id);
    const key = this.geo.get(t.id)?.key ?? "";
    if (!p || p.key !== key || p.t > now || now - p.t > CROP_HOLD_MS) return false;
    const base = this.plateBase.get(key) ?? null;
    // The empty level is not learned from a table top that looks too busy to be empty (plates of guests the detector missed).
    const clutter = this.monitors.get(t.id)?.clutter ?? null;
    const plain = clutter === null || clutter <= MAX_AUTO_CLUTTER;
    if (empty && plain && !p.used && p.res.score < 0.5) {
      this.plateBase.set(key, base === null ? p.res.score : base * 0.85 + p.res.score * 0.15);
      p.used = true;
    }
    return p.stable && isPlatePositive(p.res.score, base, p.res.circleScore);
  }

  /** The classifier's latest verdict on a table, while fresh and for the zone as it is now. */
  private sceneSaysDish(t: EngineTable, now: number, tables: number): boolean {
    const sc = this.scenes.get(t.id);
    if (!sc || sc.t > now || sc.key !== (this.geo.get(t.id)?.key ?? "")) return false;
    const freshMs = Math.min(30_000, Math.max(1, tables) * Math.max(this.sceneMs, 800) * 2.5);
    return now - sc.t <= freshMs && sc.score > 0;
  }

  private emit() {
    this.deps.onDiagnostics?.({ ...this.diag });
  }

  /** Main-thread smoothness: the governor backs off when frames take long. */
  private watchJank() {
    let last = performance.now();
    const tick = (t: number) => {
      this.frameMs = this.frameMs * 0.9 + Math.min(200, t - last) * 0.1;
      last = t;
      if (this.running) this.jankRaf = requestAnimationFrame(tick);
    };
    this.jankRaf = requestAnimationFrame(tick);
  }

  /**
   * One pass on a still frame, on the caller's clock (the accuracy scorecard
   * steps the demo clip frame by frame with this). Same detector, crops,
   * tracker and surface check as the live loop.
   */
  async stepFrame(frame: HTMLCanvasElement, now: number, cropsPerPass = 2, sceneEveryMs: number | null = null): Promise<WorkerDet[]> {
    this.running = true;
    this.stepped = true;
    await this.ensureClient();
    if (sceneEveryMs !== null) {
      await this.loadClassifier();
      this.sceneMs = sceneEveryMs; // the clip is stepped: pace the classifier as it runs live
    }
    const client = this.client;
    if (!client) throw new Error(this.diag.error ?? "vision worker unavailable");
    const tables = this.deps.getTables();
    this.syncTables(client, tables);
    this.cropsPerPass = cropsPerPass;
    // Stepped (scorecard): the interval between the frames it is given.
    const stepMs = this.lastPickAt !== null ? Math.min(1000, Math.max(30, now - this.lastPickAt)) : 250;
    const crops = this.pickCrops(tables, now, frame.width / frame.height, stepMs);
    this.checkPlates(frame, tables, now);
    const r = await client.infer(await createImageBitmap(frame), crops, 1, this.deps.getSettings().surface && tables.length > 0);
    this.tracker.frameAspect = frame.width / frame.height;
    this.framePx = { w: frame.width, h: frame.height };
    if (sceneEveryMs !== null && now - this.lastSceneAt >= sceneEveryMs) {
      await this.classifyNext(frame, tables, now);
      this.sceneMs = sceneEveryMs;
    }
    this.process(r.dets, r.patches, tables, now);
    // Stepped: an AI check started this frame answers before the next one (as it would live, within ~1 s).
    if (this.pendingVerify) {
      await this.pendingVerify;
      this.pendingVerify = null;
    }
    this.diag = { ...this.diag, stage1Ms: Math.round(r.stage1Ms), stage2Ms: Math.round(r.stage2Ms) };
    return r.dets;
  }

  /**
   * Debug / calibration only: runs one pass on the frame on screen (also
   * while paused) with every table zoomed, and returns every raw candidate
   * box down to 0.05: label, score, box, and why the worker or the engine
   * dropped it. Nothing is fed to the tracker or the tables.
   */
  async inspectFrame(): Promise<InspectRow[]> {
    const client = this.client;
    const v = this.deps.video;
    if (!client || !v.videoWidth) throw new Error("the detector is not ready yet");
    const tables = this.deps.getTables();
    this.syncTables(client, tables);
    const aspect = v.videoWidth / v.videoHeight;
    const crops = tables.map((t) => ({ key: t.id, roi: squareCrop(polyBounds(t.quad), 0.15, aspect) }));
    const r = await client.infer(await createImageBitmap(v), crops, this.deps.getGain(), false, true);
    const st = this.deps.getSettings();
    const minNew = this.diag.fallback ? st.large * FALLBACK_SCORE_SCALE : st.large;
    const W = v.videoWidth,
      H = v.videoHeight;
    const aprons = tables.map((t) => ({ name: t.name ?? t.id, apron: this.geo.get(t.id)?.apron ?? apronOf(t.quad) }));
    return (r.raw ?? [])
      .map((d) => {
        let engine = "–";
        if (d.verdict === "kept") {
          if (d.label === "person")
            engine =
              d.score < TRACKER_CONFIG.lowScore
                ? `dropped: below the tracker's low score ${TRACKER_CONFIG.lowScore}`
                : d.score < minNew
                  ? `only keeps a seated guest's track alive (a new person needs ${minNew.toFixed(2)})`
                  : "person: can start a track";
          else if (isSmall(d.label)) engine = d.score < st.small ? `dropped: below the small-item bar ${st.small}` : "table item";
          else engine = d.score < st.large ? `dropped: below the large bar ${st.large}` : "kept";
        }
        const px = d.x + d.w / 2,
          py = d.label === "person" ? d.y + d.h : d.y + d.h / 2;
        const table = aprons.find((a) => inPoly(px, py, a.apron))?.name ?? "";
        return {
          stage: d.stage,
          label: d.label,
          score: Math.round(d.score * 1000) / 1000,
          bbox: [Math.round(d.x * W), Math.round(d.y * H), Math.round(d.w * W), Math.round(d.h * H)] as [number, number, number, number],
          worker: d.verdict,
          engine,
          table,
        };
      })
      .sort((a, b) => a.stage - b.stage || b.score - a.score);
  }

  // ---- loop ----------------------------------------------------------------

  private async loop(epoch: number) {
    while (this.running && epoch === this.epoch) {
      if (this.clientTier !== this.deps.tier()) await this.ensureClient();
      const client = this.client;
      const v = this.deps.video;
      const gate = liveGate({
        modelReady: !!client,
        readyState: v.readyState,
        videoWidth: v.videoWidth,
        paused: v.paused,
        hidden: document.hidden,
        usable: this.deps.isUsable(),
        warmed: this.warmed,
      });
      if (gate === "wait" || !client) {
        await sleep(200);
        continue;
      }
      // A recording that jumped back to its start (loop): its tables start fresh.
      const ct = v.currentTime;
      if (ct + 0.5 < this.lastVideoTime) {
        this.resetEvidence();
        this.deps.onLoop?.();
      }
      this.lastVideoTime = ct;

      const tables = this.deps.getTables();
      this.syncTables(client, tables);
      // Readiness: one pass on a real decoded frame before the startup clock
      // (startup zoom, people already seated) starts, so neither is spent on
      // a first pass that uploads and compiles. Its result is thrown away.
      if (gate === "warm") {
        try {
          const warm = await createImageBitmap(v);
          await client.infer(warm, tables.length ? this.pickWarmCrop(tables, v.videoWidth / v.videoHeight) : [], this.deps.getGain(), false);
        } catch {
          /* a failed warm-up only means the first real pass is slower */
        }
        if (!this.running || epoch !== this.epoch) break;
        this.warmed = true;
        continue;
      }
      const t0 = performance.now();
      // Live: sized for the frame rate aimed at, not the one measured (a slow frame must not ask for more crops),
      // and within the zoom budget per frame at the measured cost of a crop.
      const crops = this.pickCrops(
        tables,
        t0,
        v.videoWidth / v.videoHeight,
        MIN_INTERVAL[this.deps.tier()],
        liveStartupCrops({ tables: tables.length, budgetMs: STARTUP_ZOOM_BUDGET_MS, perCropMs: this.perCropMs, usual: this.cropsPerPass }),
      );
      if (this.deps.getGain() <= 1.05) this.checkPlates(v, tables, t0);
      // Not awaited: the classifier runs in its own worker beside the
      // detector, one table every 0.8 s (1.5 s when the detector itself is on
      // the CPU), and not on a brightened dark picture it was not made for.
      if (this.classifierState === "failed") void this.loadClassifier(); // retried a minute later (at most twice)
      const sceneGap = /webgpu/i.test(this.diag.backend) ? 800 : 1_500;
      if (this.deps.getGain() <= 1.05 && t0 - this.lastSceneAt >= sceneGap) void this.classifyNext(v, tables, t0);
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(v);
      } catch {
        await sleep(200);
        continue;
      }
      let r;
      try {
        r = await client.infer(bitmap, crops, this.deps.getGain(), this.deps.getSettings().surface && tables.length > 0);
      } catch (e) {
        if (!this.running || epoch !== this.epoch) break;
        console.warn("[cv] inference failed:", e);
        await sleep(500);
        continue;
      }
      if (!this.running || epoch !== this.epoch) break;
      this.tracker.frameAspect = v.videoWidth / v.videoHeight;
      this.framePx = { w: v.videoWidth, h: v.videoHeight };
      this.process(r.dets, r.patches, tables, t0);
      this.govern(r.stage1Ms, r.stage2Ms, r.crops, t0);
      const wait = this.diag.intervalMs - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
    }
  }

  /** Adaptive FPS governor: 2–10 passes a second, within a share of the machine. */
  private govern(stage1Ms: number, stage2Ms: number, crops: number, t0: number) {
    const three = typeof window !== "undefined" && (window as Window & { __mejavision3d?: number }).__mejavision3d ? 1 : 0;
    // Share of the time the detector may use: less with the 3D floor on screen or a stuttering page.
    let duty = three ? 0.35 : 0.6;
    if (this.frameMs > 24) duty *= 0.6;
    const tier = this.deps.tier();
    const perCrop = crops ? stage2Ms / crops : stage1Ms;
    if (crops) this.perCropMs = this.perCropMs ? this.perCropMs * 0.7 + perCrop * 0.3 : perCrop;
    // The startup scan's extra crops are a one-off: they do not slow the frame rate that follows.
    const counted = this.inStartup(t0) ? Math.min(crops, this.cropsPerPass) : crops;
    // One slow pass (the GPU compiling for a new batch size) is not the machine's speed: at most double the average.
    const busy = Math.min(stage1Ms + perCrop * counted, this.busyEma ? this.busyEma * 2 : MIN_INTERVAL[tier] * duty);
    this.busyEma = this.busyEma ? this.busyEma * 0.8 + busy * 0.2 : busy;
    const interval = Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL[tier], this.busyEma / duty));
    // Zoomed table crops per pass: as many as fit in the budget (1–3).
    this.cropsPerPass = Math.max(1, Math.min(3, Math.floor((interval * duty - stage1Ms) / Math.max(1, perCrop))));
    const now = performance.now();
    this.passTimes = [...this.passTimes.filter((t) => now - t < 3000), now];
    this.diag = {
      ...this.diag,
      stage1Ms: Math.round(stage1Ms),
      stage2Ms: Math.round(stage2Ms),
      intervalMs: Math.round(interval),
      fps: this.passTimes.length > 1 ? (this.passTimes.length - 1) / ((now - this.passTimes[0]) / 1000) : 1000 / Math.max(1, now - t0),
      tracks: this.tracker.tracks.length,
      cropsPerPass: this.cropsPerPass,
    };
    this.emit();
  }

  /** Warm-up only: one table crop, so the crop model has run on a real frame too. */
  private pickWarmCrop(tables: EngineTable[], aspect: number): CropRequest[] {
    return [{ key: tables[0].id, roi: squareCrop(polyBounds(tables[0].quad), 0.15, aspect) }];
  }

  private inStartup(now: number) {
    return this.bootAt !== null && now - this.bootAt < STARTUP_SCAN_MS;
  }

  /** Stage 2 is staggered: the tables that need a close look most, least recently looked at. */
  /**
   * @param liveCount Live: crops a startup frame takes (as many as fit in the zoom budget).
   * Stepped (scorecard): spread by the frame interval instead (startupCropsPerFrame).
   */
  private pickCrops(tables: EngineTable[], now: number, aspect: number, frameMs: number, liveCount?: number): CropRequest[] {
    if (!tables.length) return [];
    this.bootAt ??= now;
    this.lastPickAt = now;
    let ranked: { t: EngineTable }[];
    if (this.inStartup(now)) {
      // Startup: every table looked at a few times in the first seconds, the free ones (leftovers to find) first.
      const count = Math.max(this.cropsPerPass, liveCount ?? startupCropsPerFrame({ tables: tables.length, frameMs, usual: this.cropsPerPass }));
      ranked = startupOrder(tables.map((t) => ({ t, phase: this.deps.getPhase(t.id) ?? "EMPTY", looks: this.startupLooks.get(t.id) ?? 0 }))).slice(0, count);
      for (const { t } of ranked) this.startupLooks.set(t.id, (this.startupLooks.get(t.id) ?? 0) + 1);
    } else {
      ranked = tables
        .map((t) => {
          const phase = this.deps.getPhase(t.id) ?? "EMPTY";
          const since = now - (this.lastCropAt.get(t.id) ?? 0);
          return { t, rank: Math.min(since, 60_000) * PHASE_WEIGHT[phase] };
        })
        .sort((a, b) => b.rank - a.rank)
        .slice(0, this.cropsPerPass);
    }
    this.cropKeys = ranked.map(({ t }) => t.id);
    return ranked.map(({ t }) => {
      this.lastCropAt.set(t.id, now);
      return { key: t.id, roi: squareCrop(polyBounds(t.quad), 0.15, aspect) };
    });
  }

  private syncTables(client: CvClient, tables: EngineTable[]) {
    let changed = tables.length !== this.geo.size;
    const ids = new Set(tables.map((t) => t.id));
    for (const t of tables) {
      const key = JSON.stringify(t.quad);
      const g = this.geo.get(t.id);
      if (g?.key === key) continue;
      changed = true;
      this.geo.set(t.id, { key, quad: t.quad, apron: apronOf(t.quad), grid: quadGrid(t.quad, PATCH) });
      // A moved zone sees a different table top: its empty reference starts over.
      if (g) this.monitor(t.id).reset();
    }
    for (const id of [...this.geo.keys()])
      if (!ids.has(id)) {
        this.geo.delete(id);
        this.monitors.delete(id);
        this.lastPatch.delete(id);
        this.surfaces.delete(id);
      }
    if (changed) client.setTables([...this.geo.entries()].map(([key, g]) => ({ key, grid: g.grid })));
  }

  private monitor(id: string): SurfaceMonitor {
    let m = this.monitors.get(id);
    if (!m) this.monitors.set(id, (m = new SurfaceMonitor()));
    return m;
  }

  // ---- one pass ------------------------------------------------------------

  private process(raw: WorkerDet[], patches: Map<string, Float32Array>, tables: EngineTable[], now: number) {
    const st = this.deps.getSettings();
    const dets = raw.filter((d) => d.score >= (isSmall(d.label) ? st.small : st.large));
    // People down to the tracker's low score: the unsure ones only keep seated
    // guests' tracks alive (ByteTrack's second stage); new people still need st.large.
    // One box per person before any track id is given out (no shoulder or torso duplicates).
    const persons = dedupePersons(raw.filter((d) => d.label === "person" && d.score >= Math.min(st.large, TRACKER_CONFIG.lowScore)));
    const liveChairs = dets.filter((d) => groupOf(d.label) === "chair");
    const personal = dets.filter((d) => groupOf(d.label) === "personal");
    this.seenTables = this.seenTables.filter((x) => now - x.t < 10_000 && x.t <= now);
    this.tablePasses = this.tablePasses.filter((t) => now - t < 10_000 && t <= now);
    this.tablePasses.push(now);
    for (const d of dets) if (d.label === "dining table") this.seenTables.push({ box: { x: d.x, y: d.y, w: d.w, h: d.h }, score: d.score, t: now });

    // The fallback detector scores people lower: its bars are scaled to match.
    const fallback = this.diag.fallback;
    const scale = fallback ? FALLBACK_SCORE_SCALE : 1;
    // A new person needs a sure box; a known one is matched down to the person-confidence setting.
    const tracks = this.tracker.update(persons, now, st.large * scale, Math.max(st.large, PERSON_NEW_TRACK_MIN) * scale);
    this.chairs.update(liveChairs, now);
    const seatTables: SeatTable[] = tables.map((t) => ({
      id: t.id,
      quad: t.quad,
      apron: this.geo.get(t.id)?.apron ?? apronOf(t.quad),
      far: isLowResTable(polyBounds(t.quad), this.framePx.w, this.framePx.h),
    }));
    // Tables the detector sees that are not zones (seen in the last 3 s):
    // people sitting at those are not counted at a zone next to them.
    const zoneRois = tables.map((t) => polyBounds(t.quad));
    const others = nms(
      this.seenTables.filter((x) => now - x.t < 3_000 && x.score >= st.large).map((x) => ({ ...x.box, score: x.score, label: "t" })),
      0.4,
    )
      .filter((b) => !zoneRois.some((z) => iou(z, b) > 0.1 || (b.x + b.w / 2 > z.x && b.x + b.w / 2 < z.x + z.w && b.y + b.h / 2 > z.y && b.y + b.h / 2 < z.y + z.h)))
      .map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    const assoc = associate(tracks, seatTables, this.chairs.boxes(), now, fallback ? FALLBACK_SEAT_RULES : SEAT_RULES, { aspect: this.tracker.frameAspect, others });
    this.lastAssoc = assoc;
    const byTrack = new Map<string, Association>(assoc.map((a) => [a.trackId, a]));
    const held = this.tracker.heldSeats(now);
    // A held seat (a guest lost behind a waiter) is not counted again once
    // someone is seen where they sat: that is them, under a new track id.
    const lostBox = new Map(this.tracker.lostTracks().map((l) => [l.id, l.box]));
    const heldNow = held.filter((h) => {
      const b = lostBox.get(h.trackId);
      return !b || !tracks.some((tr) => iou(tr.box, b) > 0.2 || insideShare(tr.box, b) > 0.5);
    });
    const trackById = new Map([...tracks, ...this.tracker.lostTracks()].map((tr) => [tr.id, tr]));
    const leaving = leavingTables(tracks, assoc, now);
    const small = dets.filter((d) => isSmall(d.label));
    const crop2 = small.filter((d) => d.stage === 2);

    const obs: Record<string, CvObservation> = {};
    const plated: OverlayDet[] = [];
    const itemTable = new Map<WorkerDet, string>();
    for (const t of tables) {
      const g = this.geo.get(t.id);
      const seated = [...assoc.filter((a) => a.tableId === t.id && a.seated), ...heldNow.filter((h) => h.tableId === t.id)];
      const arrived = seated.map((a) => a.arrivedAt ?? now);
      // Already seated when the camera started (joined mid-service), and settled.
      const boot = this.bootAt ?? now;
      // At this table from the first frames (arrived at it, not merely seen somewhere, by then).
      const fromBoot = seated.length > 0 && seated.every((a) => (a.arrivedAt ?? now) - boot <= BOOT_WINDOW_MS);
      const bootSettled =
        fromBoot &&
        seated.every((a) => {
          const tr = trackById.get(a.trackId);
          return !!tr && tr.stillSince !== null && now - tr.stillSince >= BOOT_STILL_MS;
        });
      const phaseNow = this.deps.getPhase(t.id) ?? "EMPTY";
      if (phaseNow === "EMPTY" || phaseNow === "SEATING_PENDING") {
        if (fromBoot) this.bootParty.add(t.id);
        else this.bootParty.delete(t.id);
      }
      const items = this.tableItems(t, small, crop2, now, st.small);
      // What the detector itself names on this table (before the rim, scene and AI checks add theirs).
      const direct = tableEvidence(items, { cutlery: st.cutlery, loneBottle: st.loneBottle });
      const directLeftovers = direct.food + direct.drinks + direct.utensils > 0;
      const quiet = (this.deps.getPhase(t.id) ?? "EMPTY") === "EMPTY" && seated.length === 0 && items.every((i) => groupOf(i.label) === "personal");
      // The rim check looks at the centre of the table top; a head or a
      // shoulder over it is round and stays put like a plate, so it does not
      // count while a person covers that part.
      const b0 = polyBounds(t.quad);
      const centre = { x: b0.x + b0.w * 0.2, y: b0.y + b0.h * 0.2, w: b0.w * 0.6, h: b0.h * 0.6 };
      const covered = tracks.some((tr) => {
        const w = Math.max(0, Math.min(tr.box.x + tr.box.w, centre.x + centre.w) - Math.max(tr.box.x, centre.x));
        const h = Math.max(0, Math.min(tr.box.y + tr.box.h, centre.y + centre.h) - Math.max(tr.box.y, centre.y));
        return (w * h) / (centre.w * centre.h) > 0.15;
      });
      if (!covered && this.plateSaysDish(t, now, quiet)) {
        const b = polyBounds(t.quad);
        items.push({ label: "plate", score: 0.5, x: b.x + b.w * 0.2, y: b.y + b.h * 0.2, w: b.w * 0.6, h: b.h * 0.6, stage: 2 });
      }
      // The AI saw food or drinks: a dish for this party (forgotten when they leave).
      const ph = this.deps.getPhase(t.id) ?? "EMPTY";
      this.ai.syncPhase(t.id, ph);
      if (this.ai.hasDish(t.id)) items.push({ label: TABLE_TOP_LABEL, score: 0.5, ...polyBounds(t.quad), stage: 2 });
      if (this.sceneSaysDish(t, now, tables.length)) {
        const b = polyBounds(t.quad);
        items.push({ label: TABLE_TOP_LABEL, score: 0.5, x: b.x, y: b.y, w: b.w, h: b.h, stage: 2 });
      }
      for (const it of items) itemTable.set(it, t.id);

      // Table-top surface check.
      let verdict: SurfaceVerdict | null = null;
      const patch = patches.get(t.id);
      if (patch) this.lastPatch.set(t.id, patch);
      if (st.surface && patch && g) {
        const phase = this.deps.getPhase(t.id);
        const motion = tracks.some((tr) => boxInPoly(tr.box, g.apron, 0, 4) > 0.05);
        const mask = surfaceMask(g.grid, tracks.map((tr) => tr.box), personal);
        verdict = this.monitor(t.id).update(patch, mask, now, {
          // Auto-reference only on an empty, quiet table with nothing detected on it.
          empty: (phase === undefined || phase === "EMPTY") && seated.length === 0 && items.every((i) => groupOf(i.label) === "personal"),
          motion,
          sensitivity: st.sensitivity,
        });
        const b = verdict.result?.blob;
        if (verdict.dirty && b) {
          const H = squareToQuad(t.quad);
          const box = polyBounds([mapPoint(H, b.u0, b.v0), mapPoint(H, b.u1, b.v0), mapPoint(H, b.u1, b.v1), mapPoint(H, b.u0, b.v1)]);
          plated.push({ label: PLATED_ITEM, score: b.share, ...box, group: "food", tableId: t.id, stage: 0 });
        }
        // Keep a picture of the table as it looked when its empty reference was taken.
        const key = this.geo.get(t.id)?.key;
        if (verdict.hasReference && key && !this.refJpeg.has(key)) {
          const jpeg = this.verifyCrop(t.quad);
          if (jpeg) this.refJpeg.set(key, jpeg);
        }
        this.surfaces.set(t.id, {
          score: verdict.result?.score ?? 0,
          dirty: verdict.dirty,
          hasReference: verdict.hasReference,
          cluttered: !!verdict.cluttered,
          blobSeconds: verdict.blobSeconds,
          lighting: !!verdict.result?.lighting,
        });
      }
      const platedHere = plated.filter((p) => p.tableId === t.id);
      const ev = tableEvidence([...items, ...platedHere], { cutlery: st.cutlery, loneBottle: st.loneBottle });
      obs[t.id] = {
        seated: seated.length,
        leaving: leaving.has(t.id),
        bootSettled,
        aiDish: this.ai.hasDish(t.id),
        arrivedAgoMs: arrived.length ? now - Math.min(...arrived) : null,
        dish: ev.dish,
        utensils: ev.utensils,
        utensilsAll: ev.utensilsAll,
        food: ev.food,
        personal: ev.personal,
        plated: ev.plated,
        surfaceDirty: verdict?.dirty ?? false,
        surfaceScore: verdict?.result?.score ?? 0,
        labels: ev.labels,
        aiNote: this.ai.note(t.id),
      };
      this.maybeVerify(t, verdict, ev.dish, directLeftovers, st, now);
    }
    this.deps.onObservations(obs);

    // Overlay: smoothed tracks for people, live boxes for the rest.
    const out: OverlayDet[] = [];
    for (const tr of tracks) {
      const a = byTrack.get(tr.id);
      out.push({
        label: "person",
        score: tr.score,
        ...tr.box,
        group: "person",
        trackId: tr.id,
        seated: !!a?.seated,
        tableId: a?.seated ? (a.tableId ?? undefined) : undefined,
        coasting: tr.coasting,
        stage: 1,
      });
    }
    for (const d of dets) {
      const grp = groupOf(d.label);
      if (!grp || grp === "person") continue;
      out.push({ ...d, group: grp, tableId: itemTable.get(d) });
    }
    this.overlay = [...out, ...plated];
  }

  /**
   * Small items on a table. The whole-frame pass as it is. A zoomed crop
   * comes round to each table only every few passes, so what the last crop
   * of this table found is held until the next one (at most CROP_HOLD_MS);
   * a crop item counts only when 2 of the table's last 3 crops saw it at
   * that spot (one crop's hallucinated donut is not a meal).
   */
  private tableItems(t: EngineTable, small: WorkerDet[], crop2: WorkerDet[], now: number, sure: number): WorkerDet[] {
    const items = this.heldItems(t, small, crop2, now);
    // A loose food class (donut, banana, broccoli...) is what the detector
    // calls a patterned shirt, a coat or a folded table card: it needs to be
    // sure (0.6), or to sit in or by a bowl, cup or glass.
    return items.filter(
      (d) =>
        !LOOSE_FOOD.has(d.label) ||
        d.score >= Math.max(0.6, sure + 0.1) ||
        items.some((o) => VESSELS.has(o.label) && Math.hypot(o.x + o.w / 2 - d.x - d.w / 2, o.y + o.h / 2 - d.y - d.h / 2) <= 2 * Math.max(d.w, d.h, o.w, o.h)),
    );
  }

  private heldItems(t: EngineTable, small: WorkerDet[], crop2: WorkerDet[], now: number): WorkerDet[] {
    if (this.cropKeys.includes(t.id)) {
      const entry = { t: now, dets: itemsOn(crop2, t.quad) };
      const hist = [...(this.cropHist.get(t.id) ?? []).filter((x) => x.t < now && now - x.t <= 30_000), entry].slice(-3);
      this.cropHist.set(t.id, hist);
    }
    const out = itemsOn(small.filter((d) => d.stage === 1), t.quad);
    const hist = this.cropHist.get(t.id) ?? [];
    const last = hist[hist.length - 1];
    if (!last || now - last.t > CROP_HOLD_MS || last.t > now) return out;
    for (const d of last.dets) {
      const g = groupOf(d.label);
      const r = Math.max(d.w, d.h);
      const seen = hist.filter((x) =>
        x.dets.some((o) => groupOf(o.label) === g && Math.hypot(o.x + o.w / 2 - d.x - d.w / 2, o.y + o.h / 2 - d.y - d.h / 2) <= r),
      ).length;
      if (seen >= 2) out.push(d);
    }
    return out;
  }

  /**
   * Event-driven AI dish check, never per frame: an unnamed blob or a table
   * that just needs cleaning (at most once per table per 45 s), and a seated
   * party with no dish detected (verifyPolicy.ts: at once on a low-resolution
   * table or a party already there at startup, else after 10 s; one
   * follow-up; never two in flight).
   */
  private maybeVerify(t: EngineTable, verdict: SurfaceVerdict | null, detectedDish: boolean, directLeftovers: boolean, st: EngineSettings, now: number) {
    const phase = this.deps.getPhase(t.id);
    const prev = this.prevPhase.get(t.id);
    const entered = phase === "NEEDS_CLEANING" && prev !== "NEEDS_CLEANING";
    if (phase !== prev || !this.phaseAt.has(t.id)) this.phaseAt.set(t.id, now);
    this.prevPhase.set(t.id, phase);
    // A new seating starts with no checks asked.
    this.ai.syncPhase(t.id, phase);
    if (!verdict || (verdict.blobSeconds === 0 && this.blobAsked.has(t.id))) this.blobAsked.delete(t.id);
    if (!st.aiVerify || !this.deps.verify || !this.ai.usable) return;

    const v = this.deps.video;
    const far = isLowResTable(polyBounds(t.quad), v.videoWidth, v.videoHeight);
    // A party already at the table when the camera started is almost surely
    // real: it is checked while its seating is still being confirmed, so the
    // answer is back by the time it is (walk-ins wait for confirmation).
    const bootPending = phase === "SEATING_PENDING" && this.bootParty.has(t.id);
    // The fallback detector cannot see dishes (bowls under 0.12 on the demo's
    // busy tables): without the table check the AI is the only food signal.
    const blind = this.diag.fallback && this.classifierState !== "ready";
    let reason: VerifyReason | null = waitingTrigger({
      waiting: phase === "WAITING" || bootPending,
      dish: detectedDish || this.ai.hasDish(t.id),
      waitingMs: now - (this.phaseAt.get(t.id) ?? now),
      lowRes: far,
      blind,
      boot: this.bootParty.has(t.id),
      checks: this.ai.checksFor(t.id),
      now,
    });
    if (!reason) {
      if (now - (this.lastVerify.get(t.id) ?? -Infinity) < VERIFY_EVERY_MS) return;
      // An unclassed blob for 4 s that the detector cannot name.
      if (verdict && verdict.blobSeconds >= 4 && !detectedDish && !this.blobAsked.has(t.id)) reason = "blob";
      // Just turned "needs cleaning": asked only when the local evidence is weak (verifyPolicy.ts).
      else if (entered && cleaningCheckNeeded({ far, directLeftovers })) reason = "needs_cleaning";
      if (!reason) return;
      this.lastVerify.set(t.id, now);
      if (reason === "blob") this.blobAsked.add(t.id);
    }
    const jpeg = this.verifyCrop(t.quad);
    if (!jpeg) return;
    const reference = this.refJpeg.get(this.geo.get(t.id)?.key ?? "") ?? null;
    // Live: fire and forget (frames never wait for it). Scorecard: awaited before the next frame.
    const job = this.ai.ask({ tableId: t.id, reason, jpeg, reference, far, blind }, now);
    if (this.stepped) {
      const before = this.pendingVerify;
      this.pendingVerify = before ? Promise.all([before, job]).then(() => undefined) : job;
    }
  }
}

/** Colour of a detection on the overlay. */
export const overlayHex = (d: OverlayDet) => GROUP_META[d.group].hex;

/** Recently seen table boxes that overlap none of the given ones. */
export function freeTables(found: { box: ROI; score: number }[], taken: ROI[]): { box: ROI; score: number }[] {
  return found.filter((f) => !taken.some((t) => iou(t, f.box) > 0.3));
}

export type { Track };
