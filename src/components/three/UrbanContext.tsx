"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

/**
 * Surrounding neighborhood context for the 3D Architectural Tour:
 * - Seamless horizon plane, roads, sidewalks, crosswalks, curbs, and pocket parklet
 * - Minimalist sunlit architectural context buildings & misty background skyline
 * - Street lamps, park benches, boulevard trees, and gently cruising vehicles
 *
 * Strictly batched into 6 InstancedMeshes total (zero castShadow) to stay well
 * under the 70 draw-call scene budget.
 */

interface BoxItem {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY?: number;
  color: string;
}

interface BuildingSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: string;
  accent?: string;
  penthouse?: boolean;
  windows?: ("south" | "east")[];
}

const BUILDINGS: BuildingSpec[] = [
  { x: -16.5, z: -15.6, w: 9.2, d: 7.4, h: 8.2, color: "#E8E2D8", accent: "#D4A373", penthouse: true, windows: ["south", "east"] },
  { x: -4.2, z: -16.2, w: 10.0, d: 7.6, h: 6.0, color: "#EDE9E1", accent: "#CFA273", windows: ["south"] },
  { x: 5.4, z: -17.2, w: 7.2, d: 8.2, h: 10.4, color: "#DFDBD2", penthouse: true, windows: ["south", "east"] },
  { x: 23.2, z: -14.8, w: 9.0, d: 9.6, h: 7.6, color: "#EAE5DC", accent: "#EA580C", windows: ["south"] },
  { x: 23.6, z: -2.0, w: 8.6, d: 9.4, h: 5.4, color: "#E4DFD5", accent: "#D4A373", windows: ["south"] },
  { x: -17.2, z: 0.4, w: 8.2, d: 11.2, h: 4.8, color: "#EFECE4", accent: "#EA580C", windows: ["south", "east"] },
  { x: -27.2, z: -5.8, w: 8.6, d: 10.2, h: 9.0, color: "#E1DCD3", penthouse: true, windows: ["south", "east"] },
  { x: -27.5, z: 3.4, w: 7.8, d: 6.4, h: 5.8, color: "#EAE5DC", windows: ["south"] },
  { x: -19.8, z: 22.8, w: 10.2, d: 7.2, h: 4.5, color: "#EAE6DE", accent: "#7EA89A", windows: ["east"] },
  { x: -24.0, z: -28.0, w: 10.0, d: 8.5, h: 13.5, color: "#E5E1D9", penthouse: true },
  { x: -10.5, z: -29.5, w: 11.5, d: 9.0, h: 11.8, color: "#E8E4DC" },
  { x: 3.5, z: -30.5, w: 10.5, d: 8.8, h: 14.8, color: "#E2DED6", penthouse: true },
  { x: 18.0, z: -28.5, w: 11.0, d: 9.0, h: 12.2, color: "#E7E3DB" },
  { x: -37.5, z: -15.5, w: 9.5, d: 11.0, h: 12.6, color: "#E4E0D8" },
];

const EXTRA_TREES: { pos: [number, number, number]; scale: number; seed: number }[] = [
  { pos: [-8.5, -0.1, 19.6], scale: 1.05, seed: 11 },
  { pos: [-3.2, -0.1, 21.4], scale: 1.2, seed: 12 },
  { pos: [2.4, -0.1, 19.9], scale: 0.96, seed: 13 },
  { pos: [-11.8, -0.1, 23.2], scale: 1.12, seed: 14 },
  { pos: [-11.3, -0.1, 5.2], scale: 0.92, seed: 15 },
  { pos: [-11.4, -0.1, -4.6], scale: 1.04, seed: 16 },
  { pos: [-2.0, -0.1, -9.8], scale: 0.88, seed: 17 },
  { pos: [6.4, -0.1, -9.6], scale: 0.98, seed: 18 },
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
  { x: -8.6, z: 8.55, rotY: 0 },
  { x: 8.95, z: 8.55, rotY: 0 },
  { x: -12.5, z: 16.85, rotY: Math.PI },
  { x: -1.0, z: 16.85, rotY: Math.PI },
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
  { axis: "x", lane: 14.4, dir: 1, speed: 5.2, phase: 0.12, color: "#F4F1EA" },
  { axis: "x", lane: 14.4, dir: 1, speed: 5.2, phase: 0.62, color: "#7B8A84" },
  { axis: "x", lane: 10.8, dir: -1, speed: 4.8, phase: 0.34, color: "#D97B52" },
  { axis: "z", lane: 15.3, dir: -1, speed: 4.6, phase: 0.18, color: "#4B5058" },
  { axis: "z", lane: 11.9, dir: 1, speed: 4.4, phase: 0.72, color: "#E6D9C7" },
];

