"use client";

import { type ComponentRef, type MutableRefObject, memo, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus } from "@/lib/status";
import LightingRig from "./LightingRig";
import RestaurantInterior, { CASHIER_STATION, TABLE_COORDS } from "./RestaurantInterior";
import ArticulatedCharacters from "./ArticulatedCharacters";
import TelemetryOverlays from "./TelemetryOverlays";
import {
  ZOOM_SPLINE_WAYPOINTS,
  activeScrollChapter,
  clamp01,
  smoothstep,
} from "./TourZoomChoreography";

// ---------------------------------------------------------------------------
// Pre-allocated Centripetal CatmullRomCurve3 Splines (Zero per-frame allocations)
// ---------------------------------------------------------------------------
const _cameraPosCurve = new THREE.CatmullRomCurve3(
  ZOOM_SPLINE_WAYPOINTS.map((w) => new THREE.Vector3(...w.position)),
  false,
  "centripetal",
  0.5,
);

const _cameraTargetCurve = new THREE.CatmullRomCurve3(
  ZOOM_SPLINE_WAYPOINTS.map((w) => new THREE.Vector3(...w.target)),
  false,
  "centripetal",
  0.5,
);

const _segCount = ZOOM_SPLINE_WAYPOINTS.length - 1;
const _posArcs = _cameraPosCurve.getLengths(_segCount);
const _posTotal = _posArcs[_posArcs.length - 1] || 1;
const _posWaypointU = _posArcs.map((len) => len / _posTotal);

const _tgtArcs = _cameraTargetCurve.getLengths(_segCount);
const _tgtTotal = _tgtArcs[_tgtArcs.length - 1] || 1;
const _tgtWaypointU = _tgtArcs.map((len) => len / _tgtTotal);

const _waypointProgress = ZOOM_SPLINE_WAYPOINTS.map((w) => w.progress);
const _waypointFovs = ZOOM_SPLINE_WAYPOINTS.map((w) => w.fov);

function mapProgressToTable(p: number, table: number[]): number {
  const cp = clamp01(p);
  for (let i = 0; i < _waypointProgress.length - 1; i++) {
    const p0 = _waypointProgress[i];
    const p1 = _waypointProgress[i + 1];
    if (cp <= p1) {
      const localT = (cp - p0) / Math.max(0.0001, p1 - p0);
      return THREE.MathUtils.lerp(table[i], table[i + 1], localT);
    }
  }
  return table[table.length - 1];
}

function sampleScrollCamera(
  p: number,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3,
  reducedMotion: boolean,
): number {
  const cp = clamp01(p);
  if (reducedMotion) {
    const idx = activeScrollChapter(cp);
    const wpIndex = cp < 0.25 ? 0 : Math.min(ZOOM_SPLINE_WAYPOINTS.length - 1, idx + 5);
    const wp = ZOOM_SPLINE_WAYPOINTS[wpIndex];
    outPos.set(...wp.position);
    outTarget.set(...wp.target);
    return 32;
  }

  const uPos = mapProgressToTable(cp, _posWaypointU);
  const uTgt = mapProgressToTable(cp, _tgtWaypointU);
  _cameraPosCurve.getPointAt(uPos, outPos);
  _cameraTargetCurve.getPointAt(uTgt, outTarget);
  return mapProgressToTable(cp, _waypointFovs);
}

export interface StationCamera {
  position: [number, number, number];
  target: [number, number, number];
}

