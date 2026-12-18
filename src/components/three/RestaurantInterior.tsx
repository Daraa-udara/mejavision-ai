"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus } from "@/lib/status";
import { getRestaurantTextures } from "./textures";
import UrbanContext from "./UrbanContext";
import { CafeExteriorFacade, SculptedCutawayRoof } from "./CafeArchitecture";
import type { DisplayStatus, TableState } from "@/lib/types";

/**
 * Shared 1 unit = 1 meter spatial layout constants.
 * Dining tables T1-T8 and chairs are NEVER moved.
 * Back slatted wall sits at z = -5.29 so the Cashier POS Counter satisfies:
 * - >= 0.90m standing corridor behind counter (-5.29 to -4.35 = 0.94m)
 * - Counter depth = 0.65m (-4.35 to -3.70), width = 2.20m, height = 0.58 * 1.70 = 0.986m
 * - >= 1.00m unobstructed front aisle to Meja 1 / Meja 2 chairs (-3.70 to -2.66 = 1.04m)
 */
export const TABLE_COORDS: Record<string, [number, number]> = {
  T1: [-4.1, -1.75],
  T2: [-1.55, -1.75],
  T3: [-4.1, 1.85],
  T4: [-1.55, 1.85],
  T5: [1.55, -1.75],
  T6: [4.1, -1.75],
  T7: [1.55, 1.85],
  T8: [4.1, 1.85],
};

export const CHARACTER_HEIGHT = 1.7;
export const CASHIER_COUNTER_H = +(0.58 * CHARACTER_HEIGHT).toFixed(3); // 0.986m

export const CASHIER_STATION = {
  x: -2.85,
  z: -4.025, // depth 0.65 -> inner edge -4.35, front edge -3.70
  innerZ: -4.35,
  frontZ: -3.7,
  width: 2.2,
  depth: 0.65,
  height: CASHIER_COUNTER_H,
  /** POS tablet center on top of counter */
  posX: -2.67,
  posZ: -4.11,
  /** Standing cashier position: 0.35m behind inner edge, y = 0.00 */
  cashierX: -2.85,
  cashierZ: -4.7,
} as const;

export const METRIC = {
  FLOOR_Y: 0.0,
  CHAIR_SEAT_Y: 0.45,
  CHAIR_BACK_TOP_Y: 0.85,
  TABLETOP_Y: 0.75,
  TABLETOP_THICKNESS: 0.04,
  TABLE_W: 1.08,
  TABLE_D: 0.96,
  COUNTER_Y: 1.0,
} as const;

export interface ChairSlot {
  tableId: string;
  slotIndex: number;
  baseX: number;
  baseZ: number;
  facingY: number;
}

export function getChairSlotsForTable(tableId: string): ChairSlot[] {
  const [tx, tz] = TABLE_COORDS[tableId] ?? [0, 0];
  return [
    { tableId, slotIndex: 0, baseX: tx, baseZ: tz - 0.66, facingY: 0 },
    { tableId, slotIndex: 1, baseX: tx, baseZ: tz + 0.66, facingY: Math.PI },
  ];
}

// ---------------------------------------------------------------------------
// Low-Poly Crisp Beveled Tabletop Geometry (~140 tris, shared across 8 instanced tables)
// ---------------------------------------------------------------------------
function createBeveledTabletopGeometry(): THREE.ExtrudeGeometry {
  const w = METRIC.TABLE_W;
  const d = METRIC.TABLE_D;
  const r = 0.045;
  const hw = w / 2;
  const hd = d / 2;

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: METRIC.TABLETOP_THICKNESS - 0.012,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 1,
    curveSegments: 3,
  });
  // Lay flat in XZ plane with top surface strictly at y = +0.02 (center at y = 0)
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

// ---------------------------------------------------------------------------
// Procedural Curved Tableware Geometries (LatheGeometry + Half-Torus Handle)
// ---------------------------------------------------------------------------
function createPlateGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.085, 0.0),
    new THREE.Vector2(0.115, 0.011),
    new THREE.Vector2(0.132, 0.018),
    new THREE.Vector2(0.128, 0.022),
    new THREE.Vector2(0.082, 0.007),
    new THREE.Vector2(0.0, 0.006),
  ];
  return new THREE.LatheGeometry(pts, 12);
}

function createBowlGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.085, 0.025),
    new THREE.Vector2(0.095, 0.056),
    new THREE.Vector2(0.088, 0.058),
    new THREE.Vector2(0.075, 0.024),
    new THREE.Vector2(0.0, 0.01),
  ];
  return new THREE.LatheGeometry(pts, 10);
}

function createMugBodyGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.036, 0.0),
    new THREE.Vector2(0.042, 0.014),
    new THREE.Vector2(0.044, 0.092),
    new THREE.Vector2(0.038, 0.092),
    new THREE.Vector2(0.036, 0.012),
    new THREE.Vector2(0.0, 0.012),
  ];
  return new THREE.LatheGeometry(pts, 10);
}

function createGlassGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.028, 0.0),
    new THREE.Vector2(0.035, 0.115),
    new THREE.Vector2(0.032, 0.115),
    new THREE.Vector2(0.025, 0.012),
    new THREE.Vector2(0.0, 0.012),
  ];
  return new THREE.LatheGeometry(pts, 9);
}

/** Merge multiple BufferGeometries with per-part vertex colors into 1 non-indexed BufferGeometry. */
function mergeParts(
  parts: { geo: THREE.BufferGeometry; color: string; offset?: [number, number, number]; rot?: [number, number, number] }[],
): THREE.BufferGeometry {
  let totalVerts = 0;
  const prepared = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (p.rot) {
      g.rotateX(p.rot[0]);
      g.rotateY(p.rot[1]);
      g.rotateZ(p.rot[2]);
    }
    if (p.offset) g.translate(p.offset[0], p.offset[1], p.offset[2]);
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
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return merged;
}