function buildStaticUrbanData() {
  const matteBoxes: BoxItem[] = [
    // Horizon base plane + front patio curb
    { x: 0, y: -0.19, z: 0, sx: 150, sy: 0.02, sz: 150, color: "#F5F3EE" },
    { x: 0, y: -0.16, z: 8.65, sx: 19.0, sy: 0.08, sz: 0.18, color: "#D6D3CB" },
    // Roads, curbs, sidewalks & pocket parklet
    { x: 0, y: -0.172, z: 12.6, sx: 110, sy: 0.02, sz: 7.6, color: "#5D6068" },
    { x: 13.6, y: -0.17, z: 0, sx: 7.2, sy: 0.02, sz: 110, color: "#5D6068" },
    { x: 9.48, y: -0.15, z: 0.4, sx: 0.2, sy: 0.09, sz: 16.6, color: "#D6D3CB" },
    { x: -8, y: -0.13, z: 17.6, sx: 92, sy: 0.1, sz: 2.4, color: "#E5E1D9" },
    { x: -28.5, y: -0.13, z: 7.5, sx: 38.2, sy: 0.1, sz: 2.6, color: "#E5E1D9" },
    { x: 23.2, y: -0.13, z: -10.0, sx: 12.0, sy: 0.1, sz: 37.6, color: "#E5E1D9" },
    { x: -4.5, y: -0.162, z: -9.8, sx: 34, sy: 0.03, sz: 3.8, color: "#DFDAD0" },
    { x: -11.3, y: -0.162, z: -0.5, sx: 3.6, sy: 0.03, sz: 17.0, color: "#DFDAD0" },
    { x: -3.5, y: -0.145, z: 22.8, sx: 18.5, sy: 0.07, sz: 8.0, color: "#C8D6CB" },
  ];

  // Road markings (center dashes, zebra crosswalks, stop bars)
  for (let x = -44; x <= 44; x += 4.2) {
    if (x > 8.6 && x < 18.6) continue;
    matteBoxes.push({ x, y: -0.158, z: 12.6, sx: 2.1, sy: 0.012, sz: 0.14, color: "#EFECE5" });
  }
  for (let z = -44; z <= 44; z += 4.2) {
    if (z > 7.4 && z < 17.8) continue;
    matteBoxes.push({ x: 13.6, y: -0.158, z, sx: 0.14, sy: 0.012, sz: 2.1, color: "#EFECE5" });
  }
  for (let i = 0; i < 7; i++) {
    matteBoxes.push({ x: 8.5, y: -0.158, z: 9.45 + i * 1.05, sx: 1.8, sy: 0.012, sz: 0.46, color: "#EFECE5" });
  }
  for (let i = 0; i < 6; i++) {
    matteBoxes.push({ x: 10.85 + i * 1.1, y: -0.158, z: 7.4, sx: 0.46, sy: 0.012, sz: 1.8, color: "#EFECE5" });
  }
  matteBoxes.push({ x: 6.7, y: -0.158, z: 14.5, sx: 0.24, sy: 0.012, sz: 3.3, color: "#EFECE5" });
  matteBoxes.push({ x: 11.9, y: -0.158, z: 5.7, sx: 3.1, sy: 0.012, sz: 0.24, color: "#EFECE5" });

  // Buildings (bodies, parapets, penthouses, accents, windows)
  for (const b of BUILDINGS) {
    matteBoxes.push({ x: b.x, y: b.h / 2 - 0.18, z: b.z, sx: b.w, sy: b.h, sz: b.d, color: b.color });
    matteBoxes.push({ x: b.x, y: b.h - 0.06, z: b.z, sx: b.w + 0.16, sy: 0.24, sz: b.d + 0.16, color: "#D5CFC5" });
    if (b.penthouse) {
      matteBoxes.push({ x: b.x - b.w * 0.14, y: b.h + 0.62, z: b.z - b.d * 0.12, sx: b.w * 0.42, sy: 1.3, sz: b.d * 0.42, color: "#DAD4CA" });
    }
    if (b.accent) {
      matteBoxes.push({ x: b.x, y: 3.05, z: b.z + b.d / 2 + 0.22, sx: b.w * 0.78, sy: 0.14, sz: 0.55, color: b.accent });
    }
    if (b.windows?.length) {
      const floors = Math.max(1, Math.floor((b.h - 1.4) / 2.6));
      for (let f = 0; f < floors; f++) {
        const y = 2.0 + f * 2.55;
        if (y + 0.7 > b.h - 0.4) break;
        if (b.windows.includes("south")) {
          const cols = Math.max(2, Math.floor(b.w / 2.4));
          const span = b.w - 1.4;
          for (let c = 0; c < cols; c++) {
            const wx = b.x - span / 2 + ((c + 0.5) / cols) * span;
            matteBoxes.push({ x: wx, y, z: b.z + b.d / 2 + 0.03, sx: (span / cols) * 0.62, sy: 1.15, sz: 0.05, color: "#6A7782" });
          }
        }
        if (b.windows.includes("east")) {
          const cols = Math.max(2, Math.floor(b.d / 2.4));
          const span = b.d - 1.4;
          for (let c = 0; c < cols; c++) {
            const wz = b.z - span / 2 + ((c + 0.5) / cols) * span;
            matteBoxes.push({ x: b.x + b.w / 2 + 0.03, y, z: wz, sx: 0.05, sy: 1.15, sz: (span / cols) * 0.62, color: "#6A7782" });
          }
        }
      }
    }
  }

  // Benches & Streetlight arms + heads
  for (const b of BENCHES) {
    matteBoxes.push({ x: b.x, y: 0.34, z: b.z, sx: 1.6, sy: 0.08, sz: 0.44, rotY: b.rotY, color: "#CFA273" });
    for (const side of [-0.62, 0.62]) {
      const lx = b.x + side * Math.cos(b.rotY);
      const lz = b.z - side * Math.sin(b.rotY);
      matteBoxes.push({ x: lx, y: 0.14, z: lz, sx: 0.08, sy: 0.44, sz: 0.38, rotY: b.rotY, color: "#35353A" });
    }
  }

  const cylItems: { x: number; y: number; z: number; sx: number; sy: number; sz: number; color: string }[] = [];

  for (const l of STREETLIGHTS) {
    const dx = Math.sin(l.rotY);
    const dz = Math.cos(l.rotY);
    matteBoxes.push({ x: l.x + dx * 0.4, y: 3.35, z: l.z + dz * 0.4, sx: 0.06, sy: 0.06, sz: 0.92, rotY: l.rotY, color: "#3A3A40" });
    matteBoxes.push({ x: l.x + dx * 0.68, y: 3.27, z: l.z + dz * 0.68, sx: 0.18, sy: 0.07, sz: 0.34, rotY: l.rotY, color: "#FFF6E0" });
    cylItems.push({ x: l.x, y: 1.62, z: l.z, sx: 0.05, sy: 3.55, sz: 0.05, color: "#3A3A40" });
  }

  for (const { pos, scale } of EXTRA_TREES) {
    cylItems.push({ x: pos[0], y: pos[1] + 0.9 * scale, z: pos[2], sx: 0.11 * scale, sy: 1.8 * scale, sz: 0.11 * scale, color: "#9E7654" });
  }

  // Cafe courtyard tree trunks folded into shared cylinder batch (saves 1 draw call)
  const cafeTrunks: { pos: [number, number, number]; scale: number }[] = [
    { pos: [-7.7, 0, 4.4], scale: 1.1 },
    { pos: [-8.1, 0, -2.6], scale: 0.92 },
    { pos: [7.8, 0, 4.1], scale: 1.15 },
    { pos: [8.0, 0, -3.1], scale: 0.96 },
    { pos: [-7.4, 0, -6.2], scale: 0.85 },
  ];
  for (const { pos, scale } of cafeTrunks) {
    cylItems.push({ x: pos[0], y: pos[1] + 0.9 * scale, z: pos[2], sx: 0.11 * scale, sy: 1.8 * scale, sz: 0.11 * scale, color: "#9E7654" });
  }

  return { matteBoxes, cylItems };
}

