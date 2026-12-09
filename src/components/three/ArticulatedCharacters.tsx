"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus } from "@/lib/status";
import { CASHIER_STATION, getChairSlotsForTable } from "./RestaurantInterior";
import type { DisplayStatus, TableState } from "@/lib/types";

// ---------------------------------------------------------------------------
// Geometry Merge Utility (keeps articulated characters crisp & <= 60k tris)
// ---------------------------------------------------------------------------
function mergeColoredGeometries(
  parts: { geo: THREE.BufferGeometry; color: string; offset?: [number, number, number]; rot?: [number, number, number] }[],
): THREE.BufferGeometry {
  const nonIndexed: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (part.rot) {
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...part.rot));
      g.applyMatrix4(m);
    }
    if (part.offset) {
      g.translate(...part.offset);
    }
    g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const c = new THREE.Color(part.color);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    nonIndexed.push(g);
    totalVerts += pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let cursor = 0;

  for (const g of nonIndexed) {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const col = g.getAttribute("color");
    positions.set(p.array as Float32Array, cursor * 3);
    normals.set(n.array as Float32Array, cursor * 3);
    colors.set(col.array as Float32Array, cursor * 3);
    cursor += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return merged;
}

// ---------------------------------------------------------------------------
// Realistic 1.70m Human-Proportioned Reusable Character Part Geometries
// Standing: shoes bottom y=0.00, hips 0.88, shoulders 1.40, head center 1.58, crown 1.70
// Seated:   hips y=0.45, knees bent 90° forward, shoes flat y=0.00, forearms y=0.77
// ---------------------------------------------------------------------------
interface SharedCharacterGeos {
  headPack: (hairColor: string, skinColor: string) => THREE.BufferGeometry;
  seatedLower: (pantsColor: string, shoeColor: string) => THREE.BufferGeometry;
  standingLeg: (pantsColor: string, shoeColor: string) => THREE.BufferGeometry;
  standingLegsPair: (pantsColor: string, shoeColor: string) => THREE.BufferGeometry;
  armBent: (sleeveColor: string, skinColor: string) => THREE.BufferGeometry;
  armStraight: (sleeveColor: string, skinColor: string) => THREE.BufferGeometry;
  armCounterRest: (sleeveColor: string, skinColor: string) => THREE.BufferGeometry;
  torsoGuest: THREE.BufferGeometry;
  torsoWaiter: THREE.BufferGeometry;
}