function createTablePedestalGeometry(): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(0.065, 0.11, 0.69, 8);
  const base = new THREE.CylinderGeometry(0.28, 0.32, 0.04, 10);
  const merged = mergeParts([
    { geo: stem, color: "#35312E", offset: [0, 0.365, 0] },
    { geo: base, color: "#272422", offset: [0, 0.02, 0] },
  ]);
  stem.dispose();
  base.dispose();
  return merged;
}

function createPendantBodyGeometry(): THREE.BufferGeometry {
  const cord = new THREE.CylinderGeometry(0.008, 0.008, 1.1, 5);
  const shade = new THREE.ConeGeometry(0.165, 0.18, 10);
  const bulb = new THREE.SphereGeometry(0.055, 7, 6);
  const merged = mergeParts([
    { geo: cord, color: "#18181B", offset: [0, 0.55, 0] },
    { geo: shade, color: "#18181B", offset: [0, 0, 0] },
    { geo: bulb, color: "#FFF3D1", offset: [0, -0.08, 0] },
  ]);
  cord.dispose();
  shade.dispose();
  bulb.dispose();
  return merged;
}

function createChairFrameAndBackGeometry(): THREE.BufferGeometry {
  const leg = new THREE.CylinderGeometry(0.014, 0.012, 1, 5);
  const back = new THREE.BoxGeometry(0.42, 0.22, 0.036);
  const legOffsets: [number, number, number, number][] = [
    [-0.17, -0.17, 0.42, 0.21],
    [0.17, -0.17, 0.42, 0.21],
    [-0.17, 0.17, 0.42, 0.21],
    [0.17, 0.17, 0.42, 0.21],
    [-0.17, -0.19, 0.36, 0.61],
    [0.17, -0.19, 0.36, 0.61],
  ];
  const parts: { geo: THREE.BufferGeometry; color: string; offset?: [number, number, number] }[] = [];
  for (const [lx, lz, h, cy] of legOffsets) {
    const g = leg.clone();
    g.scale(1, h, 1);
    parts.push({ geo: g, color: "#3A3532", offset: [lx, cy, lz] });
  }
  parts.push({ geo: back, color: "#C89B6C", offset: [0, 0.74, -0.2] });
  const merged = mergeParts(parts);
  parts.forEach((p) => p.geo.dispose());
  leg.dispose();
  return merged;
}

function createMugWithHandleGeometry(): THREE.BufferGeometry {
  const body = createMugBodyGeometry();
  const handle = new THREE.TorusGeometry(0.022, 0.006, 5, 9, Math.PI);
  const merged = mergeParts([
    { geo: body, color: "#FFFFFF" },
    { geo: handle, color: "#FFFFFF", offset: [0.041, 0.052, 0], rot: [0, 0, -Math.PI / 2] },
  ]);
  body.dispose();
  handle.dispose();
  return merged;
}

function createLaptopGeometry(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(0.31, 0.014, 0.21);
  const keys = new THREE.BoxGeometry(0.26, 0.003, 0.12);
  const lid = new THREE.BoxGeometry(0.31, 0.21, 0.01);
  const screen = new THREE.PlaneGeometry(0.285, 0.185);
  lid.translate(0, 0.105, 0);
  lid.rotateX(-0.36);
  screen.translate(0, 0.105, -0.006);
  screen.rotateX(-0.36);
  const merged = mergeParts([
    { geo: base, color: "#C9CDD2", offset: [0, 0.008, 0] },
    { geo: keys, color: "#27272A", offset: [0, 0.016, 0.01] },
    { geo: lid, color: "#C9CDD2", offset: [0, 0.014, 0.1] },
    { geo: screen, color: "#C7D2FE", offset: [0, 0.014, 0.1] },
  ]);
  base.dispose();
  keys.dispose();
  lid.dispose();
  screen.dispose();
  return merged;
}

function createPottedPlantGeometry(): THREE.BufferGeometry {
  const pot = new THREE.CylinderGeometry(0.24, 0.18, 0.44, 10);
  const leaf = new THREE.SphereGeometry(1, 5, 4);
  const parts: { geo: THREE.BufferGeometry; color: string; offset?: [number, number, number]; rot?: [number, number, number] }[] = [
    { geo: pot, color: "#EAE5DC", offset: [0, 0.22, 0] },
  ];
  for (let l = 0; l < 7; l++) {
    const angle = (l / 7) * Math.PI * 2;
    const g = leaf.clone();
    g.scale(0.08, 0.26, 0.02);
    parts.push({
      geo: g,
      color: "#679180",
      offset: [Math.cos(angle) * 0.12, 0.58 + (l % 2) * 0.08, Math.sin(angle) * 0.12],
      rot: [0.45, angle, 0],
    });
  }
  const merged = mergeParts(parts);
  parts.forEach((p) => p.geo.dispose());
  leaf.dispose();
  return merged;
}

