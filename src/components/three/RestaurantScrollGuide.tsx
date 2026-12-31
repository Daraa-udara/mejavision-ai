"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { ArrowDown, ArrowRight } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { getActiveWebglSlot, notifyWebglResume, reportWebglVisibility, subscribeWebglActive } from "./webglCoordinator";

interface ChapterDef {
  id: number;
  step: string;
  shortName: string;
  headline: string;
  subtitle: string;
  window: [number, number, number, number]; // [start, fadeInEnd, fadeOutStart, end]
  midpoint: number;
}

const CHAPTERS: ChapterDef[] = [
  {
    id: 0,
    step: "1",
    shortName: "Storefront Entry",
    headline: "Step inside the dining floor before the rush hits.",
    subtitle:
      "Scroll to zoom through the storefront doors and follow how Edge CV turns overhead cameras into live floor intelligence.",
    window: [-0.01, 0.0, 0.115, 0.145],
    midpoint: 0.04,
  },
  {
    id: 1,
    step: "2",
    shortName: "Overhead CV Grid",
    headline: "Existing CCTV maps all eight tables locally.",
    subtitle:
      "Browser-side 2×2 tile scanning tracks seat occupancy and dwell timers in memory without uploading a single frame.",
    window: [0.155, 0.185, 0.275, 0.305],
    midpoint: 0.23,
  },
  {
    id: 2,
    step: "3",
    shortName: "Table ROI-Zoom",
    headline: "Optical ROI-Zoom reads cups, plates, and idle surfaces.",
    subtitle:
      "A 6× crop locks onto Meja 2 to separate active diners from a single forgotten coffee cup or uncleared tableware.",
    window: [0.315, 0.345, 0.445, 0.48],
    midpoint: 0.4,
  },
  {
    id: 3,
    step: "4",
    shortName: "Rush Cost Meter",
    headline: "Every overtime minute carries a real Rupiah cost.",
    subtitle:
      "When four parties queue at the door, live dwell time cross-checks POS bills and 12-minute kitchen SLAs in real time.",
    window: [0.49, 0.52, 0.62, 0.655],
    midpoint: 0.575,
  },
  {
    id: 4,
    step: "5",
    shortName: "HITL Dispatch",
    headline: "AI plans the floor fix. Managers hold the tap.",
    subtitle:
      "Urgent kitchen tickets bump automatically while guest upsells and dirty resets wait for one-tap manager approval.",
    window: [0.665, 0.695, 0.805, 0.84],
    midpoint: 0.755,
  },
  {
    id: 5,
    step: "6",
    shortName: "Floor Restored",
    headline: "Faster table turns, higher SLA, verified ledger.",
    subtitle:
      "Every approved move syncs straight to the Command Center, Staff Runner queue, and hash-chained audit ledger.",
    window: [0.85, 0.89, 1.01, 1.02],
    midpoint: 0.94,
  },
];

// 8 dining tables arranged in 2 realistic restaurant aisles inside the interior
interface TableSpec {
  id: string;
  label: string;
  x: number;
  z: number;
  role: "urgent" | "low_yield" | "dirty" | "dining" | "available";
}