// 6 storytelling stations tuned for Low-FOV Perspective Camera (fov = 28)
export const STATION_CAMERAS: StationCamera[] = [
  // 0: Station 1 — Exterior & Mission (full facade + outdoor waiting queue)
  { position: [20.5, 13.8, 21.5], target: [0.3, 1.35, 1.8] },
  // 1: Station 2 — Cutaway Roof -> Live Dining Floor (Meja 1-8 overview)
  { position: [13.2, 14.8, 14.8], target: [-0.2, 0.75, 0.1] },
  // 2: Station 3 — Low-Yield / Overtime Spotlight (dynamically focuses flagged table)
  { position: [-7.2, 6.2, 6.4], target: [-1.55, 0.85, -1.75] },
  // 3: Station 4 — Kitchen Pass & Waiter Aisle Dispatch
  { position: [11.6, 8.6, 9.2], target: [2.2, 0.95, -2.5] },
  // 4: Station 5 — Grounded Cashier POS Counter & HITL Approval Gate (frames desk, POS, cashier & Meja 2)
  {
    position: [CASHIER_STATION.x - 5.9, 6.2, CASHIER_STATION.z + 8.1],
    target: [CASHIER_STATION.x + 0.35, 1.05, CASHIER_STATION.z + 0.2],
  },
  // 5: Station 6 — Full Ecosystem Aerial View
  { position: [22.2, 19.8, 22.2], target: [0, 0.6, 0.5] },
];

export interface PerfMetrics {
  calls: number;
  triangles: number;
  fps: number;
}

declare global {
  interface Window {
    __MEJAVISION_3D_METRICS__?: PerfMetrics;
  }
}

// ---------------------------------------------------------------------------
// Module-scoped scratch vectors — ZERO per-frame heap allocations in useFrame
// ---------------------------------------------------------------------------
const _targetPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();
const _currentLookAt = new THREE.Vector3(...STATION_CAMERAS[0].target);
const _handoffPos = new THREE.Vector3(...STATION_CAMERAS[0].position);
const _handoffTarget = new THREE.Vector3(...STATION_CAMERAS[0].target);
const _splinePos = new THREE.Vector3();
const _splineLookAt = new THREE.Vector3();

/**
 * Bakes static shadows once on initial render and re-bakes ONLY when the cutaway
 * roof transitions open/closed — eliminates 59 out of 60 shadow-pass renders/sec.
 */
function ShadowBaker({
  roofOpen,
  dampedProgressRef,
}: {
  roofOpen: boolean;
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const gl = useThree((st) => st.gl);
  const lastScrollRoofRef = useRef<boolean>(false);

  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    // Re-bake once after dynamic textures/instanced matrices upload on the next frame
    const id = requestAnimationFrame(() => {
      gl.shadowMap.needsUpdate = true;
    });
    return () => cancelAnimationFrame(id);
  }, [gl]);

  useEffect(() => {
    // Re-bake after roof open/close settles
    gl.shadowMap.needsUpdate = true;
    const t = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 550);
    return () => window.clearTimeout(t);
  }, [gl, roofOpen]);

  useFrame(() => {
    const p = dampedProgressRef?.current ?? 0;
    const lifted = p > 0.37;
    if (lifted !== lastScrollRoofRef.current) {
      lastScrollRoofRef.current = lifted;
      gl.shadowMap.needsUpdate = true;
    }
  });

  return null;
}

/**
 * Smooth adaptive DPR controller: keeps DPR capped at <= 1.25 and steps down
 * smoothly (1.25 -> 1.0 -> 0.85) only on sustained slow frames (> 24ms),
 * and recovers cleanly on standard 60Hz displays (delta <= 17.5ms).
 */
function AdaptiveDpr() {
  const setDpr = useThree((st) => st.setDpr);
  const highFramesRef = useRef(0);
  const lowFramesRef = useRef(0);
  const tierRef = useRef<0 | 1 | 2>(2); // 2 = 1.25, 1 = 1.0, 0 = 0.85

  useFrame((_, delta) => {
    const ms = Math.min(delta, 0.1) * 1000;
    if (ms > 24.0) {
      highFramesRef.current++;
      lowFramesRef.current = 0;
      if (highFramesRef.current > 15 && tierRef.current > 0) {
        highFramesRef.current = 0;
        tierRef.current = (tierRef.current - 1) as 0 | 1;
        setDpr(tierRef.current === 1 ? 1 : 0.85);
      }
    } else if (ms <= 17.5) {
      lowFramesRef.current++;
      highFramesRef.current = 0;
      if (lowFramesRef.current > 75 && tierRef.current < 2) {
        lowFramesRef.current = 0;
        tierRef.current = (tierRef.current + 1) as 1 | 2;
        setDpr(tierRef.current === 2 ? Math.min(window.devicePixelRatio || 1, 1.25) : 1);
      }
    }
  });

  return null;
}

