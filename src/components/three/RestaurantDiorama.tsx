"use client";

import { memo, useEffect, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus } from "@/lib/status";
import LightingRig from "./LightingRig";
import RestaurantInterior, { CASHIER_STATION, TABLE_COORDS } from "./RestaurantInterior";
import ArticulatedCharacters from "./ArticulatedCharacters";
import TelemetryOverlays from "./TelemetryOverlays";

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

/** Smooth damped Low-FOV Perspective camera rig + subtle pointer parallax. */
function CameraRig({
  station,
  resetTick,
}: {
  station: number;
  resetTick: number;
}) {
  const { camera } = useThree();
  const tables = useFloorStore((s) => s.tables);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  const lookAtCurrent = useRef(new THREE.Vector3(...STATION_CAMERAS[0].target));
  const pointer = useRef({ x: 0, y: 0 });
  const initRef = useRef(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.current.x = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.current.y = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useEffect(() => {
    pointer.current.x = 0;
    pointer.current.y = 0;
  }, [resetTick]);

  const clockNow = useFloorStore.getState().clock;
  const lowYieldTable = tables.find(
    (t) => getDisplayStatus(t, clockNow, settings, queueDepth) === "LOW_YIELD",
  );
  const focusCoords = TABLE_COORDS[lowYieldTable?.id ?? "T2"] ?? TABLE_COORDS.T2;

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const base = STATION_CAMERAS[station] ?? STATION_CAMERAS[0];
    const targetPos: [number, number, number] =
      station === 2
        ? [focusCoords[0] - 5.4, 6.0, focusCoords[1] + 7.6]
        : base.position;
    const targetLook: [number, number, number] =
      station === 2 ? [focusCoords[0], 0.85, focusCoords[1]] : base.target;

    if (!initRef.current) {
      camera.position.set(...targetPos);
      lookAtCurrent.current.set(...targetLook);
      camera.lookAt(lookAtCurrent.current);
      initRef.current = true;
      return;
    }

    const px = pointer.current.x * 0.48;
    const py = pointer.current.y * 0.28;

    camera.position.x = THREE.MathUtils.damp(camera.position.x, targetPos[0] + px, 4, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, targetPos[1] - py, 4, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, targetPos[2] + px * 0.32, 4, dt);

    lookAtCurrent.current.x = THREE.MathUtils.damp(lookAtCurrent.current.x, targetLook[0], 4, dt);
    lookAtCurrent.current.y = THREE.MathUtils.damp(lookAtCurrent.current.y, targetLook[1], 4, dt);
    lookAtCurrent.current.z = THREE.MathUtils.damp(lookAtCurrent.current.z, targetLook[2], 4, dt);

    camera.lookAt(lookAtCurrent.current);
  });

  return null;
}

function RestaurantDiorama({
  station,
  roofOpen,
  resetTick,
  showLabels = true,
  onMetrics,
}: {
  station: number;
  roofOpen: boolean;
  resetTick: number;
  showLabels?: boolean;
  onMetrics?: (m: PerfMetrics) => void;
}) {
  // Local 3D-layer visual override set preventing duplicate dirty plates during waiter pickup
  const hiddenDirtyTableIdsRef = useRef<Set<string>>(new Set());

  return (
    <Canvas
      shadows
      dpr={[1, 1.25]}
      camera={{ fov: 28, near: 0.1, far: 120, position: STATION_CAMERAS[0].position }}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.02,
      }}
      className="h-full w-full"
    >
      <color attach="background" args={["#F5F3EE"]} />
      <fog attach="fog" args={["#F5F3EE", 38, 72]} />

      <LightingRig />
      <CameraRig station={station} resetTick={resetTick} />
      <PerfReporter onMetrics={onMetrics} />

      <RestaurantInterior
        station={station}
        roofOpen={roofOpen}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
      />
      <ArticulatedCharacters
        station={station}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
      />
      <TelemetryOverlays station={station} roofOpen={roofOpen} showLabels={showLabels} />
    </Canvas>
  );
}

export default memo(RestaurantDiorama);