/** Build a merged vertex-colored miniature vehicle geometry (cabin + 4 wheels) so traffic takes 2 draw calls total. */
function buildCarCabinAndWheelsGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: string; offset: [number, number, number]; rot?: [number, number, number] }[] = [];
  const cabin = new THREE.BoxGeometry(1.32, 0.42, 1.06);
  parts.push({ geo: cabin, color: "#3C434C", offset: [-0.14, 0.66, 0] });

  const wheel = new THREE.CylinderGeometry(0.21, 0.21, 0.14, 7);
  const wheelOffsets: [number, number][] = [
    [-0.78, -0.58],
    [0.78, -0.58],
    [-0.78, 0.58],
    [0.78, 0.58],
  ];
  for (const [wx, wz] of wheelOffsets) {
    parts.push({ geo: wheel, color: "#27272A", offset: [wx, 0.04, wz], rot: [Math.PI / 2, 0, 0] });
  }

  let totalVerts = 0;
  const prepared = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (p.rot) {
      g.rotateX(p.rot[0]);
      g.rotateY(p.rot[1]);
      g.rotateZ(p.rot[2]);
    }
    g.translate(p.offset[0], p.offset[1], p.offset[2]);
    totalVerts += g.attributes.position.count;
    return { g, color: new THREE.Color(p.color) };
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let cursor = 0;
  for (const { g, color } of prepared) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    positions.set(pos.array as Float32Array, cursor * 3);
    if (norm) normals.set(norm.array as Float32Array, cursor * 3);
    for (let i = 0; i < pos.count; i++) {
      colors[(cursor + i) * 3] = color.r;
      colors[(cursor + i) * 3 + 1] = color.g;
      colors[(cursor + i) * 3 + 2] = color.b;
    }
    cursor += pos.count;
    g.dispose();
  }
  cabin.dispose();
  wheel.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return merged;
}

