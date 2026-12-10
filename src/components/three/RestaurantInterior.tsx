"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus } from "@/lib/status";
import { getRestaurantTextures } from "./textures";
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

// ---------------------------------------------------------------------------
// Detachable Cutaway Roof
// ---------------------------------------------------------------------------
function CutawayRoof({ open }: { open: boolean }) {
  const groupRef = useRef<THREE.Group>(null);
  const matRefs = useRef<THREE.MeshStandardMaterial[]>([]);
  const opacityRef = useRef(1);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const targetY = open ? 8.4 : 0;
    const targetOpacity = open ? 0 : 1;

    if (groupRef.current) {
      groupRef.current.position.y = THREE.MathUtils.damp(groupRef.current.position.y, targetY, 4.2, dt);
      groupRef.current.visible = opacityRef.current > 0.02;
    }
    opacityRef.current = THREE.MathUtils.damp(opacityRef.current, targetOpacity, 5.2, dt);
    for (const m of matRefs.current) {
      if (m) {
        m.opacity = opacityRef.current;
        m.transparent = opacityRef.current < 0.99;
      }
    }
  });

  const reg = (idx: number) => (mat: THREE.MeshStandardMaterial | null) => {
    if (mat) matRefs.current[idx] = mat;
  };

  return (
    <group ref={groupRef}>
      <mesh position={[0, 3.88, -0.18]} castShadow receiveShadow>
        <boxGeometry args={[13.4, 0.36, 11.15]} />
        <meshStandardMaterial ref={reg(0)} color="#F6F4EE" roughness={0.88} />
      </mesh>
      <mesh position={[-0.2, 4.1, -0.05]} castShadow={false}>
        <boxGeometry args={[6.6, 0.12, 4.6]} />
        <meshStandardMaterial ref={reg(1)} color="#E6E2DA" roughness={0.82} />
      </mesh>
      <mesh position={[0, 3.68, 5.02]} castShadow={false}>
        <boxGeometry args={[13.0, 0.06, 0.72]} />
        <meshStandardMaterial ref={reg(2)} color="#D4A97A" roughness={0.74} />
      </mesh>
      <mesh position={[-2.95, 3.88, 5.44]} castShadow={false}>
        <boxGeometry args={[3.5, 0.38, 0.14]} />
        <meshStandardMaterial ref={reg(3)} color="#EA580C" roughness={0.48} />
      </mesh>
      <mesh position={[4.3, 4.26, -3.5]} castShadow={false}>
        <boxGeometry args={[2.1, 0.42, 1.55]} />
        <meshStandardMaterial ref={reg(4)} color="#DEDAD2" roughness={0.85} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Beveled White-Oak Dining Tables (3 draw calls total for all 8 tables!)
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
  useEffect(() => () => topGeo.dispose(), [topGeo]);

  const topRef = useRef<THREE.InstancedMesh>(null);
  const stemRef = useRef<THREE.InstancedMesh>(null);
  const baseRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const maxCount = 8;

  useEffect(() => {
    if (!topRef.current || !stemRef.current || !baseRef.current) return;
    const active = tableStates.slice(0, maxCount);
    active.forEach(({ table }, idx) => {
      const [tx, tz] = TABLE_COORDS[table.id] ?? TABLE_COORDS[`T${idx + 1}`] ?? [0, 0];

      dummy.position.set(tx, METRIC.TABLETOP_Y - METRIC.TABLETOP_THICKNESS / 2, tz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      topRef.current!.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tx, 0.365, tz);
      dummy.updateMatrix();
      stemRef.current!.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tx, 0.02, tz);
      dummy.updateMatrix();
      baseRef.current!.setMatrixAt(idx, dummy.matrix);
    });
    for (let idx = active.length; idx < maxCount; idx++) {
      topRef.current.setMatrixAt(idx, zeroMatrix);
      stemRef.current.setMatrixAt(idx, zeroMatrix);
      baseRef.current.setMatrixAt(idx, zeroMatrix);
    }
    topRef.current.instanceMatrix.needsUpdate = true;
    stemRef.current.instanceMatrix.needsUpdate = true;
    baseRef.current.instanceMatrix.needsUpdate = true;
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
      <instancedMesh ref={stemRef} args={[undefined, undefined, maxCount]} frustumCulled={false} castShadow>
        <cylinderGeometry args={[0.065, 0.11, 0.69, 8]} />
        <meshStandardMaterial color="#35312E" metalness={0.75} roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={baseRef} args={[undefined, undefined, maxCount]} frustumCulled={false} castShadow={false} receiveShadow>
        <cylinderGeometry args={[0.28, 0.32, 0.04, 10]} />
        <meshStandardMaterial color="#272422" metalness={0.75} roughness={0.3} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Overhead Pendant Lamps (3 draw calls total for Espresso + Cashier)
// ---------------------------------------------------------------------------
function InstancedPendantLamps() {
  const cordRef = useRef<THREE.InstancedMesh>(null);
  const shadeRef = useRef<THREE.InstancedMesh>(null);
  const bulbRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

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
    if (!cordRef.current || !shadeRef.current || !bulbRef.current) return;
    lamps.forEach(([x, y, z], i) => {
      dummy.position.set(x, y + 0.55, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cordRef.current!.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y, z);
      dummy.updateMatrix();
      shadeRef.current!.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y - 0.08, z);
      dummy.updateMatrix();
      bulbRef.current!.setMatrixAt(i, dummy.matrix);
    });
    cordRef.current.instanceMatrix.needsUpdate = true;
    shadeRef.current.instanceMatrix.needsUpdate = true;
    bulbRef.current.instanceMatrix.needsUpdate = true;
  }, [lamps, dummy]);

  return (
    <group>
      <instancedMesh ref={cordRef} args={[undefined, undefined, lamps.length]} castShadow={false}>
        <cylinderGeometry args={[0.008, 0.008, 1.1, 5]} />
        <meshStandardMaterial color="#18181B" roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={shadeRef} args={[undefined, undefined, lamps.length]} castShadow={false}>
        <coneGeometry args={[0.165, 0.18, 10]} />
        <meshStandardMaterial color="#18181B" metalness={0.4} roughness={0.45} />
      </instancedMesh>
      <instancedMesh ref={bulbRef} args={[undefined, undefined, lamps.length]} castShadow={false}>
        <sphereGeometry args={[0.055, 7, 6]} />
        <meshStandardMaterial color="#FFF3D1" emissive="#FFD78A" emissiveIntensity={1.5} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Storefront Mullions (1 draw call for all 5 columns)
// ---------------------------------------------------------------------------
function InstancedMullions() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const xs = useMemo(() => [-6.18, -3.08, 0, 3.08, 6.18], []);

  useEffect(() => {
    if (!ref.current) return;
    xs.forEach((mx, i) => {
      dummy.position.set(mx, 1.86, 4.76);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ref.current!.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  }, [xs, dummy]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, xs.length]} castShadow={false}>
      <boxGeometry args={[0.09, 3.68, 0.12]} />
      <meshStandardMaterial color="#272422" metalness={0.68} roughness={0.34} />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Grounded Cashier / Manager POS Counter (y = 0.00, height = 0.58 * H = 0.986m)
// ---------------------------------------------------------------------------
function CashierPosCounter({
  oakColor,
  oakRoughness,
}: {
  oakColor?: THREE.CanvasTexture;
  oakRoughness?: THREE.CanvasTexture;
}) {
  const { x, z, width, depth, height, posX, posZ } = CASHIER_STATION;

  return (
    <group>
      {/* Grounded natural oak counter body flush at y = 0.00 */}
      <mesh position={[x, (height - 0.05) / 2, z]} castShadow receiveShadow>
        <boxGeometry args={[width, height - 0.05, depth - 0.04]} />
        <meshStandardMaterial
          map={oakColor}
          roughnessMap={oakRoughness}
          roughness={oakRoughness ? 1.0 : 0.72}
          color={oakColor ? "#FFFFFF" : "#D4A97A"}
        />
      </mesh>
      {/* Recessed dark bronze toe-kick */}
      <mesh position={[x, 0.045, z + 0.01]} castShadow={false} receiveShadow>
        <boxGeometry args={[width - 0.06, 0.09, depth - 0.08]} />
        <meshStandardMaterial color="#272422" metalness={0.6} roughness={0.4} />
      </mesh>
      {/* Honed stone countertop slab (top surface strictly at y = height) */}
      <mesh position={[x, height - 0.025, z]} castShadow receiveShadow>
        <boxGeometry args={[width + 0.08, 0.05, depth + 0.04]} />
        <meshStandardMaterial color="#F4F1EA" roughness={0.4} />
      </mesh>

      {/* Angled POS Tablet Terminal tilted ~35° inward toward cashier (-Z) */}
      <group position={[posX, height, posZ]}>
        <mesh position={[0, 0.015, 0]} castShadow={false}>
          <boxGeometry args={[0.16, 0.03, 0.16]} />
          <meshStandardMaterial color="#18181B" roughness={0.48} />
        </mesh>
        <mesh position={[0, 0.075, 0.02]} rotation={[0.25, 0, 0]} castShadow={false}>
          <cylinderGeometry args={[0.018, 0.022, 0.12, 7]} />
          <meshStandardMaterial color="#27272A" metalness={0.5} roughness={0.4} />
        </mesh>
        <group position={[0, 0.15, -0.01]} rotation={[0.61, 0, 0]}>
          <mesh castShadow={false}>
            <boxGeometry args={[0.28, 0.19, 0.018]} />
            <meshStandardMaterial color="#18181B" roughness={0.35} />
          </mesh>
          <mesh position={[0, 0, -0.011]} rotation={[0, Math.PI, 0]} castShadow={false}>
            <planeGeometry args={[0.245, 0.16]} />
            <meshStandardMaterial
              color="#DCFCE7"
              emissive="#10B981"
              emissiveIntensity={0.55}
              roughness={0.22}
            />
          </mesh>
        </group>
      </group>

      {/* Compact Receipt Printer (customer-facing side) */}
      <group position={[x + 0.62, height, z + 0.05]}>
        <mesh position={[0, 0.065, 0]} castShadow={false}>
          <boxGeometry args={[0.15, 0.13, 0.18]} />
          <meshStandardMaterial color="#27272A" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.145, -0.02]} rotation={[-0.25, 0, 0]} castShadow={false}>
          <boxGeometry args={[0.075, 0.05, 0.005]} />
          <meshStandardMaterial color="#FAF8F5" roughness={0.85} />
        </mesh>
      </group>

      {/* Compact Contactless Card Reader (customer-facing +Z side) */}
      <group position={[x - 0.42, height, z + 0.18]}>
        <mesh position={[0, 0.032, 0]} rotation={[0.42, 0, 0]} castShadow={false}>
          <boxGeometry args={[0.095, 0.04, 0.14]} />
          <meshStandardMaterial color="#18181B" roughness={0.45} />
        </mesh>
        <mesh position={[0, 0.055, -0.005]} rotation={[-Math.PI / 2 + 0.42, 0, 0]} castShadow={false}>
          <planeGeometry args={[0.068, 0.055]} />
          <meshStandardMaterial color="#E0F2FE" emissive="#0EA5E9" emissiveIntensity={0.3} />
        </mesh>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Bistro Chairs (3 draw calls total for all 16 chairs)
// ---------------------------------------------------------------------------
function InstancedBistroChairs({
  tableStates,
}: {
  tableStates: { table: TableState; display: DisplayStatus }[];
}) {
  const frameRef = useRef<THREE.InstancedMesh>(null);
  const cushionRef = useRef<THREE.InstancedMesh>(null);
  const backRef = useRef<THREE.InstancedMesh>(null);

  const maxChairs = 16;
  const maxLegs = maxChairs * 6;
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const legDummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useEffect(() => {
    if (!frameRef.current || !cushionRef.current || !backRef.current) return;
    let cIdx = 0;
    let legIdx = 0;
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

        dummy.position.set(cx, 0.425, cz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cushionRef.current.setMatrixAt(cIdx, dummy.matrix);
        cushionRef.current.setColorAt(cIdx, (tIdx + slot.slotIndex) % 2 === 0 ? cushionColorA : cushionColorB);

        const backOffsetZ = -0.2;
        const bx = cx + Math.sin(rotY) * backOffsetZ;
        const bz = cz + Math.cos(rotY) * backOffsetZ;
        dummy.position.set(bx, 0.74, bz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        backRef.current.setMatrixAt(cIdx, dummy.matrix);

        const legOffsets: [number, number, number, number][] = [
          [-0.17, -0.17, 0.42, 0.21],
          [0.17, -0.17, 0.42, 0.21],
          [-0.17, 0.17, 0.42, 0.21],
          [0.17, 0.17, 0.42, 0.21],
          [-0.17, -0.19, 0.36, 0.61],
          [0.17, -0.19, 0.36, 0.61],
        ];
        for (const [lx, lz, h, cy] of legOffsets) {
          const rx = cx + lx * Math.cos(rotY) + lz * Math.sin(rotY);
          const rz = cz - lx * Math.sin(rotY) + lz * Math.cos(rotY);
          legDummy.position.set(rx, cy, rz);
          legDummy.rotation.set(0, rotY, 0);
          legDummy.scale.set(1, h, 1);
          legDummy.updateMatrix();
          frameRef.current.setMatrixAt(legIdx++, legDummy.matrix);
        }

        cIdx++;
      }
    }

    for (let k = cIdx; k < maxChairs; k++) {
      cushionRef.current.setMatrixAt(k, zeroMatrix);
      backRef.current.setMatrixAt(k, zeroMatrix);
    }
    for (let k = legIdx; k < maxLegs; k++) {
      frameRef.current.setMatrixAt(k, zeroMatrix);
    }

    frameRef.current.instanceMatrix.needsUpdate = true;
    cushionRef.current.instanceMatrix.needsUpdate = true;
    if (cushionRef.current.instanceColor) cushionRef.current.instanceColor.needsUpdate = true;
    backRef.current.instanceMatrix.needsUpdate = true;
  }, [tableStates, dummy, legDummy, zeroMatrix]);

  return (
    <group>
      <instancedMesh ref={frameRef} args={[undefined, undefined, maxLegs]} frustumCulled={false} castShadow={false}>
        <cylinderGeometry args={[0.014, 0.012, 1, 5]} />
        <meshStandardMaterial color="#3A3532" metalness={0.75} roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={cushionRef} args={[undefined, undefined, maxChairs]} frustumCulled={false} castShadow={false} receiveShadow>
        <boxGeometry args={[0.42, 0.05, 0.42]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={backRef} args={[undefined, undefined, maxChairs]} frustumCulled={false} castShadow={false}>
        <boxGeometry args={[0.42, 0.22, 0.036]} />
        <meshStandardMaterial color="#C89B6C" roughness={0.72} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Curved Tableware + Dynamic Laptop & Steam Props (castShadow = false)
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
  const mugGeo = useMemo(() => createMugBodyGeometry(), []);
  const glassGeo = useMemo(() => createGlassGeometry(), []);
  const handleGeo = useMemo(() => new THREE.TorusGeometry(0.022, 0.006, 5, 9, Math.PI), []);

  useEffect(() => {
    return () => {
      plateGeo.dispose();
      bowlGeo.dispose();
      mugGeo.dispose();
      glassGeo.dispose();
      handleGeo.dispose();
    };
  }, [plateGeo, bowlGeo, mugGeo, glassGeo, handleGeo]);

  const plateRef = useRef<THREE.InstancedMesh>(null);
  const bowlRef = useRef<THREE.InstancedMesh>(null);
  const mugRef = useRef<THREE.InstancedMesh>(null);
  const handleRef = useRef<THREE.InstancedMesh>(null);
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const napkinRef = useRef<THREE.InstancedMesh>(null);
  const steamRef = useRef<THREE.InstancedMesh>(null);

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

  const lowYieldTables = useMemo(
    () => tableStates.filter((x) => x.display === "LOW_YIELD"),
    [tableStates],
  );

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
        !handleRef.current ||
        !glassRef.current ||
        !napkinRef.current
      ) {
        return;
      }

      let pIdx = 0;
      let bIdx = 0;
      let mIdx = 0;
      let gIdx = 0;
      let nIdx = 0;
      const y = METRIC.TABLETOP_Y;

      const placeMug = (mx: number, mz: number, yaw: number, color: THREE.Color) => {
        if (mIdx >= maxItems) return;
        dummy.position.set(mx, y, mz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mugRef.current!.setMatrixAt(mIdx, dummy.matrix);
        mugRef.current!.setColorAt(mIdx, color);

        const handleRadiusOffset = 0.041;
        const hx = mx + Math.cos(yaw) * handleRadiusOffset;
        const hz = mz - Math.sin(yaw) * handleRadiusOffset;
        dummy.position.set(hx, y + 0.052, hz);
        dummy.rotation.set(0, yaw, -Math.PI / 2);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        handleRef.current!.setMatrixAt(mIdx, dummy.matrix);
        handleRef.current!.setColorAt(mIdx, color);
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
        }
      }

      for (let k = pIdx; k < maxItems; k++) plateRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = bIdx; k < maxItems; k++) bowlRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = mIdx; k < maxItems; k++) {
        mugRef.current.setMatrixAt(k, zeroMatrix);
        handleRef.current.setMatrixAt(k, zeroMatrix);
      }
      for (let k = gIdx; k < maxItems; k++) glassRef.current.setMatrixAt(k, zeroMatrix);
      for (let k = nIdx; k < maxTables; k++) napkinRef.current.setMatrixAt(k, zeroMatrix);

      plateRef.current.instanceMatrix.needsUpdate = true;
      if (plateRef.current.instanceColor) plateRef.current.instanceColor.needsUpdate = true;
      bowlRef.current.instanceMatrix.needsUpdate = true;
      if (bowlRef.current.instanceColor) bowlRef.current.instanceColor.needsUpdate = true;
      mugRef.current.instanceMatrix.needsUpdate = true;
      if (mugRef.current.instanceColor) mugRef.current.instanceColor.needsUpdate = true;
      handleRef.current.instanceMatrix.needsUpdate = true;
      if (handleRef.current.instanceColor) handleRef.current.instanceColor.needsUpdate = true;
      glassRef.current.instanceMatrix.needsUpdate = true;
      napkinRef.current.instanceMatrix.needsUpdate = true;
    };
  }, [dummy, zeroMatrix, maxItems, maxTables]);

  useEffect(() => {
    rebuildTablewareMatrices(tableStates, hiddenDirtyTableIdsRef.current);
    lastHiddenKeyRef.current = Array.from(hiddenDirtyTableIdsRef.current).sort().join(",");
  }, [tableStates, hiddenDirtyTableIdsRef, rebuildTablewareMatrices]);

  useFrame((state) => {
    const hiddenKey = Array.from(hiddenDirtyTableIdsRef.current).sort().join(",");
    if (hiddenKey !== lastHiddenKeyRef.current) {
      lastHiddenKeyRef.current = hiddenKey;
      rebuildTablewareMatrices(statesRef.current, hiddenDirtyTableIdsRef.current);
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
        <meshStandardMaterial color="#FFFFFF" roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={handleRef} args={[handleGeo, undefined, maxItems]} castShadow={false}>
        <meshStandardMaterial color="#FFFFFF" roughness={0.32} />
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

      {lowYieldTables.map(({ table }) => {
        const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
        return (
          <group key={table.id} position={[tx - 0.05, METRIC.TABLETOP_Y, tz - 0.06]} rotation={[0, 0.08, 0]}>
            <mesh position={[0, 0.008, 0]} castShadow={false}>
              <boxGeometry args={[0.31, 0.014, 0.21]} />
              <meshStandardMaterial color="#C9CDD2" metalness={0.72} roughness={0.28} />
            </mesh>
            <mesh position={[0, 0.016, 0.01]} castShadow={false}>
              <boxGeometry args={[0.26, 0.003, 0.12]} />
              <meshStandardMaterial color="#27272A" roughness={0.7} />
            </mesh>
            <group position={[0, 0.014, 0.1]} rotation={[-0.36, 0, 0]}>
              <mesh position={[0, 0.105, 0]} castShadow={false}>
                <boxGeometry args={[0.31, 0.21, 0.01]} />
                <meshStandardMaterial color="#C9CDD2" metalness={0.72} roughness={0.28} />
              </mesh>
              <mesh position={[0, 0.105, -0.006]} castShadow={false}>
                <planeGeometry args={[0.285, 0.185]} />
                <meshStandardMaterial
                  color="#EEF2FF"
                  emissive="#818CF8"
                  emissiveIntensity={0.38}
                  roughness={0.2}
                />
              </mesh>
            </group>
          </group>
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Open Espresso Bar & Kitchen Pass (backlit cup shelf & counter preserved)
// ---------------------------------------------------------------------------
function EspressoKitchenPass({
  oakColor,
  oakRoughness,
}: {
  oakColor?: THREE.CanvasTexture;
  oakRoughness?: THREE.CanvasTexture;
}) {
  const cupsRef = useRef<THREE.InstancedMesh>(null);
  const pastriesRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (cupsRef.current) {
      let idx = 0;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 5; col++) {
          dummy.position.set(2.05 + col * 0.28, 1.88 + row * 0.34, -5.16);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          cupsRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      cupsRef.current.instanceMatrix.needsUpdate = true;
    }
    if (pastriesRef.current) {
      const xs = [-0.32, -0.1, 0.12, 0.32];
      xs.forEach((px, i) => {
        dummy.position.set(3.65 + px, METRIC.COUNTER_Y + 0.085, -4.23 + (i % 2 === 0 ? -0.06 : 0.08));
        dummy.rotation.set(0, 0.2 * i, Math.PI / 2);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pastriesRef.current!.setMatrixAt(i, dummy.matrix);
      });
      pastriesRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [dummy]);

  return (
    <group>
      <mesh position={[3.35, 0.47, -4.25]} castShadow receiveShadow>
        <boxGeometry args={[4.6, 0.94, 0.95]} />
        <meshStandardMaterial
          map={oakColor}
          roughnessMap={oakRoughness}
          roughness={oakRoughness ? 1.0 : 0.72}
          color={oakColor ? "#FFFFFF" : "#D4A97A"}
        />
      </mesh>
      <mesh position={[3.35, 0.97, -4.25]} castShadow receiveShadow>
        <boxGeometry args={[4.74, 0.06, 1.08]} />
        <meshStandardMaterial color="#F4F1EA" roughness={0.42} />
      </mesh>

      {/* Brushed-steel espresso machine */}
      <group position={[2.25, METRIC.COUNTER_Y, -4.28]}>
        <mesh position={[0, 0.22, -0.05]} castShadow>
          <boxGeometry args={[0.76, 0.44, 0.44]} />
          <meshStandardMaterial color="#D4D6D9" metalness={0.82} roughness={0.24} />
        </mesh>
        <mesh position={[0, 0.46, -0.05]} castShadow={false}>
          <boxGeometry args={[0.72, 0.04, 0.4]} />
          <meshStandardMaterial color="#27272A" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[0, 0.02, 0.18]} castShadow={false}>
          <boxGeometry args={[0.72, 0.04, 0.16]} />
          <meshStandardMaterial color="#71717A" metalness={0.78} roughness={0.3} />
        </mesh>
      </group>

      {/* Glass pastry display case (transmission: 0) */}
      <group position={[3.65, METRIC.COUNTER_Y, -4.23]}>
        <mesh position={[0, 0.025, 0]} castShadow={false}>
          <boxGeometry args={[1.05, 0.05, 0.56]} />
          <meshStandardMaterial color="#D4A97A" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0.22, 0]} castShadow={false}>
          <boxGeometry args={[1.04, 0.36, 0.54]} />
          <meshStandardMaterial
            color="#FFFFFF"
            transparent
            opacity={0.22}
            roughness={0.1}
            metalness={0.15}
          />
        </mesh>
      </group>
      <instancedMesh ref={pastriesRef} args={[undefined, undefined, 4]} castShadow={false}>
        <capsuleGeometry args={[0.045, 0.06, 3, 6]} />
        <meshStandardMaterial color="#C6803E" roughness={0.78} />
      </instancedMesh>

      {/* Kitchen Pass Ticket Display */}
      <group position={[4.95, METRIC.COUNTER_Y, -4.15]}>
        <mesh position={[0, 0.02, 0]} castShadow={false}>
          <boxGeometry args={[0.24, 0.04, 0.22]} />
          <meshStandardMaterial color="#18181B" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.13, -0.02]} rotation={[-0.45, 0, 0]} castShadow={false}>
          <boxGeometry args={[0.28, 0.2, 0.024]} />
          <meshStandardMaterial color="#18181B" roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.13, -0.005]} rotation={[-0.45, 0, 0]} castShadow={false}>
          <planeGeometry args={[0.24, 0.16]} />
          <meshStandardMaterial color="#E0F2FE" emissive="#38BDF8" emissiveIntensity={0.28} />
        </mesh>
      </group>

      {/* Warm backlit wood wall shelving */}
      {[1.8, 2.14].map((sy) => (
        <group key={sy} position={[3.35, sy, -5.2]}>
          <mesh castShadow={false}>
            <boxGeometry args={[3.8, 0.045, 0.32]} />
            <meshStandardMaterial color="#D2A679" roughness={0.7} />
          </mesh>
          <mesh position={[0, -0.028, -0.08]} castShadow={false}>
            <boxGeometry args={[3.6, 0.015, 0.03]} />
            <meshStandardMaterial color="#FFE5B4" emissive="#FFD584" emissiveIntensity={1.1} />
          </mesh>
        </group>
      ))}
      <instancedMesh ref={cupsRef} args={[undefined, undefined, 10]} castShadow={false}>
        <cylinderGeometry args={[0.045, 0.04, 0.095, 7]} />
        <meshStandardMaterial color="#F7F4EE" roughness={0.35} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Instanced Architectural Wooden Wall Slats (1 draw call)
// ---------------------------------------------------------------------------
function WoodWallSlats() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 24;
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (!ref.current) return;
    for (let i = 0; i < count; i++) {
      dummy.position.set(-5.7 + i * 0.21, 1.85, -5.32);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ref.current.setMatrixAt(i, dummy.matrix);
    }
    ref.current.instanceMatrix.needsUpdate = true;
  }, [dummy]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} castShadow={false} receiveShadow>
      <boxGeometry args={[0.08, 3.4, 0.06]} />
      <meshStandardMaterial color="#CFA273" roughness={0.72} />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Instanced Landscaping (Trunks, Canopies, Ceramic Planters & Leaves = 4 draw calls total!)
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
  const trunksRef = useRef<THREE.InstancedMesh>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const potsRef = useRef<THREE.InstancedMesh>(null);
  const interiorLeavesRef = useRef<THREE.InstancedMesh>(null);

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
    if (trunksRef.current) {
      TREE_POSITIONS.forEach(({ pos, scale }, idx) => {
        dummy.position.set(pos[0], 0.9 * scale, pos[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        trunksRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      trunksRef.current.instanceMatrix.needsUpdate = true;
    }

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

    if (potsRef.current) {
      planters.forEach(([px, py, pz], i) => {
        dummy.position.set(px, py + 0.22, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        potsRef.current!.setMatrixAt(i, dummy.matrix);
      });
      potsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (interiorLeavesRef.current) {
      let idx = 0;
      for (const [px, py, pz] of planters) {
        for (let l = 0; l < 7; l++) {
          const angle = (l / 7) * Math.PI * 2;
          dummy.position.set(px + Math.cos(angle) * 0.12, py + 0.58 + (l % 2) * 0.08, pz + Math.sin(angle) * 0.12);
          dummy.rotation.set(0.45, angle, 0);
          dummy.scale.set(0.08, 0.26, 0.02);
          dummy.updateMatrix();
          interiorLeavesRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      interiorLeavesRef.current.instanceMatrix.needsUpdate = true;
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
      <instancedMesh ref={trunksRef} args={[undefined, undefined, TREE_POSITIONS.length]} castShadow receiveShadow>
        <cylinderGeometry args={[0.07, 0.14, 1.8, 7]} />
        <meshStandardMaterial color="#9E7654" roughness={0.92} />
      </instancedMesh>
      <group ref={canopyGroupRef}>
        <instancedMesh ref={foliageRef} args={[undefined, undefined, canopyTotal]} castShadow receiveShadow>
          <icosahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
        </instancedMesh>
      </group>
      <instancedMesh ref={potsRef} args={[undefined, undefined, planters.length]} castShadow receiveShadow>
        <cylinderGeometry args={[0.24, 0.18, 0.44, 10]} />
        <meshStandardMaterial color="#EAE5DC" roughness={0.68} />
      </instancedMesh>
      <instancedMesh ref={interiorLeavesRef} args={[undefined, undefined, planters.length * 7]} castShadow={false}>
        <sphereGeometry args={[1, 5, 4]} />
        <meshStandardMaterial color="#679180" roughness={0.78} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Main RestaurantInterior Architectural Shell & Furnishings
// ---------------------------------------------------------------------------
export default function RestaurantInterior({
  roofOpen,
  hiddenDirtyTableIdsRef,
}: {
  station?: number;
  roofOpen: boolean;
  hiddenDirtyTableIdsRef: React.MutableRefObject<Set<string>>;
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
      {/* Seamless sunlit alabaster studio horizon plane */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 0]} receiveShadow>
        <planeGeometry args={[90, 90]} />
        <meshStandardMaterial color="#F5F3EE" roughness={0.98} />
      </mesh>

      {/* Exterior brushed-concrete patio slab & architectural curb */}
      <mesh position={[0, -0.09, 0.4]} receiveShadow>
        <boxGeometry args={[18.8, 0.14, 16.4]} />
        <meshStandardMaterial
          map={textures?.concreteColor}
          roughnessMap={textures?.concreteRoughness}
          roughness={textures ? 1.0 : 0.88}
          color={textures ? "#FFFFFF" : "#E5E3DD"}
        />
      </mesh>
      <mesh position={[0, -0.16, 8.65]} receiveShadow>
        <boxGeometry args={[19.0, 0.08, 0.18]} />
        <meshStandardMaterial color="#D6D3CB" roughness={0.9} />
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

      {/* Architectural Plaster Walls */}
      <mesh position={[0, 1.86, -5.47]} castShadow receiveShadow>
        <boxGeometry args={[12.8, 3.72, 0.24]} />
        <meshStandardMaterial
          map={textures?.plasterColor}
          roughnessMap={textures?.plasterRoughness}
          roughness={textures ? 1.0 : 0.9}
          color={textures ? "#FFFFFF" : "#F6F4EE"}
        />
      </mesh>
      <mesh position={[-6.3, 1.86, -0.35]} castShadow receiveShadow>
        <boxGeometry args={[0.24, 3.72, 10.4]} />
        <meshStandardMaterial
          map={textures?.plasterColor}
          roughnessMap={textures?.plasterRoughness}
          roughness={textures ? 1.0 : 0.9}
          color={textures ? "#FFFFFF" : "#F3F0EA"}
        />
      </mesh>
      <mesh position={[6.3, 1.86, -2.25]} castShadow receiveShadow>
        <boxGeometry args={[0.24, 3.72, 6.6]} />
        <meshStandardMaterial
          map={textures?.plasterColor}
          roughnessMap={textures?.plasterRoughness}
          roughness={textures ? 1.0 : 0.9}
          color={textures ? "#FFFFFF" : "#F3F0EA"}
        />
      </mesh>

      <WoodWallSlats />

      {/* Minimalist Storefront Glass (lightweight standard shader) + Instanced Mullions */}
      <mesh position={[0, 1.84, 4.74]} castShadow={false}>
        <boxGeometry args={[12.2, 3.56, 0.04]} />
        <meshStandardMaterial
          color="#FFFFFF"
          transparent
          opacity={0.22}
          roughness={0.1}
          metalness={0.15}
        />
      </mesh>
      <InstancedMullions />
      <mesh position={[-1.54, 2.52, 4.8]} castShadow={false}>
        <boxGeometry args={[2.1, 0.09, 0.14]} />
        <meshStandardMaterial color="#EA580C" roughness={0.45} />
      </mesh>

      {/* Grounded Cashier / Manager POS Counter */}
      <CashierPosCounter oakColor={textures?.oakColor} oakRoughness={textures?.oakRoughness} />

      {/* Open Espresso & Kitchen Pass */}
      <EspressoKitchenPass oakColor={textures?.oakColor} oakRoughness={textures?.oakRoughness} />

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

      {/* Detachable Cutaway Roof */}
      <CutawayRoof open={roofOpen} />
    </group>
  );
}