function PerfReporter({ onMetrics }: { onMetrics?: (m: PerfMetrics) => void }) {
  const { gl } = useThree();
  const frames = useRef(0);
  const lastSample = useRef(0);

  useFrame(() => {
    if (!onMetrics) return;
    const now = performance.now();
    if (lastSample.current === 0) lastSample.current = now;
    frames.current++;
    const elapsed = now - lastSample.current;
    if (elapsed >= 500) {
      onMetrics({
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        fps: Math.round((frames.current * 1000) / elapsed),
      });
      frames.current = 0;
      lastSample.current = now;
    }
  });

  return null;
}

/** Width/height the station shots were framed for. */
const DESIGN_ASPECT = 1.35;

/** How far the camera pulls back so a wide-framed shot fits this canvas (1 = as framed). */
function framePull(size: { width: number; height: number }) {
  return Math.min(2.4, Math.max(1, DESIGN_ASPECT / (size.width / Math.max(1, size.height))));
}

/** Haze for depth; it moves back with the camera so a phone's wider shot is not washed out. */
function SceneFog() {
  const size = useThree((st) => st.size);
  const pull = framePull(size);
  return <fog attach="fog" args={["#F5F3EE", 42 * pull, 84 * pull]} />;
}

/**
 * Unified CameraRig supporting:
 * 1. Interactive 3D Tour mode (p <= 0.001) with smooth OrbitControls + station/table focus
 * 2. Seamless dynamic handoff into the 4-beat Exterior-to-Interior Zoom-In spline (p > 0.001)
 * 3. Frame-rate-independent exponential damping & subtle FOV breathing
 */
