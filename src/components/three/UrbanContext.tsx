"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

/**
 * Surrounding neighborhood context for the 3D Architectural Tour:
 * - Corner street intersection (East–West main avenue + North–South side street)
 * - Raised sidewalks, zebra crosswalks, stop bars, and dashed lane markings
 * - Minimalist sunlit architectural context buildings & misty background skyline
 * - Pocket parklet with benches, street lamps, and additional boulevard trees
 * - Gently cruising low-poly architectural-model vehicles
 *
 * Every repeating group is instanced so the whole neighborhood adds ~14 draw calls
 * and stays clear of all 6 station camera sightlines.
 */

interface BuildingSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: string;
  /** Optional warm accent band (terracotta / oak) near the street-facing ground floor */
  accent?: string;
  /** Optional rooftop penthouse/mechanical volume */
  penthouse?: boolean;
  /** Which faces get architectural window bands */
  windows?: ("south" | "east")[];
}

const BUILDINGS: BuildingSpec[] = [
  // North block (behind the café, z <= -12.0) — frames Stations 0–5
  { x: -16.5, z: -15.6, w: 9.2, d: 7.4, h: 8.2, color: "#E8E2D8", accent: "#D4A373", penthouse: true, windows: ["south", "east"] },
  { x: -4.2, z: -16.2, w: 10.0, d: 7.6, h: 6.0, color: "#EDE9E1", accent: "#CFA273", windows: ["south"] },
  { x: 5.4, z: -17.2, w: 7.2, d: 8.2, h: 10.4, color: "#DFDBD2", penthouse: true, windows: ["south", "east"] },

  // North-East & East block (across the east side street, x >= 22)
  { x: 23.2, z: -14.8, w: 9.0, d: 9.6, h: 7.6, color: "#EAE5DC", accent: "#EA580C", windows: ["south"] },
  { x: 23.6, z: -2.0, w: 8.6, d: 9.4, h: 5.4, color: "#E4DFD5", accent: "#D4A373", windows: ["south"] },

  // West block (left of the café, x <= -16 — safely behind Stations 2 & 4 cameras)
  { x: -17.2, z: 0.4, w: 8.2, d: 11.2, h: 4.8, color: "#EFECE4", accent: "#EA580C", windows: ["south", "east"] },
  { x: -27.2, z: -5.8, w: 8.6, d: 10.2, h: 9.0, color: "#E1DCD3", penthouse: true, windows: ["south", "east"] },
  { x: -27.5, z: 3.4, w: 7.8, d: 6.4, h: 5.8, color: "#EAE5DC", windows: ["south"] },

  // South-West low corner shop across the main avenue (well left of Station 0/5 camera ray)
  { x: -19.8, z: 22.8, w: 10.2, d: 7.2, h: 4.5, color: "#EAE6DE", accent: "#7EA89A", windows: ["east"] },

  // Distant background skyline silhouettes fading softly into the #F5F3EE fog
  { x: -24.0, z: -28.0, w: 10.0, d: 8.5, h: 13.5, color: "#E5E1D9", penthouse: true },
  { x: -10.5, z: -29.5, w: 11.5, d: 9.0, h: 11.8, color: "#E8E4DC" },
  { x: 3.5, z: -30.5, w: 10.5, d: 8.8, h: 14.8, color: "#E2DED6", penthouse: true },
  { x: 18.0, z: -28.5, w: 11.0, d: 9.0, h: 12.2, color: "#E7E3DB" },
  { x: -37.5, z: -15.5, w: 9.5, d: 11.0, h: 12.6, color: "#E4E0D8" },
];

const EXTRA_TREES: { pos: [number, number, number]; scale: number; seed: number }[] = [
  // Sidewalk boulevard trees along the south parklet
  { pos: [-8.5, -0.1, 19.6], scale: 1.05, seed: 11 },
  { pos: [-3.2, -0.1, 21.4], scale: 1.2, seed: 12 },
  { pos: [2.4, -0.1, 19.9], scale: 0.96, seed: 13 },
  { pos: [-11.8, -0.1, 23.2], scale: 1.12, seed: 14 },
  // West walkway & north alley greenery
  { pos: [-11.3, -0.1, 5.2], scale: 0.92, seed: 15 },
  { pos: [-11.4, -0.1, -4.6], scale: 1.04, seed: 16 },
  { pos: [-2.0, -0.1, -9.8], scale: 0.88, seed: 17 },
  { pos: [6.4, -0.1, -9.6], scale: 0.98, seed: 18 },
  // East sidewalk across the side street
  { pos: [18.4, -0.1, 3.6], scale: 1.08, seed: 19 },
  { pos: [18.4, -0.1, -7.8], scale: 1.0, seed: 20 },
  { pos: [18.6, -0.1, -18.5], scale: 1.15, seed: 21 },
];