function buildCharacterGeometryFactory(): SharedCharacterGeos {
  const headCache = new Map<string, THREE.BufferGeometry>();
  const seatedLowerCache = new Map<string, THREE.BufferGeometry>();
  const standingLegCache = new Map<string, THREE.BufferGeometry>();
  const standingPairCache = new Map<string, THREE.BufferGeometry>();
  const armBentCache = new Map<string, THREE.BufferGeometry>();
  const armStraightCache = new Map<string, THREE.BufferGeometry>();
  const armCounterCache = new Map<string, THREE.BufferGeometry>();

  const torsoGuest = new THREE.CylinderGeometry(0.165, 0.125, 0.52, 10);
  torsoGuest.scale(1.0, 1.0, 0.68);
  torsoGuest.translate(0, 0.26, 0);

  const waiterShirt = new THREE.CylinderGeometry(0.165, 0.128, 0.52, 10);
  waiterShirt.scale(1.0, 1.0, 0.68);
  const waiterApron = new THREE.CylinderGeometry(0.145, 0.155, 0.42, 10, 1, false, -Math.PI * 0.6, Math.PI * 1.2);
  waiterApron.scale(1.04, 1.0, 0.74);
  const waiterBib = new THREE.BoxGeometry(0.18, 0.24, 0.02);
  const torsoWaiter = mergeColoredGeometries([
    { geo: waiterShirt, color: "#F7F5F0", offset: [0, 0.26, 0] },
    { geo: waiterApron, color: "#222428", offset: [0, 0.04, 0.01] },
    { geo: waiterBib, color: "#222428", offset: [0, 0.34, 0.11] },
  ]);
  waiterShirt.dispose();
  waiterApron.dispose();
  waiterBib.dispose();

  return {
    torsoGuest,
    torsoWaiter,

    headPack: (hairColor, skinColor) => {
      const key = `${hairColor}|${skinColor}`;
      let g = headCache.get(key);
      if (g) return g;
      const neck = new THREE.CylinderGeometry(0.048, 0.055, 0.08, 8);
      const skull = new THREE.SphereGeometry(0.108, 10, 8);
      skull.scale(0.92, 1.06, 0.96);
      const hairCap = new THREE.SphereGeometry(0.113, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.58);
      hairCap.scale(0.95, 1.05, 1.0);
      const hairBack = new THREE.SphereGeometry(0.105, 8, 6);
      hairBack.scale(0.9, 0.85, 0.7);
      g = mergeColoredGeometries([
        { geo: neck, color: skinColor, offset: [0, 0.04, 0] },
        { geo: skull, color: skinColor, offset: [0, 0.16, 0.01] },
        { geo: hairCap, color: hairColor, offset: [0, 0.175, -0.005], rot: [-0.22, 0, 0] },
        { geo: hairBack, color: hairColor, offset: [0, 0.145, -0.055] },
      ]);
      neck.dispose();
      skull.dispose();
      hairCap.dispose();
      hairBack.dispose();
      headCache.set(key, g);
      return g;
    },

    seatedLower: (pantsColor, shoeColor) => {
      const key = `${pantsColor}|${shoeColor}`;
      let g = seatedLowerCache.get(key);
      if (g) return g;
      const pelvis = new THREE.BoxGeometry(0.29, 0.11, 0.22);
      const thigh = new THREE.CylinderGeometry(0.064, 0.054, 0.37, 8);
      const shin = new THREE.CylinderGeometry(0.05, 0.04, 0.41, 8);
      const shoe = new THREE.BoxGeometry(0.09, 0.06, 0.21);
      g = mergeColoredGeometries([
        { geo: pelvis, color: pantsColor, offset: [0, 0.495, 0.01] },
        { geo: thigh, color: pantsColor, offset: [-0.085, 0.49, 0.19], rot: [Math.PI / 2, 0, 0] },
        { geo: thigh, color: pantsColor, offset: [0.085, 0.49, 0.19], rot: [Math.PI / 2, 0, 0] },
        { geo: shin, color: pantsColor, offset: [-0.085, 0.265, 0.35] },
        { geo: shin, color: pantsColor, offset: [0.085, 0.265, 0.35] },
        { geo: shoe, color: shoeColor, offset: [-0.085, 0.03, 0.405] },
        { geo: shoe, color: shoeColor, offset: [0.085, 0.03, 0.405] },
      ]);
      pelvis.dispose();
      thigh.dispose();
      shin.dispose();
      shoe.dispose();
      seatedLowerCache.set(key, g);
      return g;
    },

    standingLeg: (pantsColor, shoeColor) => {
      const key = `${pantsColor}|${shoeColor}`;
      let g = standingLegCache.get(key);
      if (g) return g;
      const upper = new THREE.CylinderGeometry(0.066, 0.052, 0.43, 8);
      const lower = new THREE.CylinderGeometry(0.048, 0.038, 0.41, 8);
      const shoe = new THREE.BoxGeometry(0.09, 0.06, 0.21);
      g = mergeColoredGeometries([
        { geo: upper, color: pantsColor, offset: [0, -0.215, 0] },
        { geo: lower, color: pantsColor, offset: [0, -0.625, 0] },
        { geo: shoe, color: shoeColor, offset: [0, -0.85, 0.05] },
      ]);
      upper.dispose();
      lower.dispose();
      shoe.dispose();
      standingLegCache.set(key, g);
      return g;
    },

    standingLegsPair: (pantsColor, shoeColor) => {
      const key = `${pantsColor}|${shoeColor}`;
      let g = standingPairCache.get(key);
      if (g) return g;
      const upper = new THREE.CylinderGeometry(0.066, 0.052, 0.43, 7);
      const lower = new THREE.CylinderGeometry(0.048, 0.038, 0.41, 7);
      const shoe = new THREE.BoxGeometry(0.09, 0.06, 0.21);
      g = mergeColoredGeometries([
        { geo: upper, color: pantsColor, offset: [-0.085, 0.665, 0] },
        { geo: lower, color: pantsColor, offset: [-0.085, 0.255, 0] },
        { geo: shoe, color: shoeColor, offset: [-0.085, 0.03, 0.05] },
        { geo: upper, color: pantsColor, offset: [0.085, 0.665, 0] },
        { geo: lower, color: pantsColor, offset: [0.085, 0.255, 0] },
        { geo: shoe, color: shoeColor, offset: [0.085, 0.03, 0.05] },
      ]);
      upper.dispose();
      lower.dispose();
      shoe.dispose();
      standingPairCache.set(key, g);
      return g;
    },

    armBent: (sleeveColor, skinColor) => {
      const key = `${sleeveColor}|${skinColor}`;
      let g = armBentCache.get(key);
      if (g) return g;
      const upper = new THREE.CylinderGeometry(0.045, 0.038, 0.25, 7);
      const forearm = new THREE.CylinderGeometry(0.036, 0.03, 0.25, 7);
      const hand = new THREE.SphereGeometry(0.034, 6, 6);
      g = mergeColoredGeometries([
        { geo: upper, color: sleeveColor, offset: [0, -0.125, 0] },
        { geo: forearm, color: skinColor, offset: [0, -0.24, 0.12], rot: [Math.PI / 2, 0, 0] },
        { geo: hand, color: skinColor, offset: [0, -0.24, 0.255] },
      ]);
      upper.dispose();
      forearm.dispose();
      hand.dispose();
      armBentCache.set(key, g);
      return g;
    },

    armCounterRest: (sleeveColor, skinColor) => {
      const key = `${sleeveColor}|${skinColor}`;
      let g = armCounterCache.get(key);
      if (g) return g;
      // Shoulder is at y=1.38 -> upper arm descends 0.34m to y=1.04, forearm extends forward at y=1.01 (counterHeight + 0.02!)
      const upper = new THREE.CylinderGeometry(0.044, 0.038, 0.34, 7);
      const forearm = new THREE.CylinderGeometry(0.035, 0.029, 0.29, 7);
      const hand = new THREE.SphereGeometry(0.034, 6, 6);
      g = mergeColoredGeometries([
        { geo: upper, color: sleeveColor, offset: [0, -0.17, 0.02], rot: [-0.12, 0, 0] },
        { geo: forearm, color: skinColor, offset: [0, -0.355, 0.18], rot: [Math.PI / 2 + 0.08, 0, 0] },
        { geo: hand, color: skinColor, offset: [0, -0.37, 0.33] },
      ]);
      upper.dispose();
      forearm.dispose();
      hand.dispose();
      armCounterCache.set(key, g);
      return g;
    },

    armStraight: (sleeveColor, skinColor) => {
      const key = `${sleeveColor}|${skinColor}`;
      let g = armStraightCache.get(key);
      if (g) return g;
      const upper = new THREE.CylinderGeometry(0.044, 0.038, 0.27, 7);
      const lower = new THREE.CylinderGeometry(0.036, 0.029, 0.26, 7);
      const hand = new THREE.SphereGeometry(0.034, 6, 6);
      g = mergeColoredGeometries([
        { geo: upper, color: sleeveColor, offset: [0, -0.135, 0] },
        { geo: lower, color: skinColor, offset: [0, -0.39, 0.03], rot: [-0.12, 0, 0] },
        { geo: hand, color: skinColor, offset: [0, -0.53, 0.05] },
      ]);
      upper.dispose();
      lower.dispose();
      hand.dispose();
      armStraightCache.set(key, g);
      return g;
    },
  };
}

const OUTFITS = [
  { shirt: "#4A5568", pants: "#2D3748", hair: "#2B211B", skin: "#E7C4A8" },
  { shirt: "#B57B5A", pants: "#3F3D3A", hair: "#1F1B18", skin: "#D8AE8E" },
  { shirt: "#5C766D", pants: "#2B2D30", hair: "#3D2B1F", skin: "#EAC9AE" },
  { shirt: "#8B6F61", pants: "#333942", hair: "#241E1A", skin: "#DFBA9D" },
  { shirt: "#64748B", pants: "#1F2937", hair: "#4A3525", skin: "#EBCBB0" },
  { shirt: "#7C6A5C", pants: "#27272A", hair: "#1C1917", skin: "#D3A482" },
];

const MAX_HEAD_YAW = Math.PI / 3; // Strict ±60° anatomical head-yaw clamp