function CameraRig({
  station,
  resetTick,
  focusTableId,
  scrollActive,
  scrollProgressRef,
  dampedProgressRef,
  reducedMotionRef,
  onScrollModeChange,
  onDampedFrame,
}: {
  station: number;
  resetTick: number;
  focusTableId: string | null;
  scrollActive: boolean;
  scrollProgressRef?: MutableRefObject<number>;
  dampedProgressRef?: MutableRefObject<number>;
  reducedMotionRef?: MutableRefObject<boolean>;
  onScrollModeChange?: (inScroll: boolean) => void;
  onDampedFrame?: (p: number) => void;
}) {
  const { camera, size } = useThree();

  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const initRef = useRef(false);
  const userOrbitedRef = useRef(false);
  const wasInScrollRef = useRef(false);
  const handoffFovRef = useRef(28);
  const lastViewOffsetActiveRef = useRef(false);

  const pull = framePull(size);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.current.x = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.current.y = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  // Clicking a station, selecting a table, or resetting re-engages guided framing in tour mode
  useEffect(() => {
    userOrbitedRef.current = false;
    pointer.current.x = 0;
    pointer.current.y = 0;
  }, [station, focusTableId, resetTick]);

  // Read low-yield focus imperatively (avoids re-rendering CameraRig on 1 Hz simulation ticks during scroll!)
  const focusCoords = (() => {
    if (station !== 2) return TABLE_COORDS.T2;
    const st = useFloorStore.getState();
    const lowYieldTable = st.tables.find(
      (t) => getDisplayStatus(t, st.clock, st.settings, st.sim.queueDepth) === "LOW_YIELD",
    );
    return TABLE_COORDS[lowYieldTable?.id ?? "T2"] ?? TABLE_COORDS.T2;
  })();

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const cam = camera as THREE.PerspectiveCamera;
    const controls = controlsRef.current;

    // 1. Crisp frame-rate-independent exponential damping (lambda=16 settles 95% in ~185ms)
    const rawP = scrollProgressRef?.current ?? 0;
    let p = dampedProgressRef?.current ?? 0;
    const dampAlpha = 1 - Math.exp(-16.0 * dt);
    p += (rawP - p) * dampAlpha;
    if (Math.abs(rawP - p) < 0.00015) p = rawP;
    if (rawP <= 0.0005 && p < 0.001) p = 0;
    if (dampedProgressRef) dampedProgressRef.current = p;

    const inScroll = rawP > 0.001 || p > 0.001;

    // Update mobile vertical view offset (clear during interior zoom-in so doorway stays dead-center)
    if (cam.isPerspectiveCamera) {
      const wantOffset = pull > 1.05 && !inScroll;
      if (wantOffset !== lastViewOffsetActiveRef.current) {
        if (wantOffset) {
          cam.setViewOffset(size.width, size.height, 0, size.height * 0.18, size.width, size.height);
        } else {
          cam.clearViewOffset();
        }
        cam.updateProjectionMatrix();
        lastViewOffsetActiveRef.current = wantOffset;
      }
    }

    // 2. Dynamic Entry Capture & Clean OrbitControls Yield / Restore (disable damping too so OrbitControls NEVER fights scroll!)
    if (inScroll && !wasInScrollRef.current) {
      wasInScrollRef.current = true;
      _handoffPos.copy(camera.position);
      if (controls) {
        _handoffTarget.copy(controls.target);
        controls.enabled = false;
        controls.enableDamping = false;
      } else {
        _handoffTarget.copy(_currentLookAt);
      }
      handoffFovRef.current = cam.isPerspectiveCamera ? cam.fov : 28;
      onScrollModeChange?.(true);
    } else if (!inScroll && wasInScrollRef.current) {
      wasInScrollRef.current = false;
      userOrbitedRef.current = false;
      if (controls) {
        controls.target.copy(_currentLookAt);
        controls.enableDamping = true;
        controls.enabled = true;
        controls.update();
      }
      onScrollModeChange?.(false);
    }

    // 3. Guided Scroll Exterior-to-Interior Zoom-In Mode (p > 0.001)
    if (inScroll) {
      const reduced = reducedMotionRef?.current ?? false;
      const splineFov = sampleScrollCamera(p, _splinePos, _splineLookAt, reduced);

      // Blend smoothly from captured handoff pose (wherever user orbited) into Beat 1 establishing hero
      const entryBlend = smoothstep(0.0, 0.08, p);
      _targetPos.lerpVectors(_handoffPos, _splinePos, entryBlend);
      _targetLookAt.lerpVectors(_handoffTarget, _splineLookAt, entryBlend);

      // On narrow mobile screens, pull back slightly on wide exterior shots ONLY — never inside the doorway!
      if (pull > 1.02) {
        const interiorMask = smoothstep(0.08, 0.16, p) * (1 - smoothstep(0.45, 0.56, p));
        const effPull = THREE.MathUtils.lerp(pull, 1, interiorMask);
        if (effPull > 1.005) {
          _targetPos.sub(_targetLookAt).multiplyScalar(effPull).add(_targetLookAt);
        }
      }

      // Direct placement onto damped spline (eliminates rubbery double exponential lag)
      if (reduced) {
        const redAlpha = 1 - Math.exp(-7.0 * dt);
        camera.position.lerp(_targetPos, redAlpha);
        _currentLookAt.lerp(_targetLookAt, redAlpha);
      } else {
        camera.position.copy(_targetPos);
        _currentLookAt.copy(_targetLookAt);
      }
      camera.lookAt(_currentLookAt);

      // Subtle dynamic FOV breathing (only rebuild projection matrix when delta > 0.04 deg)
      if (cam.isPerspectiveCamera) {
        const targetFov = THREE.MathUtils.lerp(handoffFovRef.current, splineFov, entryBlend);
        if (Math.abs(cam.fov - targetFov) > 0.04) {
          cam.fov = targetFov;
          cam.updateProjectionMatrix();
        }
      }

      onDampedFrame?.(p);
      return;
    }

    // 4. Interactive 3D Tour Mode (p === 0)
    const base = STATION_CAMERAS[station] ?? STATION_CAMERAS[0];
    const picked = focusTableId ? TABLE_COORDS[focusTableId] : undefined;
    const focus = picked ?? focusCoords;
    const closeUp = !!picked || station === 2;

    const sx = closeUp ? focus[0] - 5.4 : base.position[0];
    const sy = closeUp ? 6.0 : base.position[1];
    const sz = closeUp ? focus[1] + 7.6 : base.position[2];
    const lx = closeUp ? focus[0] : base.target[0];
    const ly = closeUp ? 0.85 : base.target[1];
    const lz = closeUp ? focus[1] : base.target[2];

    _targetLookAt.set(lx, ly, lz);
    _targetPos.set(lx + (sx - lx) * pull, ly + (sy - ly) * pull, lz + (sz - lz) * pull);

    if (!initRef.current) {
      camera.position.copy(_targetPos);
      _currentLookAt.copy(_targetLookAt);
      if (controls) {
        controls.target.copy(_currentLookAt);
        controls.update();
      } else {
        camera.lookAt(_currentLookAt);
      }
      initRef.current = true;
      onDampedFrame?.(0);
      return;
    }

    // Restore crisp architectural hero FOV (28 deg) smoothly when back at tour
    if (cam.isPerspectiveCamera && Math.abs(cam.fov - 28) > 0.01) {
      cam.fov = THREE.MathUtils.damp(cam.fov, 28, 6, dt);
      cam.updateProjectionMatrix();
    }

    if (userOrbitedRef.current && controls) {
      // User is freely orbiting the 3D cafe: track their live target cleanly for seamless scroll handoff
      _currentLookAt.copy(controls.target);
    } else {
      const px = pointer.current.x * 0.42;
      const py = pointer.current.y * 0.24;
      const tourAlpha = 1 - Math.exp(-4.5 * dt);

      camera.position.x = THREE.MathUtils.lerp(camera.position.x, _targetPos.x + px, tourAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, _targetPos.y - py, tourAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, _targetPos.z + px * 0.3, tourAlpha);

      _currentLookAt.lerp(_targetLookAt, tourAlpha);
      if (controls) {
        controls.target.copy(_currentLookAt);
        controls.update();
      } else {
        camera.lookAt(_currentLookAt);
      }
    }

    onDampedFrame?.(0);
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!scrollActive}
      enableZoom={false}
      enablePan={false}
      enableDamping={!scrollActive}
      dampingFactor={0.07}
      rotateSpeed={0.62}
      minPolarAngle={0.28}
      maxPolarAngle={Math.PI / 2 - 0.08}
      minDistance={6}
      maxDistance={42}
      onStart={() => {
        if (!wasInScrollRef.current) {
          userOrbitedRef.current = true;
        }
      }}
    />
  );
}