// ---------------------------------------------------------------------------
// Gently Cruising Miniature Architectural Vehicles (2 instanced draw calls)
// ---------------------------------------------------------------------------
function StreetTraffic() {
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const cabinWheelRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const cabinWheelGeo = useMemo(() => buildCarCabinAndWheelsGeometry(), []);
  const span = 88;
  const half = span / 2;

  useEffect(() => () => cabinWheelGeo.dispose(), [cabinWheelGeo]);

  useEffect(() => {
    if (!bodyRef.current) return;
    const col = new THREE.Color();
    CARS.forEach((c, i) => {
      bodyRef.current!.setColorAt(i, col.set(c.color));
    });
    if (bodyRef.current.instanceColor) bodyRef.current.instanceColor.needsUpdate = true;
  }, []);

  useFrame((state) => {
    if (!bodyRef.current || !cabinWheelRef.current) return;
    const t = state.clock.elapsedTime;

    for (let i = 0; i < CARS.length; i++) {
      const c = CARS[i];
      const raw = ((t * c.speed) / span + c.phase) % 1;
      const travel = c.dir > 0 ? -half + raw * span : half - raw * span;
      const x = c.axis === "x" ? travel : c.lane;
      const z = c.axis === "z" ? travel : c.lane;
      const rotY = c.axis === "x" ? (c.dir > 0 ? 0 : Math.PI) : c.dir > 0 ? -Math.PI / 2 : Math.PI / 2;

      dummy.position.set(x, 0.24, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(2.55, 0.52, 1.24);
      dummy.updateMatrix();
      bodyRef.current.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cabinWheelRef.current.setMatrixAt(i, dummy.matrix);
    }

    bodyRef.current.instanceMatrix.needsUpdate = true;
    cabinWheelRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={bodyRef} args={[undefined, undefined, CARS.length]} frustumCulled={false} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.48} metalness={0.12} />
      </instancedMesh>
      <instancedMesh ref={cabinWheelRef} args={[cabinWheelGeo, undefined, CARS.length]} frustumCulled={false} castShadow={false}>
        <meshStandardMaterial vertexColors roughness={0.5} metalness={0.2} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Main UrbanContext Export (5 InstancedMesh draw calls total, 0 shadow casters)
// ---------------------------------------------------------------------------
export default function UrbanContext() {
  const matteRef = useRef<THREE.InstancedMesh>(null);
  const cylRef = useRef<THREE.InstancedMesh>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const data = useMemo(() => buildStaticUrbanData(), []);
  const canopyTotal = EXTRA_TREES.length * TREE_CANOPY_OFFSETS.length;

  useEffect(() => {
    const col = new THREE.Color();

    if (matteRef.current) {
      data.matteBoxes.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.rotY ?? 0, 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        matteRef.current!.setMatrixAt(i, dummy.matrix);
        matteRef.current!.setColorAt(i, col.set(b.color));
      });
      matteRef.current.instanceMatrix.needsUpdate = true;
      if (matteRef.current.instanceColor) matteRef.current.instanceColor.needsUpdate = true;
    }

    if (cylRef.current) {
      data.cylItems.forEach((c, i) => {
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(c.sx, c.sy, c.sz);
        dummy.updateMatrix();
        cylRef.current!.setMatrixAt(i, dummy.matrix);
        cylRef.current!.setColorAt(i, col.set(c.color));
      });
      cylRef.current.instanceMatrix.needsUpdate = true;
      if (cylRef.current.instanceColor) cylRef.current.instanceColor.needsUpdate = true;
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
  }, [data, dummy]);

  return (
    <group>
      {/* 1. Horizon, roads, sidewalks, crosswalks, buildings, windows, benches & lamps (1 draw call) */}
      <instancedMesh ref={matteRef} args={[undefined, undefined, data.matteBoxes.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.86} />
      </instancedMesh>

      {/* 2. Streetlight poles & boulevard tree trunks (1 draw call) */}
      <instancedMesh ref={cylRef} args={[undefined, undefined, data.cylItems.length]} castShadow={false}>
        <cylinderGeometry args={[0.75, 1.15, 1, 6]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.75} metalness={0.18} />
      </instancedMesh>

      {/* 3. Boulevard & parklet tree canopies (1 draw call) */}
      <instancedMesh ref={foliageRef} args={[undefined, undefined, canopyTotal]} castShadow={false}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
      </instancedMesh>

      {/* 4–5. Gently cruising miniature vehicles (2 draw calls) */}
      <StreetTraffic />
    </group>
  );
}