// ---------------------------------------------------------------------------
// Micro-Animation 1: Grounded Cashier / Manager Behind POS Counter
// - Stands at y = 0.00, 0.35m behind inner counter edge, facing outward (+Z)
// - Natural breathing, weight shift, left hand resting on counter, right hand tapping POS
// - Strictly ±60° clamped head yaw + subtle torso turn
// - Zero-re-render HITL approval listener via useFloorStore.subscribe() (ignores initial value)
// ---------------------------------------------------------------------------
function CashierCharacter({ geos }: { geos: SharedCharacterGeos }) {
  const rootRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);

  // Approval tap progress in seconds (< 0 means inactive; 0..0.65 active decisive POS tap)
  const tapProgressRef = useRef<number>(-1);

  const outfit = { shirt: "#1E2228", pants: "#18181B", hair: "#1F1B18", skin: "#E5C3A8" };
  const headGeo = useMemo(() => geos.headPack(outfit.hair, outfit.skin), [geos, outfit.hair, outfit.skin]);
  const legsPairGeo = useMemo(() => geos.standingLegsPair(outfit.pants, "#18181B"), [geos, outfit.pants]);
  const counterArmGeo = useMemo(() => geos.armCounterRest(outfit.shirt, outfit.skin), [geos, outfit.shirt, outfit.skin]);

  // Zero-re-render HITL approval subscription (strictly ignores initial store values on mount)
  useEffect(() => {
    let prevLedger = useFloorStore.getState().ledger.length;
    let prevDispatches = useFloorStore.getState().activeDispatches.length;

    const unsub = useFloorStore.subscribe((state) => {
      const nextLedger = state.ledger.length;
      const nextDispatches = state.activeDispatches.length;
      if (nextLedger > prevLedger || nextDispatches > prevDispatches) {
        // Immediately reset to 0 even if clicked again rapidly mid-animation
        tapProgressRef.current = 0;
      }
      prevLedger = nextLedger;
      prevDispatches = nextDispatches;
    });
    return unsub;
  }, []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.08);
    const t = state.clock.elapsedTime;
    if (!rootRef.current || !torsoRef.current || !headRef.current || !leftArmRef.current || !rightArmRef.current) {
      return;
    }

    // Advance decisive approval tap burst if active
    let approvalEnv = 0;
    if (tapProgressRef.current >= 0) {
      tapProgressRef.current += dt;
      const dur = 0.68;
      if (tapProgressRef.current >= dur) {
        tapProgressRef.current = -1;
      } else {
        approvalEnv = Math.sin((tapProgressRef.current / dur) * Math.PI);
      }
    }

    // Gentle weight shift & breathing
    rootRef.current.rotation.z = Math.sin(t * 0.75) * 0.012;
    torsoRef.current.position.y = 0.88 + Math.sin(t * 1.9) * 0.005;

    // Periodic dining-floor scan vs looking down at POS screen
    const scanCycle = Math.sin(t * 0.55); // alternates smoothly between POS (-1) and dining room (+1)
    const lookingAtPos = approvalEnv > 0.05 || scanCycle < -0.15;

    // Subtle torso rotation for wider room scans while keeping neck strictly clamped to ±60°
    const desiredTorsoYaw = lookingAtPos ? 0.06 : Math.sin(t * 0.42) * 0.16;
    torsoRef.current.rotation.y = THREE.MathUtils.damp(torsoRef.current.rotation.y, desiredTorsoYaw, 5, dt);

    // Lean slightly forward on decisive HITL approval tap
    const desiredTorsoPitch = 0.02 + approvalEnv * 0.13;
    torsoRef.current.rotation.x = THREE.MathUtils.damp(torsoRef.current.rotation.x, desiredTorsoPitch, 10, dt);

    // Head yaw strictly clamped to [-Math.PI/3, Math.PI/3] (±60°)
    const rawHeadYaw = lookingAtPos ? 0.12 : Math.sin(t * 0.65) * 0.68;
    const clampedHeadYaw = THREE.MathUtils.clamp(rawHeadYaw, -MAX_HEAD_YAW, MAX_HEAD_YAW);
    const desiredHeadPitch = lookingAtPos ? 0.34 + approvalEnv * 0.12 : 0.04;
    headRef.current.rotation.y = THREE.MathUtils.damp(headRef.current.rotation.y, clampedHeadYaw, 7, dt);
    headRef.current.rotation.x = THREE.MathUtils.damp(headRef.current.rotation.x, desiredHeadPitch, 8, dt);

    // Left hand rests naturally just above inner counter edge (y ≈ counterHeight + 0.02)
    leftArmRef.current.rotation.x = THREE.MathUtils.damp(
      leftArmRef.current.rotation.x,
      -0.02 + Math.sin(t * 1.2) * 0.015,
      8,
      dt,
    );
    leftArmRef.current.rotation.y = 0.08;

    // Right forearm/hand alternates between resting on counter and tapping angled POS tablet
    const idleTapPulse = lookingAtPos ? Math.max(0, Math.sin(t * 4.4)) * 0.11 : 0;
    const decisiveTap = approvalEnv > 0 ? -0.24 * approvalEnv : 0;
    const rightPitch = -0.06 - idleTapPulse + decisiveTap;
    rightArmRef.current.rotation.x = THREE.MathUtils.damp(rightArmRef.current.rotation.x, rightPitch, 14, dt);
    rightArmRef.current.rotation.y = THREE.MathUtils.damp(
      rightArmRef.current.rotation.y,
      lookingAtPos ? -0.14 : -0.04,
      8,
      dt,
    );
  });

  return (
    <group
      ref={rootRef}
      position={[CASHIER_STATION.cashierX, 0, CASHIER_STATION.cashierZ]}
      rotation={[0, 0, 0]}
    >
      {/* Standing Legs grounded flush at y = 0.00 (merged pair = 1 draw call) */}
      <mesh geometry={legsPairGeo} castShadow>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </mesh>

      {/* Articulated Upper Body pivoted at hips y = 0.88 */}
      <group ref={torsoRef} position={[0, 0.88, 0]}>
        <mesh geometry={geos.torsoGuest} castShadow>
          <meshStandardMaterial color={outfit.shirt} roughness={0.78} />
        </mesh>
        {/* Head + Neck + Hair at shoulders (y = 0.52 -> world y = 1.40, head center 1.56, crown 1.70) */}
        <mesh ref={headRef} geometry={headGeo} position={[0, 0.52, 0]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.78} />
        </mesh>
        {/* Left arm resting just above inner counter edge */}
        <mesh ref={leftArmRef} geometry={counterArmGeo} position={[-0.19, 0.5, 0]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.8} />
        </mesh>
        {/* Right arm alternating between resting and tapping angled POS tablet */}
        <mesh ref={rightArmRef} geometry={counterArmGeo} position={[0.19, 0.5, 0]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.8} />
        </mesh>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Seated Diner (hips y = 0.45, feet flat y = 0.00, forearms y = 0.77)
// Micro-Animation 3: Cleanly REPLACED URGENT diner gesture with per-diner phase offset
// ---------------------------------------------------------------------------
function SeatedDiner({
  x,
  z,
  facingY,
  display,
  tableIndex,
  seatIndex,
  geos,
}: {
  x: number;
  z: number;
  facingY: number;
  display: DisplayStatus;
  tableIndex: number;
  seatIndex: number;
  geos: SharedCharacterGeos;
}) {
  const seed = tableIndex * 3 + seatIndex;
  const outfit = OUTFITS[seed % OUTFITS.length];
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);

  const lowerGeo = useMemo(() => geos.seatedLower(outfit.pants, "#262321"), [geos, outfit.pants]);
  const headGeo = useMemo(() => geos.headPack(outfit.hair, outfit.skin), [geos, outfit.hair, outfit.skin]);
  const armGeo = useMemo(() => geos.armBent(outfit.shirt, outfit.skin), [geos, outfit.shirt, outfit.skin]);

  // Unique deterministic phase offset derived from tableIndex + seatIndex (prevents robotic unison)
  const uniquePhase = tableIndex * 2.17 + seatIndex * 1.43;

  useFrame((state) => {
    const t = state.clock.elapsedTime + uniquePhase;
    if (!torsoRef.current || !headRef.current || !leftArmRef.current || !rightArmRef.current) return;

    if (display === "LOW_YIELD") {
      torsoRef.current.rotation.set(-0.07 + Math.sin(t * 1.1) * 0.012, 0, 0);
      headRef.current.rotation.set(
        0.22 + Math.sin(t * 1.6) * 0.03,
        THREE.MathUtils.clamp(Math.sin(t * 0.7) * 0.08, -MAX_HEAD_YAW, MAX_HEAD_YAW),
        0,
      );
      leftArmRef.current.rotation.set(-0.04 + Math.sin(t * 9.5) * 0.045, 0.18, 0);
      rightArmRef.current.rotation.set(-0.04 + Math.cos(t * 10.2) * 0.045, -0.18, 0);
    } else if (display === "URGENT") {
      // REPLACED URGENT GESTURE (absolute pose set per frame — never stacked!)
      // Smoothly alternates between glancing toward cashier/pass and a natural brief forearm raise.
      const cycle = (t * 0.24) % 1; // ~4.15s per cycle, staggered uniquely per diner
      const raiseWindow = cycle > 0.62 && cycle < 0.88 ? (cycle - 0.62) / 0.26 : 0;
      const smoothRaise = raiseWindow > 0 ? Math.sin(raiseWindow * Math.PI) : 0;

      // Subtle lean toward aisle/pass while glancing
      torsoRef.current.rotation.set(0.03 + smoothRaise * 0.05, Math.sin(t * 0.8) * 0.06, 0);

      // Head scans smoothly toward cashier/pass (strictly clamped within ±60°)
      const lookYaw = THREE.MathUtils.clamp(
        (seatIndex === 0 ? -0.35 : 0.35) + Math.sin(t * 1.15) * 0.32,
        -MAX_HEAD_YAW,
        MAX_HEAD_YAW,
      );
      headRef.current.rotation.set(-0.06 - smoothRaise * 0.06, lookYaw, 0);

      // Left arm stays calmly anchored near table edge
      leftArmRef.current.rotation.set(-0.04, 0.1, 0);

      // Brief, natural polite forearm raise (not frantic flailing, never stacking rotations)
      rightArmRef.current.rotation.set(
        -0.05 - smoothRaise * 1.42,
        -0.12 - smoothRaise * 0.12,
        -smoothRaise * 0.18,
      );
    } else if (display === "WAITING") {
      torsoRef.current.rotation.set(0.03 + Math.sin(t * 1.2) * 0.015, 0, 0);
      headRef.current.rotation.set(
        0.04,
        THREE.MathUtils.clamp(0.26 + Math.sin(t * 0.85) * 0.18, -MAX_HEAD_YAW, MAX_HEAD_YAW),
        0,
      );
      const checkWatch = Math.max(0, Math.sin(t * 0.85));
      leftArmRef.current.rotation.set(-0.35 * checkWatch, 0.28 * checkWatch, 0);
      rightArmRef.current.rotation.set(-0.04, -0.06, 0);
    } else {
      // DINING: conversational head turns + periodic eating/drinking arm lift
      torsoRef.current.rotation.set(0.05 + Math.sin(t * 1.1) * 0.02, 0, 0);
      headRef.current.rotation.set(
        0.08 + Math.sin(t * 1.4) * 0.04,
        THREE.MathUtils.clamp(Math.sin(t * 0.85) * 0.2, -MAX_HEAD_YAW, MAX_HEAD_YAW),
        0,
      );
      const eat = Math.max(0, Math.sin(t * 1.15));
      rightArmRef.current.rotation.set(-0.52 * eat, -0.18, 0);
      leftArmRef.current.rotation.set(-0.06 - Math.max(0, Math.cos(t * 0.9)) * 0.18, 0.12, 0);
    }
  });

  return (
    <group position={[x, 0, z]} rotation={[0, facingY, 0]}>
      <mesh geometry={lowerGeo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </mesh>
      <group ref={torsoRef} position={[0, 0.46, 0]}>
        <mesh geometry={geos.torsoGuest} castShadow>
          <meshStandardMaterial color={outfit.shirt} roughness={0.82} />
        </mesh>
        <mesh ref={headRef} geometry={headGeo} position={[0, 0.52, 0]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.78} />
        </mesh>
        <mesh ref={leftArmRef} geometry={armGeo} position={[-0.19, 0.55, 0.02]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.8} />
        </mesh>
        <mesh ref={rightArmRef} geometry={armGeo} position={[0.19, 0.55, 0.02]} castShadow={false}>
          <meshStandardMaterial vertexColors roughness={0.8} />
        </mesh>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Standing Exterior Queue Guest & Barista (1.70m height, shoes at y = 0.00)
// ---------------------------------------------------------------------------
function StandingPerson({
  position,
  rotationY,
  seed,
  role,
  geos,
}: {
  position: [number, number, number];
  rotationY: number;
  seed: number;
  role: "queue" | "barista";
  geos: SharedCharacterGeos;
}) {
  const outfit =
    role === "barista"
      ? { shirt: "#F5F3EE", pants: "#27272A", hair: "#2B211B", skin: "#DFBA9D" }
      : OUTFITS[seed % OUTFITS.length];

  const groupRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);

  const headGeo = useMemo(() => geos.headPack(outfit.hair, outfit.skin), [geos, outfit.hair, outfit.skin]);
  const legsPairGeo = useMemo(() => geos.standingLegsPair(outfit.pants, "#22201E"), [geos, outfit.pants]);
  const armStraight = useMemo(() => geos.armStraight(outfit.shirt, outfit.skin), [geos, outfit.shirt, outfit.skin]);
  const armBent = useMemo(() => geos.armBent(outfit.shirt, outfit.skin), [geos, outfit.shirt, outfit.skin]);

  const phase = seed * 1.9 + 0.3;

  useFrame((state) => {
    const t = state.clock.elapsedTime + phase;
    if (groupRef.current) {
      groupRef.current.rotation.z = Math.sin(t * 0.9) * 0.015;
    }
    if (headRef.current) {
      if (role === "queue") {
        headRef.current.rotation.y = THREE.MathUtils.clamp(Math.sin(t * 0.75) * 0.32, -MAX_HEAD_YAW, MAX_HEAD_YAW);
        headRef.current.rotation.x = seed % 2 === 0 ? 0.16 + Math.sin(t * 0.6) * 0.08 : Math.sin(t * 0.5) * 0.05;
      } else {
        headRef.current.rotation.y = THREE.MathUtils.clamp(Math.sin(t * 0.65) * 0.22, -MAX_HEAD_YAW, MAX_HEAD_YAW);
      }
    }
    if (rightArmRef.current && role === "barista") {
      rightArmRef.current.rotation.x = -0.25 + Math.sin(t * 2.2) * 0.12;
    }
  });

  return (
    <group ref={groupRef} position={position} rotation={[0, rotationY, 0]}>
      <mesh geometry={legsPairGeo} castShadow>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </mesh>

      {role === "barista" ? (
        <mesh geometry={geos.torsoWaiter} position={[0, 0.88, 0]} castShadow>
          <meshStandardMaterial vertexColors roughness={0.82} />
        </mesh>
      ) : (
        <mesh geometry={geos.torsoGuest} position={[0, 0.88, 0]} castShadow>
          <meshStandardMaterial color={outfit.shirt} roughness={0.82} />
        </mesh>
      )}

      <mesh ref={headRef} geometry={headGeo} position={[0, 1.4, 0]} castShadow={false}>
        <meshStandardMaterial vertexColors roughness={0.78} />
      </mesh>

      <mesh
        ref={leftArmRef}
        geometry={role === "queue" && seed % 2 === 0 ? armBent : armStraight}
        position={[-0.19, 1.38, 0]}
        castShadow={false}
      >
        <meshStandardMaterial vertexColors roughness={0.8} />
      </mesh>
      <mesh
        ref={rightArmRef}
        geometry={role === "barista" ? armBent : armStraight}
        position={[0.19, 1.38, 0]}
        castShadow={false}
      >
        <meshStandardMaterial vertexColors roughness={0.8} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Updated Collision-Free Aisle Waypoint Graph around New Grounded Cashier Counter
// Cashier front edge is z = -3.70; North row chair backs are z = -2.66.
// North service corridor sits cleanly at z = -3.22 (>= 0.48m clearance from counter & chairs!)
// ---------------------------------------------------------------------------
type NodeId =
  | "PASS"
  | "N_RIGHT"
  | "N_MID"
  | "N_LEFT"
  | "C_LEFT"
  | "C_MID"
  | "C_RIGHT"
  | "D_T1"
  | "D_T2"
  | "D_T3"
  | "D_T4"
  | "D_T5"
  | "D_T6"
  | "D_T7"
  | "D_T8";

const AISLE_NODES: Record<NodeId, [number, number]> = {
  PASS: [2.25, -3.28],
  N_RIGHT: [2.825, -3.22],
  N_MID: [0.0, -3.22],
  N_LEFT: [-2.825, -3.22],
  C_LEFT: [-2.825, 0.05],
  C_MID: [0.0, 0.05],
  C_RIGHT: [2.825, 0.05],
  D_T1: [-2.825, -1.75],
  D_T2: [-0.24, -1.75],
  D_T3: [-2.825, 1.85],
  D_T4: [-0.24, 1.85],
  D_T5: [0.24, -1.75],
  D_T6: [2.825, -1.75],
  D_T7: [0.24, 1.85],
  D_T8: [2.825, 1.85],
};

const AISLE_EDGES: Record<NodeId, NodeId[]> = {
  PASS: ["N_RIGHT", "N_MID"],
  N_RIGHT: ["PASS", "D_T6"],
  N_MID: ["PASS", "N_LEFT", "D_T2", "D_T5"],
  N_LEFT: ["N_MID", "D_T1"],
  D_T1: ["N_LEFT", "C_LEFT"],
  D_T6: ["N_RIGHT", "C_RIGHT"],
  D_T2: ["N_MID", "C_MID"],
  D_T5: ["N_MID", "C_MID"],
  C_RIGHT: ["D_T6", "C_MID", "D_T8"],
  C_MID: ["D_T2", "D_T5", "C_LEFT", "C_RIGHT", "D_T4", "D_T7"],
  C_LEFT: ["C_MID", "D_T1", "D_T3"],
  D_T3: ["C_LEFT"],
  D_T4: ["C_MID"],
  D_T7: ["C_MID"],
  D_T8: ["C_RIGHT"],
};

const TABLE_TO_DROP: Record<string, { node: NodeId; faceYaw: number }> = {
  T1: { node: "D_T1", faceYaw: -Math.PI / 2 },
  T2: { node: "D_T2", faceYaw: -Math.PI / 2 },
  T3: { node: "D_T3", faceYaw: -Math.PI / 2 },
  T4: { node: "D_T4", faceYaw: -Math.PI / 2 },
  T5: { node: "D_T5", faceYaw: Math.PI / 2 },
  T6: { node: "D_T6", faceYaw: Math.PI / 2 },
  T7: { node: "D_T7", faceYaw: Math.PI / 2 },
  T8: { node: "D_T8", faceYaw: Math.PI / 2 },
};

function shortestAislePath(from: NodeId, to: NodeId): NodeId[] {
  if (from === to) return [from];
  const queue: NodeId[][] = [[from]];
  const visited = new Set<NodeId>([from]);
  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    for (const next of AISLE_EDGES[last] ?? []) {
      if (next === to) return [...path, next];
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return [from, to];
}

function buildAisleCurve(
  nodeIds: NodeId[],
  laneOffset: number,
): { curve: THREE.CatmullRomCurve3; linePts: [number, number, number][] } {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < nodeIds.length; i++) {
    const [x, z] = AISLE_NODES[nodeIds[i]];
    let ox = x;
    let oz = z;
    if (i > 0 && i < nodeIds.length - 1) {
      const [px, pz] = AISLE_NODES[nodeIds[i - 1]];
      const [nx, nz] = AISLE_NODES[nodeIds[i + 1]];
      const dx = nx - px;
      const dz = nz - pz;
      const len = Math.hypot(dx, dz) || 1;
      ox += (-dz / len) * laneOffset;
      oz += (dx / len) * laneOffset;
    }
    pts.push(new THREE.Vector3(ox, 0.0, oz));
  }
  if (pts.length < 2) {
    pts.push(pts[0].clone().add(new THREE.Vector3(0.01, 0, 0.01)));
  }
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.35);
  const linePts = curve.getPoints(16).map((p) => [p.x, 0.025, p.z] as [number, number, number]);
  return { curve, linePts };
}

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-lambda * dt));
}