// ---------------------------------------------------------------------------
// Instanced Beveled White-Oak Dining Tables (2 draw calls total for all 8 tables!)
// ---------------------------------------------------------------------------
function InstancedDiningTables({
  tableStates,
  oakColor,
  oakRoughness,
}: {
  tableStates: { table: TableState; display: DisplayStatus }[];
  oakColor?: THREE.CanvasTexture;
  oakRoughness?: THREE.CanvasTexture;
}) {
  const topGeo = useMemo(() => createBeveledTabletopGeometry(), []);
  const pedestalGeo = useMemo(() => createTablePedestalGeometry(), []);
  useEffect(() => () => {
    topGeo.dispose();
    pedestalGeo.dispose();
  }, [topGeo, pedestalGeo]);

  const topRef = useRef<THREE.InstancedMesh>(null);
  const pedRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const maxCount = 8;

  useEffect(() => {
    if (!topRef.current || !pedRef.current) return;
    const active = tableStates.slice(0, maxCount);
    active.forEach(({ table }, idx) => {
      const [tx, tz] = TABLE_COORDS[table.id] ?? TABLE_COORDS[`T${idx + 1}`] ?? [0, 0];

      dummy.position.set(tx, METRIC.TABLETOP_Y - METRIC.TABLETOP_THICKNESS / 2, tz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      topRef.current!.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tx, 0, tz);
      dummy.updateMatrix();
      pedRef.current!.setMatrixAt(idx, dummy.matrix);
    });
    for (let idx = active.length; idx < maxCount; idx++) {
      topRef.current.setMatrixAt(idx, zeroMatrix);
      pedRef.current.setMatrixAt(idx, zeroMatrix);
    }
    topRef.current.instanceMatrix.needsUpdate = true;
    pedRef.current.instanceMatrix.needsUpdate = true;
  }, [tableStates, dummy, zeroMatrix]);

  return (
    <group>
      <instancedMesh ref={topRef} args={[topGeo, undefined, maxCount]} frustumCulled={false} castShadow receiveShadow>
        <meshStandardMaterial
          map={oakColor}
          roughnessMap={oakRoughness}
          roughness={oakRoughness ? 1.0 : 0.68}
          color={oakColor ? "#FFFFFF" : "#D6B083"}
        />
      </instancedMesh>
      <instancedMesh ref={pedRef} args={[pedestalGeo, undefined, maxCount]} frustumCulled={false} castShadow={false} receiveShadow>
        <meshStandardMaterial vertexColors metalness={0.75} roughness={0.3} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Overhead Pendant Lamps (1 draw call total for Espresso + Cashier!)
// ---------------------------------------------------------------------------
function InstancedPendantLamps() {
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const bodyGeo = useMemo(() => createPendantBodyGeometry(), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => () => bodyGeo.dispose(), [bodyGeo]);

  const lamps = useMemo<[number, number, number][]>(
    () => [
      [CASHIER_STATION.x, 2.65, CASHIER_STATION.z],
      [2.1, 2.52, -4.2],
      [3.35, 2.52, -4.2],
      [4.6, 2.52, -4.2],
    ],
    [],
  );

  useEffect(() => {
    if (!bodyRef.current) return;
    lamps.forEach(([x, y, z], i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bodyRef.current!.setMatrixAt(i, dummy.matrix);
    });
    bodyRef.current.instanceMatrix.needsUpdate = true;
  }, [lamps, dummy]);

  return (
    <instancedMesh ref={bodyRef} args={[bodyGeo, undefined, lamps.length]} castShadow={false}>
      <meshStandardMaterial vertexColors metalness={0.35} roughness={0.45} />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Batched Counters & Espresso Pass (Cashier POS + Espresso Kitchen Pass = 6 draw calls total!)
// ---------------------------------------------------------------------------
function createPassPropsGeometry(): THREE.BufferGeometry {
  const pastry = new THREE.CapsuleGeometry(0.045, 0.06, 3, 6);
  const cup = new THREE.CylinderGeometry(0.045, 0.04, 0.095, 7);
  const parts: { geo: THREE.BufferGeometry; color: string; offset: [number, number, number]; rot?: [number, number, number] }[] = [];

  const xs = [-0.32, -0.1, 0.12, 0.32];
  xs.forEach((px, i) => {
    parts.push({
      geo: pastry,
      color: "#C6803E",
      offset: [3.65 + px, METRIC.COUNTER_Y + 0.085, -4.23 + (i % 2 === 0 ? -0.06 : 0.08)],
      rot: [0, 0.2 * i, Math.PI / 2],
    });
  });

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      parts.push({
        geo: cup,
        color: "#F7F4EE",
        offset: [2.05 + col * 0.28, 1.88 + row * 0.34, -5.16],
      });
    }
  }

  const merged = mergeParts(parts);
  pastry.dispose();
  cup.dispose();
  return merged;
}

function BatchedCountersAndPass({
  oakColor,
  oakRoughness,
}: {
  oakColor?: THREE.CanvasTexture;
  oakRoughness?: THREE.CanvasTexture;
}) {
  const { x, z, width, depth, height, posX, posZ } = CASHIER_STATION;
  const oakRef = useRef<THREE.InstancedMesh>(null);
  const hwRef = useRef<THREE.InstancedMesh>(null);
  const passPropsGeo = useMemo(() => createPassPropsGeometry(), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => () => passPropsGeo.dispose(), [passPropsGeo]);

  const hwParts = useMemo<
    { pos: [number, number, number]; scale: [number, number, number]; rot?: [number, number, number]; color: string }[]
  >(
    () => [
      // Cashier counter hardware & POS (incl. screen)
      { pos: [x, 0.045, z + 0.01], scale: [width - 0.06, 0.09, depth - 0.08], color: "#272422" },
      { pos: [x, height - 0.025, z], scale: [width + 0.08, 0.05, depth + 0.04], color: "#F4F1EA" },
      { pos: [posX, height + 0.015, posZ], scale: [0.16, 0.03, 0.16], color: "#18181B" },
      { pos: [posX, height + 0.075, posZ + 0.02], scale: [0.04, 0.12, 0.04], rot: [0.25, 0, 0], color: "#27272A" },
      { pos: [posX, height + 0.15, posZ - 0.01], scale: [0.28, 0.19, 0.018], rot: [0.61, 0, 0], color: "#18181B" },
      { pos: [posX, height + 0.15, posZ - 0.021], scale: [0.245, 0.16, 0.006], rot: [0.61, 0, 0], color: "#6EE7B7" },
      { pos: [x + 0.62, height + 0.065, z + 0.05], scale: [0.15, 0.13, 0.18], color: "#27272A" },
      { pos: [x + 0.62, height + 0.145, z + 0.03], scale: [0.075, 0.05, 0.005], rot: [-0.25, 0, 0], color: "#FAF8F5" },
      { pos: [x - 0.42, height + 0.032, z + 0.18], scale: [0.095, 0.04, 0.14], rot: [0.42, 0, 0], color: "#18181B" },
      // Espresso & kitchen pass hardware, shelves & under-shelf light bars
      { pos: [3.35, 0.97, -4.25], scale: [4.74, 0.06, 1.08], color: "#F4F1EA" },
      { pos: [2.25, METRIC.COUNTER_Y + 0.22, -4.33], scale: [0.76, 0.44, 0.44], color: "#D4D6D9" },
      { pos: [2.25, METRIC.COUNTER_Y + 0.46, -4.33], scale: [0.72, 0.04, 0.4], color: "#27272A" },
      { pos: [2.25, METRIC.COUNTER_Y + 0.02, -4.1], scale: [0.72, 0.04, 0.16], color: "#71717A" },
      { pos: [3.65, METRIC.COUNTER_Y + 0.025, -4.23], scale: [1.05, 0.05, 0.56], color: "#D4A97A" },
      { pos: [4.95, METRIC.COUNTER_Y + 0.02, -4.15], scale: [0.24, 0.04, 0.22], color: "#18181B" },
      { pos: [4.95, METRIC.COUNTER_Y + 0.13, -4.17], scale: [0.28, 0.2, 0.024], rot: [-0.45, 0, 0], color: "#18181B" },
      { pos: [3.35, 1.8, -5.2], scale: [3.8, 0.045, 0.32], color: "#D2A679" },
      { pos: [3.35, 2.14, -5.2], scale: [3.8, 0.045, 0.32], color: "#D2A679" },
      { pos: [3.35, 1.772, -5.28], scale: [3.6, 0.015, 0.03], color: "#FFE5B4" },
      { pos: [3.35, 2.112, -5.28], scale: [3.6, 0.015, 0.03], color: "#FFE5B4" },
      // 24 interior back wall wooden slats folded in
      ...Array.from({ length: 24 }, (_, i) => ({
        pos: [-5.7 + i * 0.21, 1.85, -5.32] as [number, number, number],
        scale: [0.08, 3.4, 0.06] as [number, number, number],
        color: "#CFA273",
      })),
    ],
    [x, z, width, depth, height, posX, posZ],
  );

  useEffect(() => {
    if (oakRef.current) {
      const bodies: { pos: [number, number, number]; scale: [number, number, number] }[] = [
        { pos: [x, (height - 0.05) / 2, z], scale: [width, height - 0.05, depth - 0.04] },
        { pos: [3.35, 0.47, -4.25], scale: [4.6, 0.94, 0.95] },
      ];
      bodies.forEach((b, i) => {
        dummy.position.set(b.pos[0], b.pos[1], b.pos[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.scale[0], b.scale[1], b.scale[2]);
        dummy.updateMatrix();
        oakRef.current!.setMatrixAt(i, dummy.matrix);
      });
      oakRef.current.instanceMatrix.needsUpdate = true;
    }

    if (hwRef.current) {
      const col = new THREE.Color();
      hwParts.forEach((p, i) => {
        dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        if (p.rot) dummy.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
        else dummy.rotation.set(0, 0, 0);
        dummy.scale.set(p.scale[0], p.scale[1], p.scale[2]);
        dummy.updateMatrix();
        hwRef.current!.setMatrixAt(i, dummy.matrix);
        hwRef.current!.setColorAt(i, col.set(p.color));
      });
      hwRef.current.instanceMatrix.needsUpdate = true;
      if (hwRef.current.instanceColor) hwRef.current.instanceColor.needsUpdate = true;
    }
  }, [x, z, width, depth, height, hwParts, dummy]);

  return (
    <group>
      {/* 1. Instanced oak counter bodies (Cashier + Espresso Pass = 1 draw call) */}
      <instancedMesh ref={oakRef} args={[undefined, undefined, 2]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          map={oakColor}
          roughnessMap={oakRoughness}
          roughness={oakRoughness ? 1.0 : 0.72}
          color={oakColor ? "#FFFFFF" : "#D4A97A"}
        />
      </instancedMesh>
      {/* 2. Instanced counter hardware, stone tops, shelves, LED bars & back wall slats (1 draw call) */}
      <instancedMesh ref={hwRef} args={[undefined, undefined, hwParts.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.58} metalness={0.14} />
      </instancedMesh>
      {/* 3. Pastry display glass case (1 draw call) */}
      <mesh position={[3.65, METRIC.COUNTER_Y + 0.22, -4.23]} castShadow={false}>
        <boxGeometry args={[1.04, 0.36, 0.54]} />
        <meshStandardMaterial color="#FFFFFF" transparent opacity={0.22} depthWrite={false} roughness={0.1} metalness={0.15} />
      </mesh>
      {/* 4. Merged pastries + espresso cups (1 draw call) */}
      <mesh geometry={passPropsGeo} castShadow={false}>
        <meshStandardMaterial vertexColors roughness={0.52} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Bistro Chairs (2 draw calls total for all 16 chairs!)
// ---------------------------------------------------------------------------
function InstancedBistroChairs({
  tableStates,
}: {
  tableStates: { table: TableState; display: DisplayStatus }[];
}) {
  const frameBackRef = useRef<THREE.InstancedMesh>(null);
  const cushionRef = useRef<THREE.InstancedMesh>(null);
  const frameBackGeo = useMemo(() => createChairFrameAndBackGeometry(), []);

  useEffect(() => () => frameBackGeo.dispose(), [frameBackGeo]);

  const maxChairs = 16;
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useEffect(() => {
    if (!frameBackRef.current || !cushionRef.current) return;
    let cIdx = 0;
    const cushionColorA = new THREE.Color("#363B40");
    const cushionColorB = new THREE.Color("#687B72");

    const active = tableStates.slice(0, 8);
    for (let tIdx = 0; tIdx < active.length; tIdx++) {
      const { table, display } = active[tIdx];
      const slotId = TABLE_COORDS[table.id] ? table.id : `T${tIdx + 1}`;
      const slots = getChairSlotsForTable(slotId);
      const isDirty = display === "DIRTY";
      const isAvailable = display === "AVAILABLE";

      for (const slot of slots) {
        const pullOut = isAvailable ? -0.05 : isDirty ? 0.12 : 0.03;
        const yawOffset = isDirty ? (slot.slotIndex === 0 ? 0.24 : -0.28) : 0;
        const dirZ = slot.slotIndex === 0 ? -1 : 1;
        const cx = slot.baseX + (isDirty ? (slot.slotIndex === 0 ? 0.07 : -0.06) : 0);
        const cz = slot.baseZ + dirZ * pullOut;
        const rotY = slot.facingY + yawOffset;

        dummy.position.set(cx, 0, cz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        frameBackRef.current.setMatrixAt(cIdx, dummy.matrix);

        dummy.position.set(cx, 0.425, cz);
        dummy.updateMatrix();
        cushionRef.current.setMatrixAt(cIdx, dummy.matrix);
        cushionRef.current.setColorAt(cIdx, (tIdx + slot.slotIndex) % 2 === 0 ? cushionColorA : cushionColorB);

        cIdx++;
      }
    }

    for (let k = cIdx; k < maxChairs; k++) {
      frameBackRef.current.setMatrixAt(k, zeroMatrix);
      cushionRef.current.setMatrixAt(k, zeroMatrix);
    }

    frameBackRef.current.instanceMatrix.needsUpdate = true;
    cushionRef.current.instanceMatrix.needsUpdate = true;
    if (cushionRef.current.instanceColor) cushionRef.current.instanceColor.needsUpdate = true;
  }, [tableStates, dummy, zeroMatrix]);

  return (
    <group>
      <instancedMesh ref={frameBackRef} args={[frameBackGeo, undefined, maxChairs]} frustumCulled={false} castShadow={false}>
        <meshStandardMaterial vertexColors metalness={0.35} roughness={0.55} />
      </instancedMesh>
      <instancedMesh ref={cushionRef} args={[undefined, undefined, maxChairs]} frustumCulled={false} castShadow={false} receiveShadow>
        <boxGeometry args={[0.42, 0.05, 0.42]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.92} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Curved Tableware + Dynamic Laptop & Steam Props (7 draw calls total)
// ---------------------------------------------------------------------------
function DynamicTablewareAndProps({
  tableStates,
  hiddenDirtyTableIdsRef,
}: {
  tableStates: { table: TableState; display: DisplayStatus }[];
  hiddenDirtyTableIdsRef: React.MutableRefObject<Set<string>>;
}) {
  const plateGeo = useMemo(() => createPlateGeometry(), []);
  const bowlGeo = useMemo(() => createBowlGeometry(), []);
  const mugGeo = useMemo(() => createMugWithHandleGeometry(), []);
  const glassGeo = useMemo(() => createGlassGeometry(), []);
  const laptopGeo = useMemo(() => createLaptopGeometry(), []);

  useEffect(() => {
    return () => {
      plateGeo.dispose();
      bowlGeo.dispose();
      mugGeo.dispose();
      glassGeo.dispose();
      laptopGeo.dispose();
    };
  }, [plateGeo, bowlGeo, mugGeo, glassGeo, laptopGeo]);

  const plateRef = useRef<THREE.InstancedMesh>(null);
  const bowlRef = useRef<THREE.InstancedMesh>(null);
  const mugRef = useRef<THREE.InstancedMesh>(null);
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const napkinRef = useRef<THREE.InstancedMesh>(null);
  const steamRef = useRef<THREE.InstancedMesh>(null);
  const laptopRef = useRef<THREE.InstancedMesh>(null);

  const maxTables = 8;
  const maxItems = maxTables * 2;
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const lastHiddenKeyRef = useRef("");
  const statesRef = useRef(tableStates);
  statesRef.current = tableStates;

  const steamAnchors = useMemo(() => {
    const out: [number, number, number][] = [];
    for (const { table, display } of tableStates) {
      if (display === "DINING") {
        const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
        out.push([tx - 0.14, METRIC.TABLETOP_Y + 0.07, tz - 0.16]);
        out.push([tx + 0.14, METRIC.TABLETOP_Y + 0.07, tz + 0.16]);
      }
    }
    return out;
  }, [tableStates]);

  const rebuildTablewareMatrices = useMemo(() => {
    const cleanCeramic = new THREE.Color("#FBF9F5");
    const dirtyCeramic = new THREE.Color("#D6CFC4");
    const mugWhite = new THREE.Color("#F4F0E8");
    const mugTerracotta = new THREE.Color("#D47B52");
    const mugSage = new THREE.Color("#88A79B");

    return (entries: { table: TableState; display: DisplayStatus }[], hiddenDirty: Set<string>) => {
      if (
        !plateRef.current ||
        !bowlRef.current ||
        !mugRef.current ||
        !glassRef.current ||
        !napkinRef.current ||
        !laptopRef.current
      ) {
        return;
      }

      let pIdx = 0;
      let bIdx = 0;
      let mIdx = 0;
      let gIdx = 0;
      let nIdx = 0;
      let lIdx = 0;
      const y = METRIC.TABLETOP_Y;

      const placeMug = (mx: number, mz: number, yaw: number, color: THREE.Color) => {
        if (mIdx >= maxItems) return;
        dummy.position.set(mx, y, mz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mugRef.current!.setMatrixAt(mIdx, dummy.matrix);
        mugRef.current!.setColorAt(mIdx, color);
        mIdx++;
      };

      for (let i = 0; i < entries.length; i++) {
        const { table, display } = entries[i];
        const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];

        if (display !== "DIRTY" && hiddenDirty.has(table.id)) {
          hiddenDirty.delete(table.id);
        }

        if (display === "AVAILABLE") {
          dummy.position.set(tx + 0.32, y + 0.045, tz);
          dummy.rotation.set(0, 0.15, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          napkinRef.current.setMatrixAt(nIdx++, dummy.matrix);
        } else if (display === "DINING") {
          const positions: [number, number][] = [
            [tx - 0.12, tz - 0.22],
            [tx + 0.12, tz + 0.22],
          ];
          for (let s = 0; s < 2; s++) {
            const [px, pz] = positions[s];
            dummy.position.set(px, y, pz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            plateRef.current.setMatrixAt(pIdx, dummy.matrix);
            plateRef.current.setColorAt(pIdx, cleanCeramic);
            pIdx++;

            dummy.position.set(px, y + 0.01, pz);
            dummy.updateMatrix();
            bowlRef.current.setMatrixAt(bIdx, dummy.matrix);
            bowlRef.current.setColorAt(bIdx, cleanCeramic);
            bIdx++;

            placeMug(
              px + (s === 0 ? 0.23 : -0.23),
              pz + (s === 0 ? 0.03 : -0.03),
              s === 0 ? 0.4 : -2.6,
              (i + s) % 2 === 0 ? mugSage : mugWhite,
            );

            dummy.position.set(px + (s === 0 ? -0.22 : 0.22), y, pz);
            dummy.rotation.set(0, 0, 0);
            dummy.updateMatrix();
            glassRef.current.setMatrixAt(gIdx++, dummy.matrix);
          }
        } else if (display === "DIRTY") {
          if (!hiddenDirty.has(table.id)) {
            const messyPlates: [number, number][] = [
              [tx - 0.16, tz - 0.18],
              [tx + 0.2, tz + 0.14],
            ];
            for (const [px, pz] of messyPlates) {
              dummy.position.set(px, y, pz);
              dummy.rotation.set(0, 0.5, 0);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              plateRef.current.setMatrixAt(pIdx, dummy.matrix);
              plateRef.current.setColorAt(pIdx, dirtyCeramic);
              pIdx++;
            }
            placeMug(tx + 0.18, tz - 0.22, 1.1, mugTerracotta);
            dummy.position.set(tx - 0.24, y, tz + 0.2);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            glassRef.current.setMatrixAt(gIdx++, dummy.matrix);
          }
        } else if (display === "LOW_YIELD") {
          placeMug(tx + 0.27, tz - 0.1, 0.65, mugWhite);
          dummy.position.set(tx - 0.05, y, tz - 0.06);
          dummy.rotation.set(0, 0.08, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          laptopRef.current.setMatrixAt(lIdx++, dummy.matrix);
        }
      }

      for (let k = pIdx; k < maxItems; k++) plateRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = bIdx; k < maxItems; k++) bowlRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = mIdx; k < maxItems; k++) mugRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = gIdx; k < maxItems; k++) glassRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = nIdx; k < maxTables; k++) napkinRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = lIdx; k < maxTables; k++) laptopRef.current.setMatrixAt(k, zeroMatrix);

      plateRef.current.visible = pIdx > 0;
      bowlRef.current.visible = bIdx > 0;
      mugRef.current.visible = mIdx > 0;
      glassRef.current.visible = gIdx > 0;
      napkinRef.current.visible = nIdx > 0;
      laptopRef.current.visible = lIdx > 0;

      plateRef.current.instanceMatrix.needsUpdate = true;
      if (plateRef.current.instanceColor) plateRef.current.instanceColor.needsUpdate = true;
      bowlRef.current.instanceMatrix.needsUpdate = true;
      if (bowlRef.current.instanceColor) bowlRef.current.instanceColor.needsUpdate = true;
      mugRef.current.instanceMatrix.needsUpdate = true;
      if (mugRef.current.instanceColor) mugRef.current.instanceColor.needsUpdate = true;
      glassRef.current.instanceMatrix.needsUpdate = true;
      napkinRef.current.instanceMatrix.needsUpdate = true;
      laptopRef.current.instanceMatrix.needsUpdate = true;
    };
  }, [dummy, zeroMatrix, maxItems, maxTables]);

  useEffect(() => {
    rebuildTablewareMatrices(tableStates, hiddenDirtyTableIdsRef.current);
    let sig = "";
    hiddenDirtyTableIdsRef.current.forEach((id) => {
      sig += `${id},`;
    });
    lastHiddenKeyRef.current = sig;
  }, [tableStates, hiddenDirtyTableIdsRef, rebuildTablewareMatrices]);

  useFrame((state) => {
    const hiddenSet = hiddenDirtyTableIdsRef.current;
    if (hiddenSet.size > 0 || lastHiddenKeyRef.current !== "") {
      let sig = "";
      hiddenSet.forEach((id) => {
        sig += `${id},`;
      });
      if (sig !== lastHiddenKeyRef.current) {
        lastHiddenKeyRef.current = sig;
        rebuildTablewareMatrices(statesRef.current, hiddenSet);
      }
    }

    if (!steamRef.current || steamAnchors.length === 0) return;
    const t = state.clock.elapsedTime;
    let idx = 0;
    for (let a = 0; a < steamAnchors.length && idx < 24; a++) {
      const [ax, ay, az] = steamAnchors[a];
      for (let w = 0; w < 2 && idx < 24; w++) {
        const phase = (t * 0.45 + a * 0.37 + w * 0.5) % 1;
        const rise = phase * 0.24;
        const sway = Math.sin(t * 2 + a + w * 3) * 0.025;
        const scale = Math.sin(phase * Math.PI) * 0.045;
        dummy.position.set(ax + sway, ay + rise, az + sway * 0.6);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale * 1.4, scale);
        dummy.updateMatrix();
        steamRef.current.setMatrixAt(idx++, dummy.matrix);
      }
    }
    for (let k = idx; k < 24; k++) steamRef.current.setMatrixAt(k, zeroMatrix);
    steamRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={plateRef} args={[plateGeo, undefined, maxItems]} castShadow={false} receiveShadow>
        <meshStandardMaterial color="#FFFFFF" roughness={0.28} metalness={0.05} />
      </instancedMesh>
      <instancedMesh ref={bowlRef} args={[bowlGeo, undefined, maxItems]} castShadow={false} receiveShadow>
        <meshStandardMaterial color="#FFFFFF" roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={mugRef} args={[mugGeo, undefined, maxItems]} castShadow={false}>
        <meshStandardMaterial vertexColors color="#FFFFFF" roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={glassRef} args={[glassGeo, undefined, maxItems]} castShadow={false}>
        <meshStandardMaterial
          color="#E6F4F8"
          transparent
          opacity={0.42}
          roughness={0.1}
          metalness={0.12}
        />
      </instancedMesh>
      <instancedMesh ref={napkinRef} args={[undefined, undefined, maxTables]} castShadow={false}>
        <boxGeometry args={[0.09, 0.09, 0.05]} />
        <meshStandardMaterial color="#C89F72" roughness={0.78} />
      </instancedMesh>
      <instancedMesh ref={steamRef} args={[undefined, undefined, 24]} castShadow={false}>
        <sphereGeometry args={[1, 5, 5]} />
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0.26} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={laptopRef} args={[laptopGeo, undefined, maxTables]} castShadow={false}>
        <meshStandardMaterial vertexColors metalness={0.45} roughness={0.35} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Landscaping (Trunks, Canopies & Potted Plants = 3 draw calls total!)
// ---------------------------------------------------------------------------
const TREE_POSITIONS: { pos: [number, number, number]; scale: number; seed: number }[] = [
  { pos: [-7.7, 0, 4.4], scale: 1.1, seed: 1 },
  { pos: [-8.1, 0, -2.6], scale: 0.92, seed: 2 },
  { pos: [7.8, 0, 4.1], scale: 1.15, seed: 3 },
  { pos: [8.0, 0, -3.1], scale: 0.96, seed: 4 },
  { pos: [-7.4, 0, -6.2], scale: 0.85, seed: 5 },
];

const CANOPY_OFFSETS: [number, number, number, number][] = [
  [0, 2.05, 0, 0.68],
  [0.44, 1.82, 0.22, 0.5],
  [-0.42, 1.86, 0.16, 0.48],
  [0.12, 1.9, -0.44, 0.52],
  [-0.18, 2.48, -0.06, 0.45],
];

function Landscaping() {
  const canopyGroupRef = useRef<THREE.Group>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const pottedRef = useRef<THREE.InstancedMesh>(null);
  const pottedGeo = useMemo(() => createPottedPlantGeometry(), []);

  useEffect(() => () => pottedGeo.dispose(), [pottedGeo]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const canopyTotal = TREE_POSITIONS.length * CANOPY_OFFSETS.length;

  const planters: [number, number, number][] = useMemo(
    () => [
      [-5.65, 0, 3.95],
      [5.65, 0, 3.95],
      [-0.35, 0, -4.82],
    ],
    [],
  );

  useEffect(() => {
    if (foliageRef.current) {
      const palette = [
        new THREE.Color("#7EA89A"),
        new THREE.Color("#6D9789"),
        new THREE.Color("#8DB4A6"),
        new THREE.Color("#759F91"),
      ];
      let idx = 0;
      for (let ti = 0; ti < TREE_POSITIONS.length; ti++) {
        const { pos, scale, seed } = TREE_POSITIONS[ti];
        for (let ci = 0; ci < CANOPY_OFFSETS.length; ci++) {
          const [ox, oy, oz, rad] = CANOPY_OFFSETS[ci];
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

    if (pottedRef.current) {
      planters.forEach(([px, py, pz], i) => {
        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pottedRef.current!.setMatrixAt(i, dummy.matrix);
      });
      pottedRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [planters, dummy]);

  useFrame((state) => {
    if (!canopyGroupRef.current) return;
    const t = state.clock.elapsedTime;
    canopyGroupRef.current.rotation.z = Math.sin(t * 0.9) * 0.008;
    canopyGroupRef.current.rotation.x = Math.cos(t * 0.7) * 0.006;
  });

  return (
    <group>
      <group ref={canopyGroupRef}>
        <instancedMesh ref={foliageRef} args={[undefined, undefined, canopyTotal]} castShadow receiveShadow>
          <icosahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
        </instancedMesh>
      </group>
      <instancedMesh ref={pottedRef} args={[pottedGeo, undefined, planters.length]} castShadow={false} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.72} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Architectural Plaster Walls (1 draw call instead of 3!)
// ---------------------------------------------------------------------------
function InstancedPlasterWalls({
  plasterColor,
  plasterRoughness,
}: {
  plasterColor?: THREE.CanvasTexture;
  plasterRoughness?: THREE.CanvasTexture;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (!ref.current) return;
    const walls: { pos: [number, number, number]; scale: [number, number, number] }[] = [
      { pos: [0, 1.86, -5.47], scale: [12.8, 3.72, 0.24] },
      { pos: [-6.3, 1.86, -0.35], scale: [0.24, 3.72, 10.4] },
      { pos: [6.3, 1.86, -2.25], scale: [0.24, 3.72, 6.6] },
    ];
    walls.forEach((w, i) => {
      dummy.position.set(w.pos[0], w.pos[1], w.pos[2]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(w.scale[0], w.scale[1], w.scale[2]);
      dummy.updateMatrix();
      ref.current!.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  }, [dummy]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 3]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        map={plasterColor}
        roughnessMap={plasterRoughness}
        roughness={plasterRoughness ? 1.0 : 0.9}
        color={plasterColor ? "#FFFFFF" : "#F5F2EC"}
      />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Main RestaurantInterior Architectural Shell & Furnishings
// ---------------------------------------------------------------------------
export default function RestaurantInterior({
  roofOpen,
  hiddenDirtyTableIdsRef,
  dampedProgressRef,
}: {
  station?: number;
  roofOpen: boolean;
  hiddenDirtyTableIdsRef: React.MutableRefObject<Set<string>>;
  dampedProgressRef?: React.MutableRefObject<number>;
}) {
  const tables = useFloorStore((s) => s.tables);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  const textures = useMemo(() => getRestaurantTextures(), []);

  const tableStates = useMemo(() => {
    const clockNow = useFloorStore.getState().clock;
    return tables.slice(0, 8).map((table) => ({
      table,
      display: getDisplayStatus(table, clockNow, settings, queueDepth),
    }));
  }, [tables, settings, queueDepth]);

  return (
    <group>
      {/* Surrounding neighborhood streets, horizon plane, crosswalks, context buildings & streetscape */}
      <UrbanContext />

      {/* Exterior brushed-concrete patio slab */}
      <mesh position={[0, -0.09, 0.4]} receiveShadow>
        <boxGeometry args={[18.8, 0.14, 16.4]} />
        <meshStandardMaterial
          map={textures?.concreteColor}
          roughnessMap={textures?.concreteRoughness}
          roughness={textures ? 1.0 : 0.88}
          color={textures ? "#FFFFFF" : "#E5E3DD"}
        />
      </mesh>

      {/* Interior Terrazzo Floor — TOP SURFACE STRICTLY AT y = 0.00 */}
      <mesh position={[0, -0.03, -0.35]} receiveShadow>
        <boxGeometry args={[12.6, 0.06, 10.3]} />
        <meshStandardMaterial
          map={textures?.terrazzoColor}
          roughnessMap={textures?.terrazzoRoughness}
          roughness={textures ? 1.0 : 0.62}
          color={textures ? "#FFFFFF" : "#F2EFE9"}
        />
      </mesh>

      {/* Instanced Architectural Plaster Walls (1 draw call) */}
      <InstancedPlasterWalls
        plasterColor={textures?.plasterColor}
        plasterRoughness={textures?.plasterRoughness}
      />

      {/* Redesigned Architectural Storefront, Corner Glass Pavilion, Cladding & Patio */}
      <CafeExteriorFacade dampedProgressRef={dampedProgressRef} />

      {/* Batched Cashier POS Counter, Espresso Kitchen Pass & Back Wall Wood Slats */}
      <BatchedCountersAndPass oakColor={textures?.oakColor} oakRoughness={textures?.oakRoughness} />

      {/* Instanced Overhead Pendant Lamps (Cashier + Espresso Bar) */}
      <InstancedPendantLamps />

      {/* Instanced Beveled White-Oak Dining Tables */}
      <InstancedDiningTables
        tableStates={tableStates}
        oakColor={textures?.oakColor}
        oakRoughness={textures?.oakRoughness}
      />

      {/* Instanced Bistro Chairs */}
      <InstancedBistroChairs tableStates={tableStates} />

      {/* Instanced Curved Tableware + Steam + Dynamic Low-Yield Laptop */}
      <DynamicTablewareAndProps
        tableStates={tableStates}
        hiddenDirtyTableIdsRef={hiddenDirtyTableIdsRef}
      />

      {/* Instanced Landscaping */}
      <Landscaping />

      {/* Sculpted Detachable Cutaway Roof with Atrium Skylight & Illuminated Signage */}
      <SculptedCutawayRoof open={roofOpen} dampedProgressRef={dampedProgressRef} />
    </group>
  );
}