/**
 * Single instanced invisible hit-target mesh for all 8 dining tables (1 draw call instead of 8!)
 * plus a crisp selection/hover floor ring.
 */
function TableHitTargets({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const tables = useFloorStore((s) => s.tables);
  const [hover, setHover] = useState<string | null>(null);
  const gl = useThree((st) => st.gl);
  const hitRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useRef(new THREE.Object3D());
  const idsRef = useRef<string[]>([]);

  useEffect(() => {
    gl.domElement.style.cursor = hover ? "pointer" : "";
    return () => {
      gl.domElement.style.cursor = "";
    };
  }, [hover, gl]);

  useEffect(() => {
    if (!hitRef.current) return;
    const ids: string[] = [];
    const active = tables.slice(0, 8);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    active.forEach((t, i) => {
      const c = TABLE_COORDS[t.id];
      if (!c) {
        hitRef.current!.setMatrixAt(i, zero);
        return;
      }
      ids[i] = t.id;
      dummy.current.position.set(c[0], 0.6, c[1]);
      dummy.current.rotation.set(0, 0, 0);
      dummy.current.scale.set(1, 1, 1);
      dummy.current.updateMatrix();
      hitRef.current!.setMatrixAt(i, dummy.current.matrix);
    });
    for (let i = active.length; i < 8; i++) hitRef.current.setMatrixAt(i, zero);
    hitRef.current.instanceMatrix.needsUpdate = true;
    idsRef.current = ids;
  }, [tables]);

  const activeId = selected ?? hover;
  const activeCoord = activeId ? TABLE_COORDS[activeId] : undefined;

  return (
    <group>
      <instancedMesh
        ref={hitRef}
        args={[undefined, undefined, 8]}
        frustumCulled={false}
        onPointerMove={(e) => {
          e.stopPropagation();
          const id = e.instanceId !== undefined ? idsRef.current[e.instanceId] : undefined;
          if (id) setHover(id);
        }}
        onPointerOut={() => setHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          const id = e.instanceId !== undefined ? idsRef.current[e.instanceId] : undefined;
          if (id) onSelect(id);
        }}
      >
        <boxGeometry args={[1.5, 1.3, 1.4]} />
        <meshBasicMaterial visible={false} />
      </instancedMesh>
      {activeCoord && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[activeCoord[0], 0.012, activeCoord[1]]}>
          <ringGeometry args={[0.92, 1.0, 36]} />
          <meshBasicMaterial
            color={selected === activeId ? "#EA580C" : "#18181B"}
            transparent
            opacity={selected === activeId ? 0.9 : 0.35}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

function RestaurantDiorama({
  station,
  roofOpen,
  resetTick,
  showLabels = true,
  onMetrics,
  focusTableId = null,
  onSelectTable,
  active = true,
  scrollProgressRef,
  dampedProgressRef,
  reducedMotionRef,
  scrollActive = false,
  scrollOverlaysVisible = false,
  onScrollModeChange,
  onDampedFrame,
}: {
  station: number;
  roofOpen: boolean;
  resetTick: number;
  showLabels?: boolean;
  onMetrics?: (m: PerfMetrics) => void;
  focusTableId?: string | null;
  onSelectTable?: (id: string) => void;
  /** Off screen (or the tab is hidden): stop rendering frames. */
  active?: boolean;
  scrollProgressRef?: MutableRefObject<number>;
  dampedProgressRef?: MutableRefObject<number>;
  reducedMotionRef?: MutableRefObject<boolean>;
  scrollActive?: boolean;
  scrollOverlaysVisible?: boolean;
  onScrollModeChange?: (inScroll: boolean) => void;
  onDampedFrame?: (p: number) => void;
}) {
  // Local 3D-layer visual override set preventing duplicate dirty plates during waiter pickup
  const hiddenDirtyTableIdsRef = useRef<Set<string>>(new Set());

  return (
    <Canvas
      shadows="percentage"
      dpr={[0.85, 1.25]}
      camera={{ fov: 28, near: 0.1, far: 220, position: STATION_CAMERAS[0].position }}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.02,
      }}
      frameloop={active ? "always" : "never"}
      className="h-full w-full"
    >
      <color attach="background" args={["#F5F3EE"]} />
      <SceneFog />

      <LightingRig dampedProgressRef={dampedProgressRef} />
      <ShadowBaker roofOpen={roofOpen} dampedProgressRef={dampedProgressRef} />
      <AdaptiveDpr />
      <CameraRig
        station={station}
        resetTick={resetTick}
        focusTableId={focusTableId}
        scrollActive={scrollActive}
        scrollProgressRef={scrollProgressRef}
        dampedProgressRef={dampedProgressRef}
        reducedMotionRef={reducedMotionRef}
        onScrollModeChange={onScrollModeChange}
        onDampedFrame={onDampedFrame}
      />
      <PerfReporter onMetrics={onMetrics} />

      <RestaurantInterior
        station={station}
        roofOpen={roofOpen}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
        dampedProgressRef={dampedProgressRef}
      />
      <ArticulatedCharacters
        station={station}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
      />
      <TelemetryOverlays
        station={station}
        roofOpen={roofOpen}
        showLabels={showLabels}
        dampedProgressRef={dampedProgressRef}
        scrollActive={scrollActive}
        scrollOverlaysVisible={scrollOverlaysVisible}
      />
      {onSelectTable && !scrollActive && (
        <TableHitTargets selected={focusTableId} onSelect={onSelectTable} />
      )}
    </Canvas>
  );
}

export default memo(RestaurantDiorama);