const TREE_CANOPY_OFFSETS: [number, number, number, number][] = [
  [0, 2.05, 0, 0.68],
  [0.44, 1.82, 0.22, 0.5],
  [-0.42, 1.86, 0.16, 0.48],
  [0.12, 1.9, -0.44, 0.52],
  [-0.18, 2.48, -0.06, 0.45],
];

const STREETLIGHTS: { x: number; z: number; rotY: number }[] = [
  // Along café front curb at the corners (cleanly framing storefront & patio)
  { x: -8.6, z: 8.55, rotY: 0 },
  { x: 8.95, z: 8.55, rotY: 0 },
  // Across the main avenue along the parklet curb
  { x: -12.5, z: 16.85, rotY: Math.PI },
  { x: -1.0, z: 16.85, rotY: Math.PI },
  // Along east side street
  { x: 9.6, z: -6.2, rotY: Math.PI / 2 },
  { x: 17.65, z: -10.5, rotY: -Math.PI / 2 },
  { x: 17.65, z: 2.2, rotY: -Math.PI / 2 },
];

const BENCHES: { x: number; z: number; rotY: number }[] = [
  { x: -6.0, z: 19.2, rotY: Math.PI },
  { x: -0.4, z: 19.2, rotY: Math.PI },
  { x: -11.4, z: 1.2, rotY: Math.PI / 2 },
];

interface CarSpec {
  axis: "x" | "z";
  lane: number;
  dir: 1 | -1;
  speed: number;
  phase: number;
  color: string;
}

const CARS: CarSpec[] = [
  // East–West main avenue (z = 10.7 westbound, z = 14.5 eastbound)
  { axis: "x", lane: 14.4, dir: 1, speed: 5.2, phase: 0.12, color: "#F4F1EA" },
  { axis: "x", lane: 14.4, dir: 1, speed: 5.2, phase: 0.62, color: "#7B8A84" },
  { axis: "x", lane: 10.8, dir: -1, speed: 4.8, phase: 0.34, color: "#D97B52" },
  // North–South side street (x = 11.9 southbound, x = 15.3 northbound)
  { axis: "z", lane: 15.3, dir: -1, speed: 4.6, phase: 0.18, color: "#4B5058" },
  { axis: "z", lane: 11.9, dir: 1, speed: 4.4, phase: 0.72, color: "#E6D9C7" },
];