// ---------------------------------------------------------------------------
// Micro-Animation 2: Articulated Waiter with Contextual Tray Props & Dirty Pickup Hiding
// - DIRTY target: walks out EMPTY tray -> hides tabletop dirty dishes on arrival -> carries cleared dishes back
// - Serve/Upsell target: walks out with coffee mug + golden pastry -> delivers at table -> walks back empty
// ---------------------------------------------------------------------------
function ArticulatedWaiter({
  waiterIndex,
  targetTableId,
  isDirtyPickup,
  dispatchSeq,
  laneOffset,
  showPath,
  peerPositions,
  hiddenDirtyTableIdsRef,
  geos,
}: {
  waiterIndex: number;
  targetTableId: string;
  isDirtyPickup: boolean;
  dispatchSeq: number;
  laneOffset: number;
  showPath: boolean;
  peerPositions: React.MutableRefObject<THREE.Vector3[]>;
  hiddenDirtyTableIdsRef: React.MutableRefObject<Set<string>>;
  geos: SharedCharacterGeos;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Mesh>(null);
  const rightLegRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const serveTrayPropsRef = useRef<THREE.Group>(null);
  const dirtyTrayPropsRef = useRef<THREE.Group>(null);

  const headGeo = useMemo(
    () => geos.headPack(waiterIndex === 0 ? "#1F1B18" : "#3A281E", waiterIndex === 0 ? "#E4C0A4" : "#D6AA88"),
    [geos, waiterIndex],
  );
  const legGeo = useMemo(() => geos.standingLeg("#1F2227", "#18181B"), [geos]);
  const armStraight = useMemo(() => geos.armStraight("#F7F5F0", waiterIndex === 0 ? "#E4C0A4" : "#D6AA88"), [geos, waiterIndex]);
  const armBent = useMemo(() => geos.armBent("#F7F5F0", waiterIndex === 0 ? "#E4C0A4" : "#D6AA88"), [geos, waiterIndex]);

  const dropInfo = TABLE_TO_DROP[targetTableId] ?? TABLE_TO_DROP.T2;
  const outNodes = useMemo(() => shortestAislePath("PASS", dropInfo.node), [dropInfo.node]);
  const backNodes = useMemo(() => [...outNodes].reverse(), [outNodes]);

  const outRoute = useMemo(() => buildAisleCurve(outNodes, laneOffset), [outNodes, laneOffset]);
  const backRoute = useMemo(() => buildAisleCurve(backNodes, -laneOffset), [backNodes, laneOffset]);

  const anim = useRef({
    phase: "walking_out" as "walking_out" | "serving" | "walking_back" | "idle",
    u: 0,
    timer: 0,
    yaw: Math.PI,
    walkCycle: waiterIndex * 2.1,
    lastSeq: -1,
    holdingDirtyFor: null as string | null,
  });

  useEffect(() => {
    const a = anim.current;
    if (dispatchSeq !== a.lastSeq) {
      if (a.holdingDirtyFor) {
        hiddenDirtyTableIdsRef.current.delete(a.holdingDirtyFor);
        a.holdingDirtyFor = null;
      }
      a.lastSeq = dispatchSeq;
      a.phase = "walking_out";
      a.u = 0;
      a.timer = 0;
    }
  }, [dispatchSeq, targetTableId, hiddenDirtyTableIdsRef]);

  useEffect(() => {
    return () => {
      const held = anim.current.holdingDirtyFor;
      if (held) hiddenDirtyTableIdsRef.current.delete(held);
    };
  }, [hiddenDirtyTableIdsRef]);

  const tmpPos = useMemo(() => new THREE.Vector3(), []);
  const tmpAhead = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.08);
    const a = anim.current;
    if (!rootRef.current) return;

    const myPos = rootRef.current.position;
    let yieldFactor = 1.0;
    for (let i = 0; i < peerPositions.current.length; i++) {
      if (i === waiterIndex) continue;
      const other = peerPositions.current[i];
      if (!other) continue;
      if (myPos.distanceTo(other) < 0.85 && waiterIndex > i) {
        yieldFactor = 0.08;
      }
    }

    const walkSpeedMps = 1.38 * yieldFactor;
    let isWalking = false;

    if (a.phase === "walking_out") {
      const len = Math.max(0.5, outRoute.curve.getLength());
      a.u = Math.min(1, a.u + (walkSpeedMps / len) * dt);
      outRoute.curve.getPointAt(a.u, tmpPos);
      outRoute.curve.getPointAt(Math.min(1, a.u + 0.025), tmpAhead);
      rootRef.current.position.copy(tmpPos);
      const dx = tmpAhead.x - tmpPos.x;
      const dz = tmpAhead.z - tmpPos.z;
      if (Math.hypot(dx, dz) > 0.001) {
        a.yaw = dampAngle(a.yaw, Math.atan2(dx, dz), 9, dt);
      }
      isWalking = yieldFactor > 0.2;
      if (a.u >= 1) {
        a.phase = "serving";
        a.timer = 0;
        // Instant dirty-plate pickup: hide tabletop dirty tableware immediately so plates never duplicate
        if (isDirtyPickup) {
          hiddenDirtyTableIdsRef.current.add(targetTableId);
          a.holdingDirtyFor = targetTableId;
        }
      }
    } else if (a.phase === "serving") {
      a.timer += dt;
      a.yaw = dampAngle(a.yaw, dropInfo.faceYaw, 8, dt);
      if (a.timer >= 1.85) {
        a.phase = "walking_back";
        a.u = 0;
      }
    } else if (a.phase === "walking_back") {
      const len = Math.max(0.5, backRoute.curve.getLength());
      a.u = Math.min(1, a.u + (walkSpeedMps / len) * dt);
      backRoute.curve.getPointAt(a.u, tmpPos);
      backRoute.curve.getPointAt(Math.min(1, a.u + 0.025), tmpAhead);
      rootRef.current.position.copy(tmpPos);
      const dx = tmpAhead.x - tmpPos.x;
      const dz = tmpAhead.z - tmpPos.z;
      if (Math.hypot(dx, dz) > 0.001) {
        a.yaw = dampAngle(a.yaw, Math.atan2(dx, dz), 9, dt);
      }
      isWalking = yieldFactor > 0.2;
      if (a.u >= 1) {
        a.phase = "idle";
        a.timer = 0;
        // Reached kitchen pass: clear dirty dishes off tray & release local visual override
        if (a.holdingDirtyFor) {
          hiddenDirtyTableIdsRef.current.delete(a.holdingDirtyFor);
          a.holdingDirtyFor = null;
        }
      }
    } else {
      a.timer += dt;
      a.yaw = dampAngle(a.yaw, 0, 5, dt);
      if (a.timer >= 2.2) {
        a.phase = "walking_out";
        a.u = 0;
      }
    }

    // Contextual tray prop visibility (zero React state re-renders!)
    if (serveTrayPropsRef.current && dirtyTrayPropsRef.current) {
      if (isDirtyPickup) {
        // Outbound: empty tray; On arrival & inbound: carries cleared dirty plates/cup
        serveTrayPropsRef.current.visible = false;
        dirtyTrayPropsRef.current.visible = a.phase === "serving" || a.phase === "walking_back";
      } else {
        // Outbound & first half of delivery: carries coffee mug + pastry; Inbound: empty tray
        serveTrayPropsRef.current.visible =
          a.phase === "walking_out" || (a.phase === "serving" && a.timer < 0.95);
        dirtyTrayPropsRef.current.visible = false;
      }
    }

    rootRef.current.rotation.y = a.yaw;
    peerPositions.current[waiterIndex]?.copy(rootRef.current.position);

    if (isWalking) {
      a.walkCycle += dt * 7.8;
    }
    const stride = isWalking ? Math.sin(a.walkCycle) * 0.48 : 0;
    const bob = isWalking ? Math.abs(Math.sin(a.walkCycle)) * 0.024 : 0;
    rootRef.current.position.y = bob;

    if (leftLegRef.current) leftLegRef.current.rotation.x = THREE.MathUtils.damp(leftLegRef.current.rotation.x, stride, 12, dt);
    if (rightLegRef.current) rightLegRef.current.rotation.x = THREE.MathUtils.damp(rightLegRef.current.rotation.x, -stride, 12, dt);
    if (leftArmRef.current) leftArmRef.current.rotation.x = THREE.MathUtils.damp(leftArmRef.current.rotation.x, -stride * 0.6, 12, dt);

    const bowPitch = a.phase === "serving" ? Math.sin((a.timer / 1.85) * Math.PI) * 0.24 : 0;
    if (torsoGroupRef.current) {
      torsoGroupRef.current.rotation.x = THREE.MathUtils.damp(torsoGroupRef.current.rotation.x, bowPitch, 10, dt);
    }
    if (rightArmRef.current) {
      rightArmRef.current.rotation.x = THREE.MathUtils.damp(
        rightArmRef.current.rotation.x,
        a.phase === "serving" ? -0.22 : -0.06,
        10,
        dt,
      );
    }
  });

  return (
    <group>
      {showPath && (
        <Line points={outRoute.linePts} color="#EA580C" lineWidth={2.2} transparent opacity={0.78} />
      )}
      <group ref={rootRef} position={[AISLE_NODES.PASS[0], 0, AISLE_NODES.PASS[1]]}>
        <mesh ref={leftLegRef} geometry={legGeo} position={[-0.085, 0.88, 0]} castShadow>
          <meshStandardMaterial vertexColors roughness={0.85} />
        </mesh>
        <mesh ref={rightLegRef} geometry={legGeo} position={[0.085, 0.88, 0]} castShadow>
          <meshStandardMaterial vertexColors roughness={0.85} />
        </mesh>

        <group ref={torsoGroupRef} position={[0, 0.88, 0]}>
          <mesh geometry={geos.torsoWaiter} castShadow>
            <meshStandardMaterial vertexColors roughness={0.8} />
          </mesh>
          <mesh geometry={headGeo} position={[0, 0.52, 0]} castShadow={false}>
            <meshStandardMaterial vertexColors roughness={0.78} />
          </mesh>
          <mesh ref={leftArmRef} geometry={armStraight} position={[-0.19, 0.5, 0]} castShadow={false}>
            <meshStandardMaterial vertexColors roughness={0.8} />
          </mesh>
          <group ref={rightArmRef} position={[0.19, 0.5, 0]}>
            <mesh geometry={armBent} castShadow={false}>
              <meshStandardMaterial vertexColors roughness={0.8} />
            </mesh>
            {/* Serving Tray */}
            <mesh position={[0.02, -0.22, 0.28]} castShadow={false}>
              <cylinderGeometry args={[0.175, 0.155, 0.02, 12]} />
              <meshStandardMaterial color="#272422" metalness={0.5} roughness={0.35} />
            </mesh>

            {/* Serve / Upsell Tray Props: Coffee Mug + Warm Golden Pastry */}
            <group ref={serveTrayPropsRef} position={[0.02, -0.21, 0.28]}>
              <mesh position={[-0.045, 0.04, 0.01]} castShadow={false}>
                <cylinderGeometry args={[0.036, 0.032, 0.08, 8]} />
                <meshStandardMaterial color="#F7F4EE" roughness={0.3} />
              </mesh>
              <mesh position={[0.055, 0.025, -0.01]} rotation={[0, 0.4, Math.PI / 2]} castShadow={false}>
                <capsuleGeometry args={[0.028, 0.045, 4, 6]} />
                <meshStandardMaterial color="#CA8542" roughness={0.76} />
              </mesh>
            </group>

            {/* Dirty Pickup Tray Props: Stacked Cleared Plates + Terracotta Mug */}
            <group ref={dirtyTrayPropsRef} position={[0.02, -0.21, 0.28]} visible={false}>
              <mesh position={[-0.02, 0.016, 0]} castShadow={false}>
                <cylinderGeometry args={[0.105, 0.085, 0.022, 10]} />
                <meshStandardMaterial color="#D6CFC4" roughness={0.38} />
              </mesh>
              <mesh position={[-0.01, 0.038, 0.01]} castShadow={false}>
                <cylinderGeometry args={[0.095, 0.08, 0.02, 10]} />
                <meshStandardMaterial color="#CFC8BC" roughness={0.4} />
              </mesh>
              <mesh position={[0.07, 0.042, -0.02]} castShadow={false}>
                <cylinderGeometry args={[0.035, 0.031, 0.078, 8]} />
                <meshStandardMaterial color="#D47B52" roughness={0.35} />
              </mesh>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Main ArticulatedCharacters Orchestrator (read-only subscription to useFloorStore)
// ---------------------------------------------------------------------------
export default function ArticulatedCharacters({
  station,
  hiddenDirtyTableIdsRef,
}: {
  station: number;
  hiddenDirtyTableIdsRef: React.MutableRefObject<Set<string>>;
}) {
  const tables = useFloorStore((s) => s.tables);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const activeDispatches = useFloorStore((s) => s.activeDispatches);

  const geos = useMemo(() => buildCharacterGeometryFactory(), []);
  const peerPositions = useRef<THREE.Vector3[]>([new THREE.Vector3(), new THREE.Vector3()]);

  // Dynamic state mapping for all seated diners (ZERO clock subscription -> 0 idle re-renders/sec!)
  const seatedDiners = useMemo(() => {
    const clockNow = useFloorStore.getState().clock;
    const list: {
      key: string;
      x: number;
      z: number;
      facingY: number;
      display: DisplayStatus;
      tableIndex: number;
      seatIndex: number;
    }[] = [];

    tables.slice(0, 8).forEach((t: TableState, idx: number) => {
      const display = getDisplayStatus(t, clockNow, settings, queueDepth);
      if (display === "AVAILABLE" || display === "DIRTY") return;

      const slots = getChairSlotsForTable(t.id);
      const count = display === "LOW_YIELD" ? 1 : Math.min(2, Math.max(1, t.guests || 2));

      for (let s = 0; s < count; s++) {
        const slot = slots[s];
        const dirZ = slot.slotIndex === 0 ? -1 : 1;
        list.push({
          key: `${t.id}-${s}`,
          x: slot.baseX,
          z: slot.baseZ + dirZ * 0.03,
          facingY: slot.facingY,
          display,
          tableIndex: idx,
          seatIndex: s,
        });
      }
    });
    return list;
  }, [tables, settings, queueDepth]);

  const clockNow = useFloorStore.getState().clock;
  const latestDispatch = activeDispatches[activeDispatches.length - 1];
  const dirtyTable = tables.find((t) => t.status === "DIRTY");
  const urgentTable = tables.find((t) => t.status === "URGENT");
  const lowYieldTable = tables.find(
    (t) => getDisplayStatus(t, clockNow, settings, queueDepth) === "LOW_YIELD",
  );

  // Waiter 0 services DIRTY tables (empty outbound -> dirty pickup inbound) or URGENT tables
  const waiter0Target = dirtyTable?.id ?? urgentTable?.id ?? "T5";
  const waiter0Table = tables.find((t) => t.id === waiter0Target);
  const waiter0IsDirty = waiter0Table?.status === "DIRTY";

  // Waiter 1 executes HITL dispatches (e.g., Soft Upsell to Meja 2) or patrols low-yield/serving tables
  const waiter1Target = latestDispatch?.tableId ?? lowYieldTable?.id ?? "T2";
  const waiter1Table = tables.find((t) => t.id === waiter1Target);
  const waiter1IsDirty = latestDispatch?.kind === "clean" || waiter1Table?.status === "DIRTY";
  const waiter1Seq = activeDispatches.length;

  const queueGuests = Math.max(2, Math.min(queueDepth, 4));
  const showTerracottaPaths = station === 3 || station === 4 || activeDispatches.length > 0;

  return (
    <group>
      {/* Seated Diners dynamically bound to every table's store state */}
      {seatedDiners.map((d) => (
        <SeatedDiner
          key={d.key}
          x={d.x}
          z={d.z}
          facingY={d.facingY}
          display={d.display}
          tableIndex={d.tableIndex}
          seatIndex={d.seatIndex}
          geos={geos}
        />
      ))}

      {/* Collision-Free Aisle-Navigating Waiters with Contextual Tray Props */}
      <ArticulatedWaiter
        waiterIndex={0}
        targetTableId={waiter0Target}
        isDirtyPickup={waiter0IsDirty}
        dispatchSeq={0}
        laneOffset={0.26}
        showPath={showTerracottaPaths}
        peerPositions={peerPositions}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
        geos={geos}
      />
      <ArticulatedWaiter
        waiterIndex={1}
        targetTableId={waiter1Target}
        isDirtyPickup={waiter1IsDirty}
        dispatchSeq={waiter1Seq}
        laneOffset={-0.26}
        showPath={showTerracottaPaths}
        peerPositions={peerPositions}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
        geos={geos}
      />

      {/* Grounded Cashier / Manager behind the POS Counter (y = 0.00, ±60° clamped head, HITL tap trigger) */}
      <CashierCharacter geos={geos} />

      {/* Barista behind the espresso pass (feet on y = 0.00) */}
      <StandingPerson
        position={[2.95, 0, -4.92]}
        rotationY={0}
        seed={11}
        role="barista"
        geos={geos}
      />

      {/* Exterior Waiting Queue Guests standing outside the glass storefront */}
      {Array.from({ length: queueGuests }).map((_, i) => (
        <StandingPerson
          key={i}
          position={[-2.1 + i * 0.72, -0.02, 5.52 + (i % 2) * 0.14]}
          rotationY={Math.PI + (i % 2 === 0 ? 0.18 : -0.14)}
          seed={20 + i}
          role="queue"
          geos={geos}
        />
      ))}
    </group>
  );
}