const FLOOR_TABLES: TableSpec[] = [
  { id: "T1", label: "MEJA 1", x: -3.2, z: 1.6, role: "urgent" },
  { id: "T2", label: "MEJA 2", x: -1.0, z: 1.6, role: "low_yield" },
  { id: "T3", label: "MEJA 3", x: 1.3, z: 1.6, role: "dining" },
  { id: "T4", label: "MEJA 4", x: 3.5, z: 1.6, role: "available" },
  { id: "T5", label: "MEJA 5", x: -3.2, z: -1.4, role: "dirty" },
  { id: "T6", label: "MEJA 6", x: -1.0, z: -1.4, role: "dining" },
  { id: "T7", label: "MEJA 7", x: 1.3, z: -1.4, role: "dining" },
  { id: "T8", label: "MEJA 8", x: 3.5, z: -1.4, role: "available" },
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Deterministic chapter opacity envelope so chapters never overlap */
function chapterOpacity(
  p: number,
  start: number,
  fadeInEnd: number,
  fadeOutStart: number,
  end: number,
): number {
  if (p < start || p > end) return 0;
  if (p < fadeInEnd) return smoothstep(start, fadeInEnd, p);
  if (p <= fadeOutStart) return 1;
  return 1 - smoothstep(fadeOutStart, end, p);
}

function chapterTranslateY(
  p: number,
  start: number,
  fadeInEnd: number,
  fadeOutStart: number,
  end: number,
): number {
  if (p <= fadeInEnd) {
    return THREE.MathUtils.lerp(12, 0, smoothstep(start, fadeInEnd, p));
  }
  if (p >= fadeOutStart) {
    return THREE.MathUtils.lerp(0, -8, smoothstep(fadeOutStart, end, p));
  }
  return 0;
}

function activeChapterForProgress(p: number): number {
  if (p < 0.15) return 0;
  if (p < 0.31) return 1;
  if (p < 0.485) return 2;
  if (p < 0.66) return 3;
  if (p < 0.845) return 4;
  return 5;
}

function createDotTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const s = 64;
  const canvas = document.createElement("canvas");
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.62, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.84, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Crisp canvas fascia sign texture ("GTU  RESTAURANT") mounted above the wireframe storefront */
function createFasciaSignTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#181716";
  ctx.fillRect(0, 0, 512, 96);

  ctx.strokeStyle = "#EA580C";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 88);

  ctx.fillStyle = "#EA580C";
  ctx.fillRect(24, 24, 12, 48);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 34px sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("GTU", 52, 42);

  ctx.fillStyle = "#DFDAD2";
  ctx.font = "600 17px sans-serif";
  ctx.fillText("GERADO TIMOTHY UDARA", 136, 42);

  ctx.fillStyle = "#EA580C";
  ctx.font = "600 13px monospace";
  ctx.fillText("MEJAVISION EDGE CV FLOOR", 52, 72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Build a clean architectural 3D corner-bracket reticle for ROI-Zoom */
function createCornerReticle(w: number, d: number, corner: number, mat: THREE.LineBasicMaterial) {
  const hw = w / 2;
  const hd = d / 2;
  const c = corner;
  const coords = [
    // Front-left
    -hw, 0, hd - c, -hw, 0, hd, -hw, 0, hd, -hw + c, 0, hd,
    // Front-right
    hw - c, 0, hd, hw, 0, hd, hw, 0, hd, hw, 0, hd - c,
    // Back-left
    -hw, 0, -hd + c, -hw, 0, -hd, -hw, 0, -hd, -hw + c, 0, -hd,
    // Back-right
    hw - c, 0, -hd, hw, 0, -hd, hw, 0, -hd, hw, 0, -hd + c,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
  return { mesh: new THREE.LineSegments(geo, mat), geometry: geo };
}

/** Accessible reduced-motion fallback view */
function ReducedMotionScrollGuide({
  onSkip,
  dashboardHref,
}: {
  onSkip: () => void;
  dashboardHref: string;
}) {
  const [idx, setIdx] = useState(0);
  const ch = CHAPTERS[idx];
  return (
    <section
      id="scroll-guide"
      className="scroll-mt-14 border-b border-[#DFDAD2] bg-[#F6F6F4] py-16 text-[#18181B]"
    >
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-xs font-semibold text-[#EA580C]">
            {ch.step} / {CHAPTERS.length} — {ch.shortName}
          </span>
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-3 py-1 text-xs font-semibold text-[#4E4844] hover:border-[#EA580C] hover:text-[#EA580C]"
          >
            <span>Skip Guide</span>
            <ArrowDown className="h-3 w-3" />
          </button>
        </div>
        <h2 className="mt-4 max-w-2xl font-display text-3xl font-bold tracking-tight text-[#18181B] sm:text-4xl">
          {ch.headline}
        </h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#4E4844]">{ch.subtitle}</p>

        <div className="mt-6 flex flex-wrap gap-2">
          {CHAPTERS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setIdx(c.id)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                c.id === idx
                  ? "border-[#18181B] bg-[#18181B] text-white"
                  : "border-[#DFDAD2] bg-white text-[#4E4844] hover:border-[#6E6761] hover:text-[#18181B]"
              }`}
            >
              {c.step}. {c.shortName}
            </button>
          ))}
        </div>

        {idx === CHAPTERS.length - 1 && (
          <Link
            href={dashboardHref}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#18181B] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
          >
            <span>Open Command Center</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </section>
  );
}

export default function RestaurantScrollGuide() {
  const { authenticated } = useAuth();
  const dashboardHref = authenticated ? "/dashboard" : "/login?callbackUrl=/dashboard";

  const trackRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const scrollCueRef = useRef<HTMLDivElement>(null);
  const chapterDomRefs = useRef<(HTMLDivElement | null)[]>([]);
  const microTagRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const zoomMetricsRef = useRef<HTMLSpanElement>(null);
  const oppCostMetricsRef = useRef<HTMLSpanElement>(null);
  const hitlStatusRef = useRef<HTMLSpanElement>(null);

  const [activeChapter, setActiveChapter] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);

  // Defer allocating the second WebGLRenderer until user approaches #scroll-guide
  // so ONLY ONE WebGL context exists in GPU VRAM during the #tour 3D scroll!
  useEffect(() => {
    const track = trackRef.current;
    if (!track || nearViewport) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNearViewport(true);
          io.disconnect();
        }
      },
      { rootMargin: "500px 0px" },
    );
    io.observe(track);
    return () => io.disconnect();
  }, [nearViewport]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const scrollToChapter = useCallback((midpoint: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const trackTopDoc = window.scrollY + rect.top;
    const scrollable = Math.max(1, rect.height - window.innerHeight);
    window.scrollTo({
      top: trackTopDoc + midpoint * scrollable,
      behavior: "smooth",
    });
  }, []);

  const skipGuide = useCallback(() => {
    const target = document.getElementById("capabilities") ?? document.getElementById("how-it-works");
    if (target) {
      target.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const track = trackRef.current;
    if (track) {
      const rect = track.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + rect.bottom, behavior: "smooth" });
    }
  }, []);

  // Main Three.js Guided Restaurant Fly-In Engine (lazy-initialized near viewport & paused off-screen)
  useEffect(() => {
    if (reducedMotion || !nearViewport) return;
    const host = canvasHostRef.current;
    const track = trackRef.current;
    if (!host || !track) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    renderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2("#F6F6F4", 0.011);

    const camera = new THREE.PerspectiveCamera(
      43,
      (host.clientWidth || window.innerWidth) / Math.max(1, host.clientHeight || window.innerHeight),
      0.1,
      95,
    );

    const disposablesGeo: THREE.BufferGeometry[] = [];
    const disposablesMat: THREE.Material[] = [];
    const disposablesTex: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposablesGeo.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposablesMat.push(m);
      return m;
    };

    const dotTex = createDotTexture();
    if (dotTex) disposablesTex.push(dotTex);
    const fasciaTex = createFasciaSignTexture();
    if (fasciaTex) disposablesTex.push(fasciaTex);

    // Architectural palette colors
    const colCharcoal = new THREE.Color(0x4e4844);
    const colOrange = new THREE.Color(0xea580c);
    const colCrimson = new THREE.Color(0xdc2626);
    const colAmber = new THREE.Color(0xd97706);
    const colEmerald = new THREE.Color(0x059669);
    const colTeal = new THREE.Color(0x0891b2);
    const scratchColor = new THREE.Color();

    // 1. Warm Architectural Floor Grid + Restaurant Dining Floor Plinth
    const gridHelper = new THREE.GridHelper(48, 48, 0xd4cdc6, 0xe8e3dc);
    gridHelper.position.set(0, 0, 1.5);
    const gridMat = gridHelper.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.65;
    scene.add(gridHelper);

    // Restaurant interior slab (10.4m wide x 9.6m deep, z = -4.6..+5.0)
    const floorEdgeGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(10.6, 0.08, 9.8)));
    const floorEdgeMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0.72 }),
    );
    const floorEdge = new THREE.LineSegments(floorEdgeGeo, floorEdgeMat);
    floorEdge.position.set(0, 0.04, 0.2);
    scene.add(floorEdge);

    const floorFillGeo = trackGeo(new THREE.PlaneGeometry(10.56, 9.76));
    const floorFillMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xefece7,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const floorFill = new THREE.Mesh(floorFillGeo, floorFillMat);
    floorFill.rotation.x = -Math.PI / 2;
    floorFill.position.set(0, 0.015, 0.2);
    scene.add(floorFill);

    // Street sidewalk approach strip + architectural curb lines outside the restaurant (z = +5.2..+12.2)
    const walkwayGeo = trackGeo(new THREE.PlaneGeometry(3.4, 7.0));
    const walkwayMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xdfdad2,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const walkway = new THREE.Mesh(walkwayGeo, walkwayMat);
    walkway.rotation.x = -Math.PI / 2;
    walkway.position.set(0, 0.012, 8.6);
    scene.add(walkway);

    const curbPts = [
      -1.7, 0.03, 5.2, -1.7, 0.03, 12.1,
      1.7, 0.03, 5.2, 1.7, 0.03, 12.1,
      -6.2, 0.03, 7.4, 6.2, 0.03, 7.4,
    ];
    const curbGeo = trackGeo(new THREE.BufferGeometry());
    curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPts, 3));
    const curbMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x8c847d, transparent: true, opacity: 0.5 }),
    );
    scene.add(new THREE.LineSegments(curbGeo, curbMat));

    // 2. CHAPTER 1: Restaurant Storefront Facade at z = 5.1 (Camera zooms straight through opening glass doors!)
    const facadeGroup = new THREE.Group();
    facadeGroup.position.set(0, 0, 5.1);

    const facadeLineMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0.92 }),
    );
    const facadeAccentLineMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.95 }),
    );
    const facadeGlassMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const facadeWallMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x262321,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );

    // Left & Right storefront wings (leaving a 2.8m wide central entrance doorway from x=-1.4..+1.4)
    const wingGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(3.9, 3.6, 0.22)));
    const wingGlassGeo = trackGeo(new THREE.PlaneGeometry(3.55, 2.75));
    [-3.35, 3.35].forEach((wx) => {
      const wing = new THREE.LineSegments(wingGeo, facadeLineMat);
      wing.position.set(wx, 1.8, 0);
      facadeGroup.add(wing);

      const glass = new THREE.Mesh(wingGlassGeo, facadeGlassMat);
      glass.position.set(wx, 1.65, 0);
      facadeGroup.add(glass);

      // Vertical architectural window mullions
      const mullionGeo = trackGeo(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(wx, 0.28, 0),
        new THREE.Vector3(wx, 3.02, 0),
      ]));
      facadeGroup.add(new THREE.Line(mullionGeo, facadeLineMat));
    });

    // Upper transom & terracotta architectural cornice fascia spanning full width
    const corniceGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(10.6, 0.78, 0.34)));
    const cornice = new THREE.LineSegments(corniceGeo, facadeLineMat);
    cornice.position.set(0, 3.99, 0.04);
    facadeGroup.add(cornice);

    const corniceFillGeo = trackGeo(new THREE.BoxGeometry(10.56, 0.74, 0.3));
    const corniceFill = new THREE.Mesh(corniceFillGeo, facadeWallMat);
    corniceFill.position.set(0, 3.99, 0.04);
    facadeGroup.add(corniceFill);

    // Cantilevered orange entrance canopy overhang projecting toward the street
    const canopyEdgeGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(3.8, 0.14, 1.35)));
    const canopyEdge = new THREE.LineSegments(canopyEdgeGeo, facadeAccentLineMat);
    canopyEdge.position.set(0, 3.16, 0.72);
    facadeGroup.add(canopyEdge);

    const canopyTopGeo = trackGeo(new THREE.PlaneGeometry(3.76, 1.32));
    const canopyTopMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xea580c,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const canopyTop = new THREE.Mesh(canopyTopGeo, canopyTopMat);
    canopyTop.rotation.x = -Math.PI / 2;
    canopyTop.position.set(0, 3.22, 0.72);
    facadeGroup.add(canopyTop);

    // Illuminated GTU Restaurant fascia sign panel above canopy
    const signPlaneGeo = trackGeo(new THREE.PlaneGeometry(3.4, 0.64));
    const signMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: fasciaTex ?? undefined,
        color: fasciaTex ? 0xffffff : 0x181716,
        transparent: true,
        opacity: 0.96,
      }),
    );
    const signMesh = new THREE.Mesh(signPlaneGeo, signMat);
    signMesh.position.set(0, 3.98, 0.23);
    facadeGroup.add(signMesh);

    // Swinging Double Glass Entrance Doors (pivots at x = -1.4 and x = +1.4, swing open inward!)
    const doorGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.38, 2.95, 0.06)));
    const doorPaneGeo = trackGeo(new THREE.PlaneGeometry(1.26, 2.75));
    const handleGeo = trackGeo(new THREE.BoxGeometry(0.05, 0.55, 0.09));
    const handleMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.95 }),
    );

    const leftDoorPivot = new THREE.Group();
    leftDoorPivot.position.set(-1.4, 0, 0);
    const leftDoorFrame = new THREE.LineSegments(doorGeo, facadeAccentLineMat);
    leftDoorFrame.position.set(0.69, 1.48, 0);
    leftDoorPivot.add(leftDoorFrame);
    const leftDoorGlass = new THREE.Mesh(doorPaneGeo, facadeGlassMat);
    leftDoorGlass.position.set(0.69, 1.48, 0);
    leftDoorPivot.add(leftDoorGlass);
    const leftHandle = new THREE.Mesh(handleGeo, handleMat);
    leftHandle.position.set(1.22, 1.25, 0.03);
    leftDoorPivot.add(leftHandle);
    facadeGroup.add(leftDoorPivot);

    const rightDoorPivot = new THREE.Group();
    rightDoorPivot.position.set(1.4, 0, 0);
    const rightDoorFrame = new THREE.LineSegments(doorGeo, facadeAccentLineMat);
    rightDoorFrame.position.set(-0.69, 1.48, 0);
    rightDoorPivot.add(rightDoorFrame);
    const rightDoorGlass = new THREE.Mesh(doorPaneGeo, facadeGlassMat);
    rightDoorGlass.position.set(-0.69, 1.48, 0);
    rightDoorPivot.add(rightDoorGlass);
    const rightHandle = new THREE.Mesh(handleGeo, handleMat);
    rightHandle.position.set(-1.22, 1.25, 0.03);
    rightDoorPivot.add(rightHandle);
    facadeGroup.add(rightDoorPivot);

    // Two minimalist architectural planter boxes flanking the restaurant entrance
    const planterGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.68, 0.62, 0.68)));
    const foliageGeo = trackGeo(new THREE.IcosahedronGeometry(0.36, 0));
    const foliageWireGeo = trackGeo(new THREE.EdgesGeometry(foliageGeo));
    const foliageMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x059669, transparent: true, opacity: 0.72 }),
    );
    [-2.05, 2.05].forEach((px) => {
      const box = new THREE.LineSegments(planterGeo, facadeLineMat);
      box.position.set(px, 0.31, 0.72);
      facadeGroup.add(box);
      const bush = new THREE.LineSegments(foliageWireGeo, foliageMat);
      bush.position.set(px, 0.88, 0.72);
      facadeGroup.add(bush);
    });

    scene.add(facadeGroup);

    // 3. Back Wall: Kitchen Pass & Espresso/Manager Counter at z = -4.15
    const backWallGroup = new THREE.Group();
    const interiorLineMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0.85 }),
    );
    const wallWireMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x4e4844, transparent: true, opacity: 0.55 }),
    );
    const counterEdgeGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(6.8, 1.05, 0.92)));
    const counterFillGeo = trackGeo(new THREE.BoxGeometry(6.76, 1.02, 0.88));
    const counterFillMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x181716,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    );
    const kitchenCounter = new THREE.LineSegments(counterEdgeGeo, interiorLineMat);
    kitchenCounter.position.set(0, 0.53, -3.75);
    backWallGroup.add(kitchenCounter);
    const kitchenFill = new THREE.Mesh(counterFillGeo, counterFillMat);
    kitchenFill.position.set(0, 0.52, -3.75);
    backWallGroup.add(kitchenFill);

    // Overhead kitchen pass hood
    const hoodGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(6.8, 0.44, 0.92)));
    const hood = new THREE.LineSegments(hoodGeo, wallWireMat);
    hood.position.set(0, 2.8, -3.75);
    backWallGroup.add(hood);

    // Subtle interior side perimeter beams & warm hanging pendant lamps visible through the storefront doors
    const sideWallGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.12, 3.6, 9.6)));
    [-5.25, 5.25].forEach((sx) => {
      const sw = new THREE.LineSegments(sideWallGeo, wallWireMat);
      sw.position.set(sx, 1.8, 0.2);
      backWallGroup.add(sw);
    });

    const pendantShadeGeo = trackGeo(new THREE.EdgesGeometry(new THREE.ConeGeometry(0.24, 0.22, 8)));
    const pendantBulbGeo = trackGeo(new THREE.SphereGeometry(0.06, 8, 8));
    const pendantCordMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x4e4844, transparent: true, opacity: 0.55 }),
    );
    const pendantBulbMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.85 }),
    );
    [
      [-2.1, 1.6],
      [0.15, 1.6],
      [2.4, 1.6],
      [-2.1, -1.4],
      [0.15, -1.4],
      [2.4, -1.4],
    ].forEach(([lx, lz]) => {
      const cordGeo = trackGeo(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(lx, 3.6, lz),
          new THREE.Vector3(lx, 2.75, lz),
        ]),
      );
      backWallGroup.add(new THREE.Line(cordGeo, pendantCordMat));
      const shade = new THREE.LineSegments(pendantShadeGeo, interiorLineMat);
      shade.position.set(lx, 2.66, lz);
      backWallGroup.add(shade);
      const bulb = new THREE.Mesh(pendantBulbGeo, pendantBulbMat);
      bulb.position.set(lx, 2.58, lz);
      backWallGroup.add(bulb);
    });
    scene.add(backWallGroup);

    // 4. Overhead CCTV Camera Rig + 2×2 Tile Scan Sweep Plane (Chapter 2)
    const cvRigGroup = new THREE.Group();
    const camHousingGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.62, 0.3, 0.42)));
    const camLensGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.15, 0.22, 16));
    const camMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const camMeshMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0x181716, transparent: true, opacity: 0 }),
    );
    const camHousing = new THREE.LineSegments(camHousingGeo, camMat);
    camHousing.position.set(0, 4.45, 0.1);
    cvRigGroup.add(camHousing);
    const camLens = new THREE.Mesh(camLensGeo, camMeshMat);
    camLens.position.set(0, 4.2, 0.1);
    cvRigGroup.add(camLens);

    // Vision frustum pyramid lines from ceiling camera to the 4 corners of the dining floor
    const frustumPts = [
      0, 4.18, 0.1, -4.6, 0.06, 3.6,
      0, 4.18, 0.1, 4.6, 0.06, 3.6,
      0, 4.18, 0.1, -4.6, 0.06, -3.2,
      0, 4.18, 0.1, 4.6, 0.06, -3.2,
      // 2x2 Quadrant dividers on the floor
      0, 0.06, 3.6, 0, 0.06, -3.2,
      -4.6, 0.06, 0.2, 4.6, 0.06, 0.2,
    ];
    const frustumGeo = trackGeo(new THREE.BufferGeometry());
    frustumGeo.setAttribute("position", new THREE.Float32BufferAttribute(frustumPts, 3));
    const frustumMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    cvRigGroup.add(new THREE.LineSegments(frustumGeo, frustumMat));

    // Sweeping horizontal CV scan bar moving across z = 3.6..-3.2
    const scanBarGeo = trackGeo(new THREE.PlaneGeometry(9.2, 0.36));
    const scanBarMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xea580c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const scanBar = new THREE.Mesh(scanBarGeo, scanBarMat);
    scanBar.rotation.x = -Math.PI / 2;
    scanBar.position.set(0, 0.09, 3.6);
    cvRigGroup.add(scanBar);
    scene.add(cvRigGroup);

    // 5. Eight Architectural Dining Tables (Meja 1–8) + Chairs + Diner Silhouettes + Tableware
    const tableTopGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.18, 0.07, 0.92)));
    const tableTopFillGeo = trackGeo(new THREE.BoxGeometry(1.16, 0.05, 0.9));
    const tableLegGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.14, 0.72, 0.14)));
    const chairGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.42, 0.48, 0.42)));
    const zoneFrameGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.62, 0.03, 1.48)));
    const zoneFillGeo = trackGeo(new THREE.PlaneGeometry(1.58, 1.44));
    const dinerTorsoGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 0.48, 12));
    const dinerHeadGeo = trackGeo(new THREE.SphereGeometry(0.11, 12, 10));

    interface TableNode {
      spec: TableSpec;
      zoneLineMat: THREE.LineBasicMaterial;
      zoneFillMat: THREE.MeshBasicMaterial;
      topFillMat: THREE.MeshBasicMaterial;
      dinerMat: THREE.MeshBasicMaterial;
      dinerGroup: THREE.Group;
    }

    const tableNodes: TableNode[] = [];
    const tableWireMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0.88 }),
    );
    const chairWireMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x6e6761, transparent: true, opacity: 0.65 }),
    );

    FLOOR_TABLES.forEach((spec) => {
      const grp = new THREE.Group();
      grp.position.set(spec.x, 0, spec.z);

      const zoneLineMat = trackMat(
        new THREE.LineBasicMaterial({ color: 0x4e4844, transparent: true, opacity: 0.25 }),
      );
      const zoneFillMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xea580c,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      const topFillMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xdfdad2,
          transparent: true,
          opacity: 0.72,
        }),
      );
      const dinerMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x181716,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
        }),
      );

      // Floor CV zone bounding box
      const zLine = new THREE.LineSegments(zoneFrameGeo, zoneLineMat);
      zLine.position.set(0, 0.025, 0);
      grp.add(zLine);
      const zFill = new THREE.Mesh(zoneFillGeo, zoneFillMat);
      zFill.rotation.x = -Math.PI / 2;
      zFill.position.set(0, 0.02, 0);
      grp.add(zFill);

      // Table tabletop + central pedestal
      const topWire = new THREE.LineSegments(tableTopGeo, tableWireMat);
      topWire.position.set(0, 0.76, 0);
      grp.add(topWire);
      const topFill = new THREE.Mesh(tableTopFillGeo, topFillMat);
      topFill.position.set(0, 0.75, 0);
      grp.add(topFill);
      const leg = new THREE.LineSegments(tableLegGeo, tableWireMat);
      leg.position.set(0, 0.36, 0);
      grp.add(leg);

      // Two opposing chairs
      [-0.68, 0.68].forEach((cz) => {
        const ch = new THREE.LineSegments(chairGeo, chairWireMat);
        ch.position.set(0, 0.24, cz);
        grp.add(ch);
      });

      // Anonymous seated guest silhouettes for occupied tables
      const dinerGroup = new THREE.Group();
      if (spec.role !== "available" && spec.role !== "dirty") {
        const seatsZ = spec.role === "low_yield" ? [0.64] : [-0.64, 0.64];
        seatsZ.forEach((sz) => {
          const torso = new THREE.Mesh(dinerTorsoGeo, dinerMat);
          torso.position.set(0, 0.78, sz);
          dinerGroup.add(torso);
          const head = new THREE.Mesh(dinerHeadGeo, dinerMat);
          head.position.set(0, 1.15, sz);
          dinerGroup.add(head);
        });
      }
      grp.add(dinerGroup);

      // Special hero tableware props on Meja 2 (Chapter 3 ROI-Zoom subject!)
      if (spec.id === "T2") {
        // Laptop silhouette (base + angled screen)
        const lapBaseGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.38, 0.02, 0.26)));
        const lapScreenGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.38, 0.24, 0.02)));
        const lapMat = trackMat(
          new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0.92 }),
        );
        const lapBase = new THREE.LineSegments(lapBaseGeo, lapMat);
        lapBase.position.set(-0.14, 0.81, 0.14);
        grp.add(lapBase);
        const lapScreen = new THREE.LineSegments(lapScreenGeo, lapMat);
        lapScreen.position.set(-0.14, 0.92, 0.01);
        lapScreen.rotation.x = -0.22;
        grp.add(lapScreen);

        // Single coffee cup + saucer (highlighted in terracotta orange by ROI-Zoom!)
        const cupGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.044, 0.11, 16));
        const cupWireGeo = trackGeo(new THREE.EdgesGeometry(cupGeo));
        const cupMat = trackMat(
          new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.96 }),
        );
        const cup = new THREE.LineSegments(cupWireGeo, cupMat);
        cup.position.set(0.28, 0.855, 0.08);
        grp.add(cup);
        const saucerGeo = trackGeo(new THREE.RingGeometry(0.06, 0.095, 24));
        const saucerMat = trackMat(
          new THREE.MeshBasicMaterial({
            color: 0xea580c,
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide,
          }),
        );
        const saucer = new THREE.Mesh(saucerGeo, saucerMat);
        saucer.rotation.x = -Math.PI / 2;
        saucer.position.set(0.28, 0.802, 0.08);
        grp.add(saucer);
      }

      // Leftover plates on Meja 5 (Dirty table reset subject)
      if (spec.id === "T5") {
        const plateGeo = trackGeo(new THREE.RingGeometry(0.07, 0.13, 20));
        const plateMat = trackMat(
          new THREE.MeshBasicMaterial({
            color: 0xd97706,
            transparent: true,
            opacity: 0.72,
            side: THREE.DoubleSide,
          }),
        );
        [
          [-0.24, 0.12],
          [0.22, -0.14],
        ].forEach(([px, pz]) => {
          const pl = new THREE.Mesh(plateGeo, plateMat);
          pl.rotation.x = -Math.PI / 2;
          pl.position.set(px, 0.805, pz);
          grp.add(pl);
        });
      }

      scene.add(grp);
      tableNodes.push({ spec, zoneLineMat, zoneFillMat, topFillMat, dinerMat, dinerGroup });
    });

    // 6. CHAPTER 3: 6× Optical ROI-Zoom Reticle & Surface Scan Ring over Meja 2 [-1.0, 0.82, 1.6]
    const roiGroup = new THREE.Group();
    roiGroup.position.set(-1.0, 0.83, 1.6);
    const roiReticleMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const roiReticle = createCornerReticle(1.36, 1.1, 0.28, roiReticleMat);
    trackGeo(roiReticle.geometry);
    roiGroup.add(roiReticle.mesh);

    const roiRingGeo = trackGeo(new THREE.RingGeometry(0.14, 0.17, 36));
    const roiRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xea580c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const roiRing = new THREE.Mesh(roiRingGeo, roiRingMat);
    roiRing.rotation.x = -Math.PI / 2;
    roiRing.position.set(0.28, 0.02, 0.08); // Centered directly on the single coffee cup
    roiGroup.add(roiRing);
    scene.add(roiGroup);

    // 7. CHAPTER 4: Door Queue Silhouettes + Opportunity-Cost Pillar (Meja 2) + SLA Pulse Rings (Meja 1)
    const queueGroup = new THREE.Group();
    const queueMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x181716,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const queueRingGeo = trackGeo(new THREE.RingGeometry(0.2, 0.25, 24));
    const queueRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xea580c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const qBodyGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 1.12, 12));
    const qHeadGeo = trackGeo(new THREE.SphereGeometry(0.12, 12, 10));
    [
      [0.35, 3.85],
      [0.95, 4.15],
      [1.55, 4.45],
      [2.15, 4.75],
    ].forEach(([qx, qz]) => {
      const body = new THREE.Mesh(qBodyGeo, queueMat);
      body.position.set(qx, 0.56, qz);
      queueGroup.add(body);
      const head = new THREE.Mesh(qHeadGeo, queueMat);
      head.position.set(qx, 1.3, qz);
      queueGroup.add(head);
      const ring = new THREE.Mesh(queueRingGeo, queueRingMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(qx, 0.03, qz);
      queueGroup.add(ring);
    });
    scene.add(queueGroup);

    // Rising architectural Rupiah Opportunity-Cost pillar over Meja 2
    const oppPillarGeo = trackGeo(new THREE.BoxGeometry(0.32, 1.0, 0.32));
    const oppPillarWireGeo = trackGeo(new THREE.EdgesGeometry(oppPillarGeo));
    const oppPillarFillMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xea580c,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const oppPillarWireMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const oppPillarGroup = new THREE.Group();
    oppPillarGroup.position.set(-1.0, 0.85, 1.6);
    const oppPillarFill = new THREE.Mesh(oppPillarGeo, oppPillarFillMat);
    oppPillarFill.position.y = 0.5;
    oppPillarGroup.add(oppPillarFill);
    const oppPillarWire = new THREE.LineSegments(oppPillarWireGeo, oppPillarWireMat);
    oppPillarWire.position.y = 0.5;
    oppPillarGroup.add(oppPillarWire);
    scene.add(oppPillarGroup);

    // Concentric Crimson SLA Breach Shockwaves radiating from Meja 1 (-3.2, 1.6)
    const slaRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
    const slaRingGeo = trackGeo(new THREE.RingGeometry(0.68, 0.78, 48));
    for (let i = 0; i < 3; i++) {
      const mat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xdc2626,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      const mesh = new THREE.Mesh(slaRingGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(-3.2, 0.04 + i * 0.004, 1.6);
      scene.add(mesh);
      slaRings.push({ mesh, mat, phase: i / 3 });
    }

    // 8. CHAPTER 5: Agentic HITL Gate & Illuminated Kitchen-to-Table Runner Dispatch Paths
    const dispatchGroup = new THREE.Group();

    // Path A (Autonomous Kitchen Bump -> Meja 1)
    const pathACurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.1, 0.22, -3.25),
      new THREE.Vector3(-2.9, 0.32, -0.8),
      new THREE.Vector3(-3.2, 0.22, 1.6),
    ]);
    const pathAMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x181716, transparent: true, opacity: 0 }),
    );
    const pathAGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(pathACurve.getPoints(48)));
    dispatchGroup.add(new THREE.Line(pathAGeo, pathAMat));

    // Path B (HITL Approved Soft Upsell Runner -> Meja 2)
    const pathBCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.22, -3.25),
      new THREE.Vector3(-0.35, 0.45, -0.6),
      new THREE.Vector3(-1.0, 0.22, 1.6),
    ]);
    const pathBMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const pathBGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(pathBCurve.getPoints(48)));
    dispatchGroup.add(new THREE.Line(pathBGeo, pathBMat));

    // Path C (Dirty Reset Runner -> Meja 5)
    const pathCCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.2, 0.22, -3.25),
      new THREE.Vector3(-2.3, 0.34, -2.35),
      new THREE.Vector3(-3.2, 0.22, -1.4),
    ]);
    const pathCMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x059669, transparent: true, opacity: 0 }),
    );
    const pathCGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(pathCCurve.getPoints(36)));
    dispatchGroup.add(new THREE.Line(pathCGeo, pathCMat));

    // Floating HITL Gate architectural frame hovering at the pass counter
    const hitlGateGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.7, 0.9, 0.1)));
    const hitlGateMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const hitlGate = new THREE.LineSegments(hitlGateGeo, hitlGateMat);
    hitlGate.position.set(0.0, 1.75, -3.25);
    dispatchGroup.add(hitlGate);

    // Runner light-stream particles flowing along all 3 dispatch paths
    const RUNNER_PARTICLES = 72;
    const runnerPositions = new Float32Array(RUNNER_PARTICLES * 3);
    const runnerGeo = trackGeo(new THREE.BufferGeometry());
    const runnerAttr = new THREE.BufferAttribute(runnerPositions, 3);
    runnerGeo.setAttribute("position", runnerAttr);
    const runnerMat = trackMat(
      new THREE.PointsMaterial({
        color: 0xea580c,
        size: 0.22,
        map: dotTex ?? undefined,
        transparent: true,
        opacity: 0,
        alphaTest: 0.05,
        depthWrite: false,
      }),
    );
    dispatchGroup.add(new THREE.Points(runnerGeo, runnerMat));
    scene.add(dispatchGroup);

    // 9. CHAPTER 6: Architectural Pull-Back Framing Border
    const pullFrameGeo = trackGeo(new THREE.EdgesGeometry(new THREE.BoxGeometry(12.0, 0.05, 11.2)));
    const pullFrameMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0 }),
    );
    const pullFrame = new THREE.LineSegments(pullFrameGeo, pullFrameMat);
    pullFrame.position.set(0, 0.06, 0.2);
    scene.add(pullFrame);

    // 10. SYNCHRONIZED CAMERA SPLINES (Street -> Zoom THROUGH Doors -> Overhead CV -> Table ROI-Zoom -> Rush Queue -> Dispatch -> Pull-Back)
    const cameraPosCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 2.25, 13.8), // Ch1a: Outside on the street facing GTU restaurant storefront
      new THREE.Vector3(0.0, 1.85, 5.8), // Ch1b: Zooming straight through the opening double glass doors!
      new THREE.Vector3(3.4, 5.8, 5.4), // Ch2: Rising high inside for 2x2 overhead CV floor view
      new THREE.Vector3(0.45, 2.15, 3.35), // Ch3: Intimate 6x ROI-Zoom dive right onto Meja 2 tabletop
      new THREE.Vector3(3.6, 3.1, 6.2), // Ch4: Diagonal framing door queue + Meja 1 SLA + Meja 2 Opp-Cost pillar
      new THREE.Vector3(3.2, 4.4, 2.2), // Ch5: Sweeping across kitchen pass + HITL gate + 3 runner dispatch trails
      new THREE.Vector3(6.8, 7.6, 9.6), // Ch6: Grand balanced isometric pull-back over the whole restaurant
    ]);

    const cameraTargetCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 1.85, 4.2), // Ch1a: Looking right at the GTU entrance & warm interior beyond
      new THREE.Vector3(-0.3, 1.15, 0.6), // Ch1b: Pulling into the dining room
      new THREE.Vector3(-0.6, 0.55, 0.1), // Ch2: Centering all 8 tables slightly right of top-left copy
      new THREE.Vector3(-1.35, 0.85, 1.55), // Ch3: Locking onto Meja 2's coffee cup & laptop cleanly right of copy
      new THREE.Vector3(-1.1, 0.9, 2.1), // Ch4: Balancing door queue + Meja 1/2 bottlenecks
      new THREE.Vector3(-1.6, 0.75, -1.1), // Ch5: Framing Kitchen Pass, HITL Gate & Meja 1/2/5 trails
      new THREE.Vector3(-0.5, 0.4, 0.2), // Ch6: Full 8-table architectural framing
    ]);

    const segCount = cameraPosCurve.points.length - 1;
    const posArcs = cameraPosCurve.getLengths(segCount);
    const posTotal = posArcs[posArcs.length - 1] || 1;
    const posWaypointU = posArcs.map((len) => len / posTotal);

    const tgtArcs = cameraTargetCurve.getLengths(segCount);
    const tgtTotal = tgtArcs[tgtArcs.length - 1] || 1;
    const tgtWaypointU = tgtArcs.map((len) => len / tgtTotal);

    const waypointProgress = [0.0, 0.13, 0.26, 0.41, 0.58, 0.76, 1.0];

    const mapProgressToU = (p: number, uTable: number[]): number => {
      const cp = clamp01(p);
      for (let i = 0; i < waypointProgress.length - 1; i++) {
        const p0 = waypointProgress[i];
        const p1 = waypointProgress[i + 1];
        if (cp <= p1) {
          const localT = (cp - p0) / Math.max(0.0001, p1 - p0);
          return THREE.MathUtils.lerp(uTable[i], uTable[i + 1], localT);
        }
      }
      return 1;
    };

    const tempVec = new THREE.Vector3();
    const tagAnchors = {
      entry: new THREE.Vector3(0, 3.3, 5.2),
      cv: new THREE.Vector3(0.4, 4.15, 0.1),
      zoom: new THREE.Vector3(-0.75, 1.55, 1.6),
      sla: new THREE.Vector3(-3.2, 1.55, 1.6),
      opp: new THREE.Vector3(-1.0, 2.9, 1.6),
      queue: new THREE.Vector3(1.25, 1.75, 4.3),
      hitl: new THREE.Vector3(0.0, 2.45, -3.25),
      runner: new THREE.Vector3(-2.6, 0.9, -0.4),
      balanced: new THREE.Vector3(0.2, 2.0, -0.2),
    };
    let targetProgress = 0;
    let currentProgress = 0;
    let lastChapterIdx = 0;
    let inView = false;
    let rafId: number | null = null;
    const clock = new THREE.Clock();

    // Cache track metrics on mount & resize (ZERO per-frame getBoundingClientRect reflows!)
    let cachedTrackTop = 0;
    let cachedScrollable = 1;
    let cachedVw = host.clientWidth || window.innerWidth;
    let cachedVh = host.clientHeight || window.innerHeight;

    const measureTrack = () => {
      const rect = track.getBoundingClientRect();
      cachedTrackTop = window.scrollY + rect.top;
      cachedScrollable = Math.max(1, rect.height - window.innerHeight);
      cachedVw = host.clientWidth || window.innerWidth;
      cachedVh = host.clientHeight || window.innerHeight;
      targetProgress = clamp01((window.scrollY - cachedTrackTop) / cachedScrollable);
    };
    measureTrack();

    const onScrollPassive = () => {
      targetProgress = clamp01((window.scrollY - cachedTrackTop) / cachedScrollable);
    };
    window.addEventListener("scroll", onScrollPassive, { passive: true });

    const projectOverlayTag = (
      key: string,
      worldPos: THREE.Vector3,
      opacity: number,
      w: number,
      h: number,
    ) => {
      const el = microTagRefs.current[key];
      if (!el) return;
      if (opacity <= 0.01) {
        el.style.opacity = "0";
        return;
      }
      tempVec.copy(worldPos).project(camera);
      if (tempVec.z < -1 || tempVec.z > 1) {
        el.style.opacity = "0";
        return;
      }
      const sx = (tempVec.x * 0.5 + 0.5) * w;
      const sy = (-tempVec.y * 0.5 + 0.5) * h;
      el.style.opacity = opacity.toFixed(3);
      el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    };

    const scratchCamPos = new THREE.Vector3();
    const scratchCamTgt = new THREE.Vector3();
    const scratchRunnerPt = new THREE.Vector3();

    const renderFrame = () => {
      if (!inView || document.hidden || getActiveWebglSlot() !== "guide") {
        rafId = null;
        return;
      }

      // Crisp exponential damping (lambda=14.5 settles 95% in ~205ms instead of sluggish 600ms)
      const dt = Math.min(clock.getDelta(), 0.05);
      const alpha = 1 - Math.exp(-14.5 * dt);
      currentProgress += (targetProgress - currentProgress) * alpha;
      if (Math.abs(targetProgress - currentProgress) < 0.00015) {
        currentProgress = targetProgress;
      }

      const p = currentProgress;
      const uPos = mapProgressToU(p, posWaypointU);
      const uTgt = mapProgressToU(p, tgtWaypointU);

      cameraPosCurve.getPointAt(uPos, scratchCamPos);
      cameraTargetCurve.getPointAt(uTgt, scratchCamTgt);
      camera.position.copy(scratchCamPos);
      camera.lookAt(scratchCamTgt);

      // --- Chapter 1: Storefront double doors swing open inward as we zoom inside ---
      const doorSwing = smoothstep(0.015, 0.11, p);
      leftDoorPivot.rotation.y = doorSwing * (Math.PI * 0.54);
      rightDoorPivot.rotation.y = -doorSwing * (Math.PI * 0.54);

      // Fade storefront cleanly after camera enters interior, bring back softly on Chapter 6 overview
      const facadeFadeOut = 1 - smoothstep(0.11, 0.175, p);
      const facadeReturn = smoothstep(0.86, 0.96, p) * 0.45;
      const facadeAlpha = Math.max(facadeFadeOut, facadeReturn);
      facadeLineMat.opacity = 0.92 * facadeAlpha;
      facadeAccentLineMat.opacity = 0.95 * facadeAlpha;
      facadeGlassMat.opacity = 0.22 * facadeAlpha;
      facadeWallMat.opacity = 0.08 * facadeAlpha;
      canopyTopMat.opacity = 0.2 * facadeAlpha;
      signMat.opacity = 0.96 * facadeAlpha;
      handleMat.opacity = 0.95 * facadeAlpha;
      foliageMat.opacity = 0.72 * facadeAlpha;
      facadeGroup.visible = facadeAlpha > 0.01;

      // --- Chapter 2: Overhead CCTV Frustum + 2x2 Laser Scan Sweep ---
      const cvAlpha = chapterOpacity(p, 0.14, 0.18, 0.28, 0.33);
      camMat.opacity = cvAlpha * 0.95;
      camMeshMat.opacity = cvAlpha * 0.85;
      frustumMat.opacity = cvAlpha * 0.45;
      scanBarMat.opacity = cvAlpha * 0.36;
      scanBar.position.z = THREE.MathUtils.lerp(3.5, -3.1, smoothstep(0.15, 0.31, p));
      cvRigGroup.visible = cvAlpha > 0.01;

      // --- Table Zone Color Choreography across Chapters 2 -> 6 ---
      const zoneAwake = smoothstep(0.13, 0.22, p);
      const rushHeat = smoothstep(0.46, 0.55, p) * (1 - smoothstep(0.82, 0.92, p));
      const floorHealed = smoothstep(0.83, 0.93, p);

      tableNodes.forEach(({ spec, zoneLineMat, zoneFillMat, dinerMat }) => {
        if (spec.role === "urgent") {
          scratchColor
            .copy(colCharcoal)
            .lerp(colCrimson, Math.max(zoneAwake * 0.5, rushHeat))
            .lerp(colTeal, floorHealed);
        } else if (spec.role === "low_yield") {
          scratchColor
            .copy(colCharcoal)
            .lerp(colOrange, Math.max(zoneAwake * 0.65, rushHeat))
            .lerp(colEmerald, floorHealed);
        } else if (spec.role === "dirty") {
          scratchColor
            .copy(colCharcoal)
            .lerp(colAmber, Math.max(zoneAwake * 0.6, rushHeat))
            .lerp(colEmerald, floorHealed);
        } else if (spec.role === "dining") {
          scratchColor.copy(colCharcoal).lerp(colTeal, zoneAwake * 0.85);
        } else {
          scratchColor.copy(colCharcoal).lerp(colEmerald, zoneAwake * 0.85);
        }

        zoneLineMat.color.copy(scratchColor);
        zoneFillMat.color.copy(scratchColor);
        zoneLineMat.opacity = 0.25 + zoneAwake * 0.7;
        zoneFillMat.opacity =
          zoneAwake * (spec.role === "urgent" || spec.role === "low_yield" ? 0.14 + rushHeat * 0.1 : 0.1);
        dinerMat.opacity = 0.14 + zoneAwake * 0.18;
      });

      // --- Chapter 3: 6x Optical ROI-Zoom Reticle on Meja 2 ---
      const roiAlpha = chapterOpacity(p, 0.31, 0.35, 0.45, 0.49);
      const roiScale = THREE.MathUtils.lerp(1.45, 1.0, smoothstep(0.31, 0.38, p));
      roiReticle.mesh.scale.set(roiScale, 1, roiScale);
      roiReticleMat.opacity = roiAlpha * 0.96;
      const cupPulse = 0.9 + Math.sin(p * 42) * 0.16;
      roiRing.scale.set(cupPulse, cupPulse, 1);
      roiRingMat.opacity = roiAlpha * 0.85;
      roiGroup.visible = roiAlpha > 0.01;

      if (zoomMetricsRef.current) {
        const zoomFactor = THREE.MathUtils.lerp(1.0, 6.4, smoothstep(0.31, 0.4, p)).toFixed(1);
        zoomMetricsRef.current.textContent = `MEJA 2  ROI-ZOOM ${zoomFactor}×  1 CUP  142m`;
      }

      // --- Chapter 4: Door Queue + Rising Rupiah Opportunity-Cost Pillar + SLA Shockwaves ---
      const queueVis = smoothstep(0.47, 0.54, p) * (1 - smoothstep(0.84, 0.93, p));
      queueMat.opacity = queueVis * 0.34;
      queueRingMat.opacity = queueVis * 0.85;
      queueGroup.visible = queueVis > 0.01;

      const oppHeight = THREE.MathUtils.lerp(0.05, 1.95, smoothstep(0.49, 0.6, p));
      const oppAlpha = chapterOpacity(p, 0.48, 0.53, 0.65, 0.72);
      oppPillarGroup.scale.set(1, oppHeight, 1);
      oppPillarFillMat.opacity = oppAlpha * 0.24;
      oppPillarWireMat.opacity = oppAlpha * 0.92;
      oppPillarGroup.visible = oppAlpha > 0.01;

      const slaWindow = chapterOpacity(p, 0.49, 0.53, 0.65, 0.71);
      const slaTravel = (p - 0.49) * 8.5;
      slaRings.forEach((ring) => {
        const wave = ((slaTravel + ring.phase) % 1 + 1) % 1;
        const sc = 0.8 + wave * 2.15;
        ring.mesh.scale.set(sc, sc, 1);
        ring.mat.opacity = slaWindow * (1 - wave) * 0.85;
        ring.mesh.visible = slaWindow > 0.01;
      });

      if (oppCostMetricsRef.current) {
        const rp = Math.round(THREE.MathUtils.lerp(35, 118, smoothstep(0.49, 0.6, p)));
        oppCostMetricsRef.current.textContent = `OPP. COST Rp${rp}.000`;
      }

      // --- Chapter 5: HITL Approval Gate & Live Runner Dispatch Trails ---
      const dispVis = smoothstep(0.64, 0.7, p) * (1 - smoothstep(0.92, 0.99, p) * 0.45);
      const hitlApproved = smoothstep(0.73, 0.76, p);
      pathAMat.opacity = dispVis * 0.85;
      pathBMat.opacity = dispVis * (0.4 + hitlApproved * 0.58);
      pathCMat.opacity = dispVis * (0.4 + hitlApproved * 0.55);
      hitlGateMat.opacity = dispVis * 0.95;
      hitlGateMat.color.copy(colOrange).lerp(colEmerald, hitlApproved);
      hitlGate.rotation.y = Math.sin(p * 8) * 0.08;

      runnerMat.opacity = dispVis * 0.96;
      runnerMat.color.copy(colOrange).lerp(colEmerald, hitlApproved * 0.55);

      if (dispVis > 0.01) {
        const flow = (p - 0.64) * 4.4;
        const perPath = Math.floor(RUNNER_PARTICLES / 3);
        for (let i = 0; i < RUNNER_PARTICLES; i++) {
          const curve =
            i < perPath ? pathACurve : i < perPath * 2 ? pathBCurve : pathCCurve;
          const localIdx = i % perPath;
          const tFlow = ((localIdx / perPath + flow) % 1 + 1) % 1;
          const pt = curve.getPointAt(tFlow, scratchRunnerPt);
          runnerPositions[i * 3] = pt.x;
          runnerPositions[i * 3 + 1] = pt.y + Math.sin(i * 1.3 + p * 18) * 0.03;
          runnerPositions[i * 3 + 2] = pt.z;
        }
        runnerAttr.needsUpdate = true;
      }
      dispatchGroup.visible = dispVis > 0.01;

      if (hitlStatusRef.current) {
        hitlStatusRef.current.textContent =
          hitlApproved > 0.5 ? "HITL APPROVED  UPSELL +Rp65 rb" : "HITL GATE  AWAITING TAP";
      }

      // --- Chapter 6: Balanced Floor Frame ---
      const pullFade = smoothstep(0.84, 0.93, p);
      pullFrameMat.opacity = pullFade * 0.72;
      pullFrame.visible = pullFade > 0.01;

      // Render 3D Frame
      renderer.render(scene, camera);

      // --- Direct DOM HUD Updates (zero React setState at 60 FPS) ---
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
      }
      if (scrollCueRef.current) {
        const cueOp = 1 - smoothstep(0.02, 0.06, p);
        scrollCueRef.current.style.opacity = cueOp.toFixed(3);
      }

      for (let i = 0; i < CHAPTERS.length; i++) {
        const el = chapterDomRefs.current[i];
        if (!el) continue;
        const [st, fi, fo, en] = CHAPTERS[i].window;
        const op = chapterOpacity(p, st, fi, fo, en);
        const ty = chapterTranslateY(p, st, fi, fo, en);
        el.style.opacity = op.toFixed(3);
        el.style.transform = `translate3d(0, ${ty.toFixed(1)}px, 0)`;
        el.style.pointerEvents = op > 0.5 && i === CHAPTERS.length - 1 ? "auto" : "none";
      }

      // Projected 3D Spatial Micro-Tags (pre-allocated anchor vectors, zero per-frame allocations)
      const vw = cachedVw;
      const vh = cachedVh;
      projectOverlayTag("tag-entry", tagAnchors.entry, chapterOpacity(p, 0.0, 0.02, 0.09, 0.12), vw, vh);
      projectOverlayTag("tag-cv", tagAnchors.cv, chapterOpacity(p, 0.16, 0.19, 0.27, 0.3), vw, vh);
      projectOverlayTag("tag-zoom", tagAnchors.zoom, chapterOpacity(p, 0.33, 0.36, 0.44, 0.47), vw, vh);
      projectOverlayTag("tag-sla", tagAnchors.sla, chapterOpacity(p, 0.5, 0.53, 0.62, 0.65), vw, vh);
      projectOverlayTag("tag-opp", tagAnchors.opp, chapterOpacity(p, 0.51, 0.54, 0.63, 0.66), vw, vh);
      projectOverlayTag("tag-queue", tagAnchors.queue, chapterOpacity(p, 0.5, 0.54, 0.62, 0.65), vw, vh);
      projectOverlayTag("tag-hitl", tagAnchors.hitl, chapterOpacity(p, 0.67, 0.7, 0.81, 0.84), vw, vh);
      projectOverlayTag("tag-runner", tagAnchors.runner, chapterOpacity(p, 0.7, 0.73, 0.81, 0.84), vw, vh);
      projectOverlayTag("tag-balanced", tagAnchors.balanced, smoothstep(0.88, 0.93, p), vw, vh);

      const nextIdx = activeChapterForProgress(p);
      if (nextIdx !== lastChapterIdx) {
        lastChapterIdx = nextIdx;
        setActiveChapter(nextIdx);
      }

      const settled = Math.abs(targetProgress - currentProgress) < 0.0001;
      const hasAmbientMotion = dispVis > 0.01 || slaWindow > 0.01 || roiAlpha > 0.01;
      if (!settled || hasAmbientMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || !inView || document.hidden || getActiveWebglSlot() !== "guide") return;
      clock.getDelta();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const measureVisibilityAndWake = (force = false) => {
      const rect = track.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const overlap = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      inView = overlap > 1;
      reportWebglVisibility("guide", overlap, force);
      if (inView && getActiveWebglSlot() === "guide" && !document.hidden) {
        startLoop();
      } else if (!inView) {
        stopLoop();
      }
    };

    const onScrollGuideWake = () => {
      measureVisibilityAndWake(false);
    };

    const unsubWebgl = subscribeWebglActive((slot) => {
      const shouldRun = slot === "guide" && inView && !document.hidden;
      if (shouldRun) {
        measureTrack();
        currentProgress = targetProgress;
        startLoop();
      } else {
        stopLoop();
      }
    });

    measureVisibilityAndWake(true);
    window.addEventListener("scroll", onScrollGuideWake, { passive: true });

    const onResize = () => {
      measureTrack();
      camera.aspect = cachedVw / Math.max(1, cachedVh);
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      renderer.setSize(cachedVw, cachedVh);
      measureVisibilityAndWake(true);
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        measureVisibilityAndWake(true);
        notifyWebglResume();
        if (inView && getActiveWebglSlot() === "guide") {
          startLoop();
        }
      }
    };

    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopLoop();
      unsubWebgl();
      reportWebglVisibility("guide", 0);
      window.removeEventListener("scroll", onScrollPassive);
      window.removeEventListener("scroll", onScrollGuideWake);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      disposablesGeo.forEach((g) => g.dispose());
      disposablesMat.forEach((m) => m.dispose());
      disposablesTex.forEach((t) => t.dispose());
      gridHelper.geometry.dispose();
      (gridHelper.material as THREE.Material).dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [reducedMotion, nearViewport]);

  if (reducedMotion) {
    return <ReducedMotionScrollGuide onSkip={skipGuide} dashboardHref={dashboardHref} />;
  }

  const currentMeta = CHAPTERS[activeChapter] ?? CHAPTERS[0];

  return (
    <section
      id="scroll-guide"
      ref={trackRef}
      aria-label="Inside MejaVision AI Guided Restaurant Scroll"
      className="relative h-[360vh] w-full border-b border-[#DFDAD2] bg-[#F6F6F4] text-[#18181B]"
    >
      {/* Sticky 100vh Architectural Restaurant Stage (solid background, zero radial glow blobs) */}
      <div className="sticky top-0 h-screen w-full overflow-hidden bg-[#F6F6F4]">
        {/* Crisp Architectural Blueprint Grid Overlay */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(24,23,22,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,23,22,0.045) 1px, transparent 1px)",
            backgroundSize: "56px 56px",
          }}
        />

        {/* Three.js Canvas Host */}
        <div ref={canvasHostRef} className="absolute inset-0 h-full w-full" />

        {/* Projected 3D Spatial Micro-Tags (solid white surfaces + 1px borders, zero backdrop-blur) */}
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          <div
            ref={(el) => {
              microTagRefs.current["tag-entry"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#DFDAD2] bg-white px-3 py-1 font-mono text-[10px] font-semibold tracking-[0.08em] text-[#18181B] will-change-transform"
          >
            ENTRANCE  8 TABLES ACTIVE
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-cv"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#EA580C]/40 bg-white px-3 py-1 font-mono text-[10px] font-semibold tracking-[0.08em] text-[#C2410C] will-change-transform"
          >
            2×2 TILE SCAN  0 FRAMES UPLOADED
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-zoom"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#EA580C] bg-[#FFF4EC] px-3 py-1 font-mono text-[10px] font-semibold tabular-nums tracking-[0.06em] text-[#C2410C] will-change-transform"
          >
            <span ref={zoomMetricsRef}>MEJA 2  ROI-ZOOM 6.4×  1 CUP  142m</span>
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-sla"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 flex items-center gap-1.5 whitespace-nowrap rounded-full border border-red-600/40 bg-red-50 px-3 py-1 font-mono text-[10px] font-semibold tabular-nums text-red-700 will-change-transform"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
            <span>MEJA 1  SLA 14:00 BREACH</span>
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-opp"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#EA580C] bg-[#181716] px-3 py-1 font-mono text-[10px] font-semibold tabular-nums text-white will-change-transform"
          >
            <span ref={oppCostMetricsRef}>OPP. COST Rp118.000</span>
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-queue"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#DFDAD2] bg-white px-3 py-1 font-mono text-[10px] font-semibold text-[#262321] will-change-transform"
          >
            DOOR QUEUE  4 PARTIES WAITING
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-hitl"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#18181B] bg-[#181716] px-3 py-1 font-mono text-[10px] font-semibold tabular-nums text-white will-change-transform"
          >
            <span ref={hitlStatusRef}>HITL APPROVED  UPSELL +Rp65 rb</span>
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-runner"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-[#DFDAD2] bg-white px-3 py-1 font-mono text-[10px] font-semibold text-[#18181B] will-change-transform"
          >
            AUTO BUMP + RUNNER DISPATCHED
          </div>

          <div
            ref={(el) => {
              microTagRefs.current["tag-balanced"] = el;
            }}
            style={{ opacity: 0 }}
            className="absolute left-0 top-0 whitespace-nowrap rounded-full border border-emerald-600/40 bg-emerald-50 px-3.5 py-1 font-mono text-[10px] font-semibold text-emerald-800 will-change-transform"
          >
            FLOOR BALANCED  100% LOCAL EDGE CV
          </div>
        </div>

        {/* 1. Top Architectural Progress Rail + 6 Clickable Step Dots */}
        <div className="absolute left-0 right-0 top-14 z-30 px-4 pt-4 sm:px-8">
          <div className="mx-auto max-w-[1280px]">
            <div className="relative h-[2px] w-full bg-[#DFDAD2]">
              <div
                ref={progressBarRef}
                style={{ transform: "scaleX(0)" }}
                className="h-full w-full origin-left bg-[#EA580C] will-change-transform"
              />
              <div className="absolute inset-0 flex items-center justify-between">
                {CHAPTERS.map((ch) => {
                  const isCurrent = activeChapter === ch.id;
                  const isPassed = activeChapter > ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => scrollToChapter(ch.midpoint)}
                      title={`Jump to step ${ch.step}: ${ch.shortName}`}
                      aria-label={`Jump to step ${ch.step}: ${ch.shortName}`}
                      className="group relative -my-2 flex items-center justify-center p-2"
                    >
                      <span
                        className={`block rounded-full transition-all duration-200 ${
                          isCurrent
                            ? "h-2.5 w-2.5 bg-[#EA580C] ring-4 ring-[#EA580C]/20"
                            : isPassed
                              ? "h-2 w-2 bg-[#18181B] group-hover:scale-125"
                              : "h-1.5 w-1.5 bg-[#8C847D] group-hover:scale-125 group-hover:bg-[#18181B]"
                        }`}
                      />
                      <span
                        className={`pointer-events-none absolute -top-6 hidden whitespace-nowrap rounded-md border border-[#DFDAD2] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#18181B] opacity-0 transition-opacity group-hover:opacity-100 sm:block ${
                          ch.id === 0
                            ? "left-0"
                            : ch.id === CHAPTERS.length - 1
                              ? "right-0"
                              : "left-1/2 -translate-x-1/2"
                        }`}
                      >
                        {ch.step}. {ch.shortName}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Top-Right Compact Step Counter */}
            <div className="mt-3 flex items-center justify-end">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#DFDAD2] bg-white px-3 py-1 text-xs font-semibold text-[#4E4844]">
                <span className="font-mono font-bold tabular-nums text-[#EA580C]">
                  {currentMeta.step}/{CHAPTERS.length}
                </span>
                <span className="h-3 w-px bg-[#DFDAD2]" aria-hidden />
                <span className="text-[#18181B]">{currentMeta.shortName}</span>
              </div>
            </div>
          </div>
        </div>

        {/* 2. Top-Left Chapter Copy Container (solid high-contrast card so wireframe & tags never bleed behind text) */}
        <div className="pointer-events-none absolute inset-x-0 top-24 z-30 px-4 sm:top-28 sm:px-8">
          <div className="relative mx-auto max-w-[1280px]">
            {CHAPTERS.map((ch, idx) => (
              <div
                key={ch.id}
                ref={(el) => {
                  chapterDomRefs.current[idx] = el;
                }}
                style={{ opacity: idx === 0 ? 1 : 0 }}
                className="absolute left-0 top-0 max-w-md rounded-2xl border border-[#DFDAD2] bg-[#F6F6F4]/95 p-4 shadow-xs will-change-transform sm:max-w-lg sm:p-5"
              >
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#EA580C]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#EA580C]" />
                  <span>{ch.shortName}</span>
                </div>
                <h2 className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight text-[#18181B] sm:text-4xl">
                  {ch.headline}
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[#4E4844] sm:text-sm">
                  {ch.subtitle}
                </p>

                {ch.id === CHAPTERS.length - 1 && (
                  <div className="mt-5">
                    <Link
                      href={dashboardHref}
                      className="inline-flex items-center gap-2 rounded-full bg-[#18181B] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#EA580C]"
                    >
                      <span>{authenticated ? "Open Command Center" : "Sign In for Command Center"}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 3. Subtle Bottom Scroll Cue (fades out once scrolling starts) */}
        <div
          ref={scrollCueRef}
          style={{ opacity: 1 }}
          className="pointer-events-none absolute bottom-7 left-1/2 z-20 -translate-x-1/2"
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#262321]">
            <span>Scroll to zoom inside</span>
            <ArrowDown className="h-3.5 w-3.5 text-[#EA580C]" />
          </div>
        </div>

        {/* 4. Bottom-Right Quiet Escape Hatch */}
        <button
          type="button"
          onClick={skipGuide}
          className="absolute bottom-6 right-5 z-30 inline-flex items-center gap-1.5 rounded-full border border-[#DFDAD2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#4E4844] transition-colors hover:border-[#EA580C] hover:text-[#EA580C] sm:right-8"
        >
          <span>Skip Guide</span>
          <ArrowDown className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}