// ---------------------------------------------------------------------------
// Instanced Architectural Context Buildings (bodies, parapets, accents, windows)
// ---------------------------------------------------------------------------
function ContextBuildings() {
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const parapetRef = useRef<THREE.InstancedMesh>(null);
  const penthouseRef = useRef<THREE.InstancedMesh>(null);
  const accentRef = useRef<THREE.InstancedMesh>(null);
  const windowRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const penthouses = useMemo(() => BUILDINGS.filter((b) => b.penthouse), []);
  const accents = useMemo(() => BUILDINGS.filter((b) => b.accent), []);

  const windowQuads = useMemo(() => {
    const quads: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    for (const b of BUILDINGS) {
      if (!b.windows?.length) continue;
      const floors = Math.max(1, Math.floor((b.h - 1.4) / 2.6));
      for (let f = 0; f < floors; f++) {
        const y = 2.0 + f * 2.55;
        if (y + 0.7 > b.h - 0.4) break;
        if (b.windows.includes("south")) {
          const cols = Math.max(2, Math.floor(b.w / 2.4));
          const span = b.w - 1.4;
          for (let c = 0; c < cols; c++) {
            const wx = b.x - span / 2 + ((c + 0.5) / cols) * span;
            quads.push({ x: wx, y, z: b.z + b.d / 2 + 0.03, sx: (span / cols) * 0.62, sy: 1.15, sz: 0.05 });
          }
        }
        if (b.windows.includes("east")) {
          const cols = Math.max(2, Math.floor(b.d / 2.4));
          const span = b.d - 1.4;
          for (let c = 0; c < cols; c++) {
            const wz = b.z - span / 2 + ((c + 0.5) / cols) * span;
            quads.push({ x: b.x + b.w / 2 + 0.03, y, z: wz, sx: 0.05, sy: 1.15, sz: (span / cols) * 0.62 });
          }
        }
      }
    }
    return quads;
  }, []);

  useEffect(() => {
    if (bodyRef.current) {
      const col = new THREE.Color();
      BUILDINGS.forEach((b, i) => {
        dummy.position.set(b.x, b.h / 2 - 0.18, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        bodyRef.current!.setMatrixAt(i, dummy.matrix);
        bodyRef.current!.setColorAt(i, col.set(b.color));
      });
      bodyRef.current.instanceMatrix.needsUpdate = true;
      if (bodyRef.current.instanceColor) bodyRef.current.instanceColor.needsUpdate = true;
    }

    if (parapetRef.current) {
      BUILDINGS.forEach((b, i) => {
        dummy.position.set(b.x, b.h - 0.06, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w + 0.16, 0.24, b.d + 0.16);
        dummy.updateMatrix();
        parapetRef.current!.setMatrixAt(i, dummy.matrix);
      });
      parapetRef.current.instanceMatrix.needsUpdate = true;
    }

    if (penthouseRef.current) {
      penthouses.forEach((b, i) => {
        dummy.position.set(b.x - b.w * 0.14, b.h + 0.62, b.z - b.d * 0.12);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w * 0.42, 1.3, b.d * 0.42);
        dummy.updateMatrix();
        penthouseRef.current!.setMatrixAt(i, dummy.matrix);
      });
      penthouseRef.current.instanceMatrix.needsUpdate = true;
    }

    if (accentRef.current) {
      const col = new THREE.Color();
      accents.forEach((b, i) => {
        dummy.position.set(b.x, 3.05, b.z + b.d / 2 + 0.22);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w * 0.78, 0.14, 0.55);
        dummy.updateMatrix();
        accentRef.current!.setMatrixAt(i, dummy.matrix);
        accentRef.current!.setColorAt(i, col.set(b.accent!));
      });
      accentRef.current.instanceMatrix.needsUpdate = true;
      if (accentRef.current.instanceColor) accentRef.current.instanceColor.needsUpdate = true;
    }

    if (windowRef.current) {
      windowQuads.forEach((q, i) => {
        dummy.position.set(q.x, q.y, q.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(q.sx, q.sy, q.sz);
        dummy.updateMatrix();
        windowRef.current!.setMatrixAt(i, dummy.matrix);
      });
      windowRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [dummy, penthouses, accents, windowQuads]);

  return (
    <group>
      <instancedMesh ref={bodyRef} args={[undefined, undefined, BUILDINGS.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={parapetRef} args={[undefined, undefined, BUILDINGS.length]} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#D5CFC5" roughness={0.88} />
      </instancedMesh>
      {penthouses.length > 0 && (
        <instancedMesh ref={penthouseRef} args={[undefined, undefined, penthouses.length]} castShadow={false}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#DAD4CA" roughness={0.9} />
        </instancedMesh>
      )}
      {accents.length > 0 && (
        <instancedMesh ref={accentRef} args={[undefined, undefined, accents.length]} castShadow={false}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#FFFFFF" roughness={0.62} />
        </instancedMesh>
      )}
      {windowQuads.length > 0 && (
        <instancedMesh ref={windowRef} args={[undefined, undefined, windowQuads.length]} castShadow={false}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#6A7782" roughness={0.24} metalness={0.28} />
        </instancedMesh>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Road Markings (dashed center lines + corner zebra crosswalks)
// ---------------------------------------------------------------------------
function RoadMarkings() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const marks = useMemo(() => {
    const out: { x: number; z: number; sx: number; sz: number }[] = [];

    // Main East–West avenue dashed center line (skipping intersection x in [9.2, 18.0])
    for (let x = -44; x <= 44; x += 4.2) {
      if (x > 8.6 && x < 18.6) continue;
      out.push({ x, z: 12.6, sx: 2.1, sz: 0.14 });
    }

    // East North–South side street dashed center line (skipping intersection z in [8.0, 17.2])
    for (let z = -44; z <= 44; z += 4.2) {
      if (z > 7.4 && z < 17.8) continue;
      out.push({ x: 13.6, z, sx: 0.14, sz: 2.1 });
    }

    // Zebra crosswalk across Main Avenue right beside the café corner (x = 8.4)
    for (let i = 0; i < 7; i++) {
      out.push({ x: 8.5, z: 9.45 + i * 1.05, sx: 1.8, sz: 0.46 });
    }

    // Zebra crosswalk across East Side Street right beside the café corner (z = 7.4)
    for (let i = 0; i < 6; i++) {
      out.push({ x: 10.85 + i * 1.1, z: 7.4, sx: 0.46, sz: 1.8 });
    }

    // Subtle stop lines
    out.push({ x: 6.7, z: 14.5, sx: 0.24, sz: 3.3 });
    out.push({ x: 11.9, z: 5.7, sx: 3.1, sz: 0.24 });

    return out;
  }, []);

  useEffect(() => {
    if (!ref.current) return;
    marks.forEach((m, i) => {
      dummy.position.set(m.x, -0.158, m.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(m.sx, 0.012, m.sz);
      dummy.updateMatrix();
      ref.current!.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  }, [marks, dummy]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, marks.length]} castShadow={false} receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#EFECE5" roughness={0.85} />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Instanced Streetlights, Park Benches & Boulevard Trees
// ---------------------------------------------------------------------------
function StreetFurnitureAndTrees() {
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const armRef = useRef<THREE.InstancedMesh>(null);
  const lampRef = useRef<THREE.InstancedMesh>(null);
  const benchSeatRef = useRef<THREE.InstancedMesh>(null);
  const benchLegRef = useRef<THREE.InstancedMesh>(null);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const canopyTotal = EXTRA_TREES.length * TREE_CANOPY_OFFSETS.length;

  useEffect(() => {
    if (poleRef.current && armRef.current && lampRef.current) {
      STREETLIGHTS.forEach((l, i) => {
        const dx = Math.sin(l.rotY);
        const dz = Math.cos(l.rotY);

        dummy.position.set(l.x, 1.62, l.z);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.x + dx * 0.4, 3.35, l.z + dz * 0.4);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        armRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.x + dx * 0.68, 3.27, l.z + dz * 0.68);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampRef.current!.setMatrixAt(i, dummy.matrix);
      });
      poleRef.current.instanceMatrix.needsUpdate = true;
      armRef.current.instanceMatrix.needsUpdate = true;
      lampRef.current.instanceMatrix.needsUpdate = true;
    }

    if (benchSeatRef.current && benchLegRef.current) {
      let legIdx = 0;
      BENCHES.forEach((b, i) => {
        dummy.position.set(b.x, 0.34, b.z);
        dummy.rotation.set(0, b.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        benchSeatRef.current!.setMatrixAt(i, dummy.matrix);

        for (const side of [-0.62, 0.62]) {
          const lx = b.x + side * Math.cos(b.rotY);
          const lz = b.z - side * Math.sin(b.rotY);
          dummy.position.set(lx, 0.14, lz);
          dummy.rotation.set(0, b.rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          benchLegRef.current!.setMatrixAt(legIdx++, dummy.matrix);
        }
      });
      benchSeatRef.current.instanceMatrix.needsUpdate = true;
      benchLegRef.current.instanceMatrix.needsUpdate = true;
    }

    if (trunkRef.current) {
      EXTRA_TREES.forEach(({ pos, scale }, idx) => {
        dummy.position.set(pos[0], pos[1] + 0.9 * scale, pos[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        trunkRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      trunkRef.current.instanceMatrix.needsUpdate = true;
    }

    if (foliageRef.current) {
      const palette = [
        new THREE.Color("#7EA89A"),
        new THREE.Color("#6D9789"),
        new THREE.Color("#8DB4A6"),
        new THREE.Color("#759F91"),
      ];
      let idx = 0;
      for (let ti = 0; ti < EXTRA_TREES.length; ti++) {
        const { pos, scale, seed } = EXTRA_TREES[ti];
        for (let ci = 0; ci < TREE_CANOPY_OFFSETS.length; ci++) {
          const [ox, oy, oz, rad] = TREE_CANOPY_OFFSETS[ci];
          dummy.position.set(pos[0] + ox * scale, pos[1] + oy * scale, pos[2] + oz * scale);
          dummy.rotation.set(seed * 0.4 + ci, ci * 0.9, seed * 0.2);
          dummy.scale.setScalar(rad * scale);
          dummy.updateMatrix();
          foliageRef.current.setMatrixAt(idx, dummy.matrix);
          foliageRef.current.setColorAt(idx, palette[(ti + ci) % palette.length]);
          idx++;
        }
      }
      foliageRef.current.instanceMatrix.needsUpdate = true;
      if (foliageRef.current.instanceColor) foliageRef.current.instanceColor.needsUpdate = true;
    }
  }, [dummy]);

  return (
    <group>
      {/* Streetlights */}
      <instancedMesh ref={poleRef} args={[undefined, undefined, STREETLIGHTS.length]} castShadow={false}>
        <cylinderGeometry args={[0.04, 0.058, 3.55, 6]} />
        <meshStandardMaterial color="#3A3A40" metalness={0.55} roughness={0.4} />
      </instancedMesh>
      <instancedMesh ref={armRef} args={[undefined, undefined, STREETLIGHTS.length]} castShadow={false}>
        <boxGeometry args={[0.06, 0.06, 0.92]} />
        <meshStandardMaterial color="#3A3A40" metalness={0.55} roughness={0.4} />
      </instancedMesh>
      <instancedMesh ref={lampRef} args={[undefined, undefined, STREETLIGHTS.length]} castShadow={false}>
        <boxGeometry args={[0.18, 0.07, 0.34]} />
        <meshStandardMaterial color="#FFF6E0" emissive="#FFD58A" emissiveIntensity={1.1} roughness={0.3} />
      </instancedMesh>

      {/* Parklet & walkway benches */}
      <instancedMesh ref={benchSeatRef} args={[undefined, undefined, BENCHES.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1.6, 0.08, 0.44]} />
        <meshStandardMaterial color="#CFA273" roughness={0.76} />
      </instancedMesh>
      <instancedMesh ref={benchLegRef} args={[undefined, undefined, BENCHES.length * 2]} castShadow={false}>
        <boxGeometry args={[0.08, 0.44, 0.38]} />
        <meshStandardMaterial color="#35353A" roughness={0.5} />
      </instancedMesh>

      {/* Boulevard & parklet trees */}
      <instancedMesh ref={trunkRef} args={[undefined, undefined, EXTRA_TREES.length]} castShadow={false}>
        <cylinderGeometry args={[0.07, 0.14, 1.8, 7]} />
        <meshStandardMaterial color="#9E7654" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={foliageRef} args={[undefined, undefined, canopyTotal]} castShadow={false}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Gently Cruising Miniature Architectural Vehicles (3 instanced draw calls)
// ---------------------------------------------------------------------------
function StreetTraffic() {
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const cabinRef = useRef<THREE.InstancedMesh>(null);
  const wheelRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const span = 88;
  const half = span / 2;

  useEffect(() => {
    if (!bodyRef.current) return;
    const col = new THREE.Color();
    CARS.forEach((c, i) => {
      bodyRef.current!.setColorAt(i, col.set(c.color));
    });
    if (bodyRef.current.instanceColor) bodyRef.current.instanceColor.needsUpdate = true;
  }, []);

  useFrame((state) => {
    if (!bodyRef.current || !cabinRef.current || !wheelRef.current) return;
    const t = state.clock.elapsedTime;
    const wheelOffsets: [number, number][] = [
      [-0.78, -0.58],
      [0.78, -0.58],
      [-0.78, 0.58],
      [0.78, 0.58],
    ];

    let wIdx = 0;
    for (let i = 0; i < CARS.length; i++) {
      const c = CARS[i];
      const raw = ((t * c.speed) / span + c.phase) % 1;
      const travel = c.dir > 0 ? -half + raw * span : half - raw * span;
      const x = c.axis === "x" ? travel : c.lane;
      const z = c.axis === "z" ? travel : c.lane;
      const rotY = c.axis === "x" ? (c.dir > 0 ? 0 : Math.PI) : c.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);

      // Lower chassis
      dummy.position.set(x, 0.24, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(2.55, 0.52, 1.24);
      dummy.updateMatrix();
      bodyRef.current.setMatrixAt(i, dummy.matrix);

      // Cabin greenhouse (slightly shifted back)
      dummy.position.set(x - cos * 0.14, 0.66, z + sin * 0.14);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1.32, 0.42, 1.06);
      dummy.updateMatrix();
      cabinRef.current.setMatrixAt(i, dummy.matrix);

      // 4 wheels
      for (const [wx, wz] of wheelOffsets) {
        const gx = x + wx * cos + wz * sin;
        const gz = z - wx * sin + wz * cos;
        dummy.position.set(gx, 0.04, gz);
        dummy.rotation.set(Math.PI / 2, 0, -rotY);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wheelRef.current.setMatrixAt(wIdx++, dummy.matrix);
      }
    }

    bodyRef.current.instanceMatrix.needsUpdate = true;
    cabinRef.current.instanceMatrix.needsUpdate = true;
    wheelRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={bodyRef} args={[undefined, undefined, CARS.length]} frustumCulled={false} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.48} metalness={0.12} />
      </instancedMesh>
      <instancedMesh ref={cabinRef} args={[undefined, undefined, CARS.length]} frustumCulled={false} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#3C434C" roughness={0.22} metalness={0.35} />
      </instancedMesh>
      <instancedMesh ref={wheelRef} args={[undefined, undefined, CARS.length * 4]} frustumCulled={false} castShadow={false}>
        <cylinderGeometry args={[0.21, 0.21, 0.14, 8]} />
        <meshStandardMaterial color="#27272A" roughness={0.82} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Main UrbanContext Export
// ---------------------------------------------------------------------------
export default function UrbanContext() {
  return (
    <group>
      {/* Main East–West Avenue (in front of the café storefront) */}
      <mesh position={[0, -0.172, 12.6]} receiveShadow>
        <boxGeometry args={[110, 0.02, 7.6]} />
        <meshStandardMaterial color="#5D6068" roughness={0.94} />
      </mesh>

      {/* East North–South Side Street forming a 4-way corner intersection */}
      <mesh position={[13.6, -0.17, 0]} receiveShadow>
        <boxGeometry args={[7.2, 0.02, 110]} />
        <meshStandardMaterial color="#5D6068" roughness={0.94} />
      </mesh>

      {/* East patio architectural curb facing the side street */}
      <mesh position={[9.48, -0.15, 0.4]} receiveShadow>
        <boxGeometry args={[0.2, 0.09, 16.6]} />
        <meshStandardMaterial color="#D6D3CB" roughness={0.9} />
      </mesh>

      {/* Raised Sidewalks framing the corner & neighboring blocks */}
      {/* South sidewalk across the main avenue */}
      <mesh position={[-8, -0.13, 17.6]} receiveShadow>
        <boxGeometry args={[92, 0.1, 2.4]} />
        <meshStandardMaterial color="#E5E1D9" roughness={0.9} />
      </mesh>
      {/* West extension of the café's front sidewalk */}
      <mesh position={[-28.5, -0.13, 7.5]} receiveShadow>
        <boxGeometry args={[38.2, 0.1, 2.6]} />
        <meshStandardMaterial color="#E5E1D9" roughness={0.9} />
      </mesh>
      {/* East sidewalk across the side street (north side) */}
      <mesh position={[23.2, -0.13, -10.0]} receiveShadow>
        <boxGeometry args={[12.0, 0.1, 37.6]} />
        <meshStandardMaterial color="#E5E1D9" roughness={0.9} />
      </mesh>
      {/* Subtle rear service lane & west pedestrian lane */}
      <mesh position={[-4.5, -0.162, -9.8]} receiveShadow>
        <boxGeometry args={[34, 0.03, 3.8]} />
        <meshStandardMaterial color="#DFDAD0" roughness={0.92} />
      </mesh>
      <mesh position={[-11.3, -0.162, -0.5]} receiveShadow>
        <boxGeometry args={[3.6, 0.03, 17.0]} />
        <meshStandardMaterial color="#DFDAD0" roughness={0.92} />
      </mesh>

      {/* South-side Pocket Parklet lawn strip */}
      <mesh position={[-3.5, -0.145, 22.8]} receiveShadow>
        <boxGeometry args={[18.5, 0.07, 8.0]} />
        <meshStandardMaterial color="#C8D6CB" roughness={0.94} />
      </mesh>

      {/* Crisp road lane dashes & corner zebra crosswalks */}
      <RoadMarkings />

      {/* Minimalist sunlit neighborhood buildings & skyline */}
      <ContextBuildings />

      {/* Streetlights, benches, and boulevard/parklet trees */}
      <StreetFurnitureAndTrees />

      {/* Gently cruising miniature vehicles */}
      <StreetTraffic />
    </group>
  );
}
