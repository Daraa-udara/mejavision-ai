"use client";

import { type MutableRefObject, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus, getStatusMeta, tableDwellMinutes } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock, formatIdrShort } from "@/lib/economics";
import { CASHIER_STATION, TABLE_COORDS } from "./RestaurantInterior";
import { computeScrollChoreography, type ScrollChoreography } from "./TourZoomChoreography";
import type { DisplayStatus, TableState } from "@/lib/types";

const _overlayChoreo: ScrollChoreography = {
  doorOpen: 0,
  glassFade: 0,
  roofLift: 0,
  overlayOpacity: 1,
  interiorLightBoost: 1,
  heroHudOpacity: 1,
  guideHudOpacity: 0,
};

const _billboardRight = new THREE.Vector3();
const _billboardUp = new THREE.Vector3();

/**
 * Single Warm Terracotta (#EA580C) horizontal ring floating 0.12m above the POS terminal.
 * Triggered via useFloorStore.subscribe() with zero React re-renders.
 */
function PosApprovalPulseRing() {
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const pulseProgressRef = useRef<number>(-1);

  useEffect(() => {
    let prevLedger = useFloorStore.getState().ledger.length;
    let prevDispatches = useFloorStore.getState().activeDispatches.length;

    const unsub = useFloorStore.subscribe((state) => {
      const nextLedger = state.ledger.length;
      const nextDispatches = state.activeDispatches.length;
      if (nextLedger > prevLedger || nextDispatches > prevDispatches) {
        pulseProgressRef.current = 0;
      }
      prevLedger = nextLedger;
      prevDispatches = nextDispatches;
    });
    return unsub;
  }, []);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    const mat = matRef.current;
    if (!mesh || !mat) return;

    if (pulseProgressRef.current < 0) {
      mesh.visible = false;
      return;
    }

    const dur = 0.9;
    pulseProgressRef.current += Math.min(delta, 0.08);
    if (pulseProgressRef.current >= dur) {
      pulseProgressRef.current = -1;
      mesh.visible = false;
      return;
    }

    const p = pulseProgressRef.current / dur;
    const eased = 1 - Math.pow(1 - p, 2);
    const scale = THREE.MathUtils.lerp(0.05 / 0.26, 1.0, eased);
    mesh.visible = true;
    mesh.scale.set(scale, scale, 1);
    mat.opacity = 0.75 * (1 - p);
  });

  return (
    <mesh
      ref={meshRef}
      visible={false}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[CASHIER_STATION.posX, CASHIER_STATION.height + 0.12, CASHIER_STATION.posZ]}
      castShadow={false}
    >
      <ringGeometry args={[0.205, 0.26, 20]} />
      <meshBasicMaterial
        ref={matRef}
        color="#EA580C"
        transparent
        opacity={0}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

/**
 * Instanced pulsing floor rings for URGENT (#DC2626) and LOW_YIELD (#7C3AED) tables (1 draw call total).
 */
function InstancedPulsingHalos({
  entries,
  dampedProgressRef,
}: {
  entries: { id: string; x: number; z: number; color: string; urgent: boolean }[];
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const maxCount = 8;

  useEffect(() => {
    if (!ref.current) return;
    const col = new THREE.Color();
    for (let i = 0; i < entries.length && i < maxCount; i++) {
      ref.current.setColorAt(i, col.set(entries[i].color));
    }
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [entries]);

  useFrame((state) => {
    if (!ref.current || !matRef.current) return;
    const p = dampedProgressRef?.current ?? 0;
    const reveal = p > 0.001 ? computeScrollChoreography(p, _overlayChoreo).overlayOpacity : 1;
    const active = entries.length > 0 && reveal > 0.01;
    ref.current.visible = active;
    if (!active) return;

    const t = state.clock.elapsedTime;
    for (let i = 0; i < maxCount; i++) {
      if (i < entries.length) {
        const e = entries[i];
        const speed = e.urgent ? 3.2 : 2.0;
        const wave = (Math.sin(t * speed) + 1) * 0.5;
        const s = 1.0 + wave * (e.urgent ? 0.14 : 0.08);
        dummy.position.set(e.x, 0.008, e.z);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(s, s, 1);
        dummy.updateMatrix();
        ref.current.setMatrixAt(i, dummy.matrix);
      } else {
        ref.current.setMatrixAt(i, zeroMatrix);
      }
    }
    ref.current.instanceMatrix.needsUpdate = true;
    const pulseOp = 0.3 + ((Math.sin(t * 2.8) + 1) * 0.5) * 0.35;
    matRef.current.opacity = pulseOp * reveal;
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, maxCount]} frustumCulled={false} castShadow={false}>
      <ringGeometry args={[0.78, 0.84, 22]} />
      <meshBasicMaterial ref={matRef} color="#FFFFFF" transparent opacity={0.45} depthWrite={false} />
    </instancedMesh>
  );
}

/**
 * Instanced subtle downward scan pulses ONLY over active focal or URGENT tables (1 draw call total).
 */
function InstancedScanPulses({
  entries,
  dampedProgressRef,
}: {
  entries: { id: string; x: number; z: number; color: string }[];
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const zeroMatrix = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const maxCount = 8;

  useEffect(() => {
    if (!ref.current) return;
    const col = new THREE.Color();
    for (let i = 0; i < maxCount; i++) {
      if (i < entries.length) {
        const e = entries[i];
        dummy.position.set(e.x, 1.55, e.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        ref.current.setMatrixAt(i, dummy.matrix);
        ref.current.setColorAt(i, col.set(e.color));
      } else {
        ref.current.setMatrixAt(i, zeroMatrix);
      }
    }
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [entries, dummy, zeroMatrix]);

  useFrame((state) => {
    if (!ref.current || !matRef.current) return;
    const p = dampedProgressRef?.current ?? 0;
    const reveal = p > 0.001 ? computeScrollChoreography(p, _overlayChoreo).overlayOpacity : 1;
    const active = entries.length > 0 && reveal > 0.01;
    ref.current.visible = active;
    if (!active) return;
    const pulse = (Math.sin(state.clock.elapsedTime * 2.4) + 1) * 0.5;
    matRef.current.opacity = (0.025 + pulse * 0.05) * reveal;
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, maxCount]} frustumCulled={false} castShadow={false}>
      <cylinderGeometry args={[0.14, 0.62, 3.05, 12, 1, true]} />
      <meshBasicMaterial
        ref={matRef}
        color="#FFFFFF"
        transparent
        opacity={0.05}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

// ---------------------------------------------------------------------------
// Single-Draw-Call Batched WebGL Table Badge Atlas (ZERO DOM / ZERO <Html>!)
// Packs all 8 table pills into 1 shared 1024x256 CanvasTexture (4x2 grid)
// and 1 single billboarded BufferGeometry mesh (1 draw call instead of 8!).
// ---------------------------------------------------------------------------
const ATLAS_COLS = 4;
const ATLAS_ROWS = 2;
const CELL_W = 256;
const CELL_H = 64;
const BADGE_W = 1.62;
const BADGE_H = 0.36;

function drawBadgeCell(
  ctx: CanvasRenderingContext2D,
  cellIdx: number,
  name: string,
  clockText: string,
  dotHex: string,
  display: DisplayStatus,
) {
  const col = cellIdx % ATLAS_COLS;
  const row = Math.floor(cellIdx / ATLAS_COLS);
  const ox = col * CELL_W;
  const oy = row * CELL_H;
  ctx.clearRect(ox, oy, CELL_W, CELL_H);

  const isUrgent = display === "URGENT";
  const isLowYield = display === "LOW_YIELD";
  const bg = isUrgent ? "rgba(254, 242, 242, 0.96)" : isLowYield ? "rgba(245, 243, 255, 0.96)" : "rgba(255, 255, 255, 0.96)";
  const border = isUrgent ? "#DC2626" : isLowYield ? "#7C3AED" : "rgba(24, 24, 27, 0.18)";
  const textCol = isUrgent ? "#991B1B" : isLowYield ? "#4C1D95" : "#18181B";

  ctx.font = "700 20px system-ui, -apple-system, 'Segoe UI', sans-serif";
  const nameW = ctx.measureText(name).width;
  ctx.font = "600 17px ui-monospace, SFMono-Regular, monospace";
  const clkW = ctx.measureText(clockText).width;

  const pillW = Math.min(CELL_W - 8, Math.max(126, 48 + nameW + 10 + clkW));
  const pillH = 44;
  const px = ox + (CELL_W - pillW) / 2;
  const py = oy + (CELL_H - pillH) / 2;

  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();

  ctx.strokeStyle = border;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.fillStyle = dotHex;
  ctx.beginPath();
  ctx.arc(px + 18, py + pillH / 2, 5.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = textCol;
  ctx.textBaseline = "middle";
  ctx.font = "700 19px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText(name, px + 31, py + pillH / 2 + 1);

  ctx.globalAlpha = 0.82;
  ctx.font = "600 16px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(clockText, px + 31 + nameW + 8, py + pillH / 2 + 1);
  ctx.globalAlpha = 1;
}

function BatchedTableBadges({
  badges,
  dampedProgressRef,
}: {
  badges: { table: TableState; display: DisplayStatus; x: number; z: number }[];
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const lastSigRef = useRef("");
  const lastCheckMsRef = useRef(0);

  const { canvas, ctx, tex, geo, posArr } = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = ATLAS_COLS * CELL_W;
    c.height = ATLAS_ROWS * CELL_H;
    const context = c.getContext("2d")!;
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;

    // Pre-allocate 8 quads (8 * 4 vertices, 8 * 6 indices)
    const maxQuads = 8;
    const positions = new Float32Array(maxQuads * 4 * 3);
    const uvs = new Float32Array(maxQuads * 4 * 2);
    const indices: number[] = [];

    for (let q = 0; q < maxQuads; q++) {
      const col = q % ATLAS_COLS;
      const row = Math.floor(q / ATLAS_COLS);
      const u0 = col / ATLAS_COLS;
      const u1 = (col + 1) / ATLAS_COLS;
      // Canvas Y=0 is top -> Three.js UV V=1 is top
      const vTop = 1 - row / ATLAS_ROWS;
      const vBot = 1 - (row + 1) / ATLAS_ROWS;

      const vb = q * 4;
      uvs[(vb + 0) * 2] = u0;
      uvs[(vb + 0) * 2 + 1] = vBot;
      uvs[(vb + 1) * 2] = u1;
      uvs[(vb + 1) * 2 + 1] = vBot;
      uvs[(vb + 2) * 2] = u1;
      uvs[(vb + 2) * 2 + 1] = vTop;
      uvs[(vb + 3) * 2] = u0;
      uvs[(vb + 3) * 2 + 1] = vTop;

      indices.push(vb, vb + 1, vb + 2, vb, vb + 2, vb + 3);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    return { canvas: c, ctx: context, tex: texture, geo: geometry, posArr: positions };
  }, []);

  useEffect(() => {
    return () => {
      tex.dispose();
      geo.dispose();
      canvas.width = 1;
      canvas.height = 1;
    };
  }, [tex, geo, canvas]);

  // Force redraw on next frame whenever badge list membership changes
  useEffect(() => {
    lastSigRef.current = "";
  }, [badges]);

  useFrame((state) => {
    const mesh = meshRef.current;
    const mat = matRef.current;
    if (!mesh || !mat) return;

    const p = dampedProgressRef?.current ?? 0;
    const reveal = p > 0.001 ? computeScrollChoreography(p, _overlayChoreo).overlayOpacity : 1;
    const visible = badges.length > 0 && reveal > 0.02;
    mesh.visible = visible;
    mat.opacity = reveal;
    if (!visible) return;

    // Billboard all active quads to face the active camera (zero allocations)
    state.camera.matrixWorld.extractBasis(_billboardRight, _billboardUp, _billboardRight);
    // Re-extract cleanly: column 0 = right, column 1 = up
    const m = state.camera.matrixWorld.elements;
    const rx = m[0] * (BADGE_W * 0.5);
    const ry = m[1] * (BADGE_W * 0.5);
    const rz = m[2] * (BADGE_W * 0.5);
    const ux = m[4] * (BADGE_H * 0.5);
    const uy = m[5] * (BADGE_H * 0.5);
    const uz = m[6] * (BADGE_H * 0.5);

    const count = Math.min(8, badges.length);
    for (let i = 0; i < count; i++) {
      const cx = badges[i].x;
      const cy = 1.66;
      const cz = badges[i].z;
      const base = i * 12;
      // BL
      posArr[base + 0] = cx - rx - ux;
      posArr[base + 1] = cy - ry - uy;
      posArr[base + 2] = cz - rz - uz;
      // BR
      posArr[base + 3] = cx + rx - ux;
      posArr[base + 4] = cy + ry - uy;
      posArr[base + 5] = cz + rz - uz;
      // TR
      posArr[base + 6] = cx + rx + ux;
      posArr[base + 7] = cy + ry + uy;
      posArr[base + 8] = cz + rz + uz;
      // TL
      posArr[base + 9] = cx - rx + ux;
      posArr[base + 10] = cy - ry + uy;
      posArr[base + 11] = cz - rz + uz;
    }
    geo.setDrawRange(0, count * 6);
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Redraw atlas at most every 500ms AND only when text/status changed
    const nowMs = state.clock.elapsedTime * 1000;
    if (lastSigRef.current && nowMs - lastCheckMsRef.current < 500) return;
    lastCheckMsRef.current = nowMs;

    const st = useFloorStore.getState();
    let sig = "";
    const resolved: { name: string; clk: string; hex: string; display: DisplayStatus }[] = [];
    for (let i = 0; i < count; i++) {
      const b = badges[i];
      const liveTable = st.tables.find((t) => t.id === b.table.id) ?? b.table;
      let clkText = "OPEN";
      if (b.display === "LOW_YIELD") {
        clkText = `${tableDwellMinutes(liveTable, st.clock, st.settings)}m ${formatIdrShort(liveTable.posBillIdr)}`;
      } else if (b.display !== "AVAILABLE") {
        clkText = formatClock(activeTimerMs(liveTable, st.clock));
      }
      sig += `${liveTable.name}|${b.display}|${clkText};`;
      resolved.push({ name: liveTable.name, clk: clkText, hex: getStatusMeta(b.display).hex, display: b.display });
    }
    if (sig === lastSigRef.current) return;
    lastSigRef.current = sig;

    for (let i = 0; i < resolved.length; i++) {
      drawBadgeCell(ctx, i, resolved[i].name, resolved[i].clk, resolved[i].hex, resolved[i].display);
    }
    tex.needsUpdate = true;
  });

  return (
    <mesh ref={meshRef} geometry={geo} frustumCulled={false} renderOrder={20}>
      <meshBasicMaterial ref={matRef} map={tex} transparent depthTest={false} depthWrite={false} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Merged Instanced Ceiling CCTV Domes (1 single draw call for all domes!)
// ---------------------------------------------------------------------------
const CCTV_DOMES: [number, number, number][] = [
  [CASHIER_STATION.x, 3.42, CASHIER_STATION.z + 1.0],
  [2.82, 3.42, 0.05],
];

function createCctvDomeGeometry(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(0.16, 0.14, 0.06, 10);
  const lens = new THREE.SphereGeometry(0.095, 10, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const parts = [
    { geo: base, color: "#F5F3EE", offset: [0, 0, 0] as [number, number, number] },
    { geo: lens, color: "#18181B", offset: [0, -0.05, 0] as [number, number, number] },
  ];
  let totalVerts = 0;
  const prepared = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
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
  base.dispose();
  lens.dispose();
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return merged;
}

function InstancedCctvDomes({
  roofOpen,
  dampedProgressRef,
}: {
  roofOpen: boolean;
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const domeGeo = useMemo(() => createCctvDomeGeometry(), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => () => domeGeo.dispose(), [domeGeo]);

  useEffect(() => {
    if (!ref.current) return;
    CCTV_DOMES.forEach(([x, y, z], i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ref.current!.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  }, [dummy]);

  useFrame(() => {
    if (!ref.current) return;
    const p = dampedProgressRef?.current ?? 0;
    ref.current.visible = p > 0.001 ? p > 0.25 : roofOpen;
  });

  return (
    <instancedMesh ref={ref} args={[domeGeo, undefined, CCTV_DOMES.length]} visible={roofOpen} castShadow={false}>
      <meshStandardMaterial vertexColors roughness={0.42} metalness={0.18} />
    </instancedMesh>
  );
}

export default function TelemetryOverlays({
  station,
  roofOpen,
  showLabels,
  dampedProgressRef,
  scrollOverlaysVisible = false,
  scrollActive = false,
}: {
  station: number;
  roofOpen: boolean;
  showLabels: boolean;
  dampedProgressRef?: MutableRefObject<number>;
  scrollOverlaysVisible?: boolean;
  scrollActive?: boolean;
}) {
  const tables = useFloorStore((s) => s.tables);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  const bracketRef = useRef<THREE.InstancedMesh>(null);
  const bracketMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const maxSegments = 8 * 8;

  useFrame(() => {
    if (!bracketRef.current || !bracketMatRef.current) return;
    const p = dampedProgressRef?.current ?? 0;
    const reveal = p > 0.001 ? computeScrollChoreography(p, _overlayChoreo).overlayOpacity : 1;
    bracketRef.current.visible = reveal > 0.01;
    bracketMatRef.current.opacity = 0.85 * reveal;
  });

  const tableEntries = useMemo(() => {
    const clockNow = useFloorStore.getState().clock;
    return tables.slice(0, 8).map((table: TableState) => ({
      table,
      display: getDisplayStatus(table, clockNow, settings, queueDepth),
    }));
  }, [tables, settings, queueDepth]);

  useEffect(() => {
    if (!bracketRef.current) return;
    const halfW = 0.68;
    const halfD = 0.62;
    const armLen = 0.22;
    const barThick = 0.028;
    const y = 0.006;

    let idx = 0;
    const corners: [number, number][] = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    const color = new THREE.Color();

    for (const { table, display } of tableEntries) {
      const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
      color.set(getStatusMeta(display).hex);

      for (const [sx, sz] of corners) {
        const cx = tx + sx * halfW;
        const cz = tz + sz * halfD;

        dummy.position.set(cx - sx * (armLen / 2), y, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(armLen, 0.004, barThick);
        dummy.updateMatrix();
        bracketRef.current.setMatrixAt(idx, dummy.matrix);
        bracketRef.current.setColorAt(idx, color);
        idx++;

        dummy.position.set(cx, y, cz - sz * (armLen / 2));
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(barThick, 0.004, armLen);
        dummy.updateMatrix();
        bracketRef.current.setMatrixAt(idx, dummy.matrix);
        bracketRef.current.setColorAt(idx, color);
        idx++;
      }
    }

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let k = idx; k < maxSegments; k++) {
      bracketRef.current.setMatrixAt(k, zero);
    }

    bracketRef.current.instanceMatrix.needsUpdate = true;
    if (bracketRef.current.instanceColor) bracketRef.current.instanceColor.needsUpdate = true;
  }, [tableEntries, dummy, maxSegments]);

  const firstLowYield = tableEntries.find((e) => e.display === "LOW_YIELD");
  const effectiveInside = scrollActive || (roofOpen && station !== 0);

  const haloEntries = useMemo(() => {
    const out: { id: string; x: number; z: number; color: string; urgent: boolean }[] = [];
    for (const { table, display } of tableEntries) {
      if (display !== "URGENT" && display !== "LOW_YIELD") continue;
      const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
      out.push({ id: table.id, x: tx, z: tz, color: getStatusMeta(display).hex, urgent: display === "URGENT" });
    }
    return out;
  }, [tableEntries]);

  const scanEntries = useMemo(() => {
    if (!effectiveInside) return [];
    const out: { id: string; x: number; z: number; color: string }[] = [];
    for (const { table, display } of tableEntries) {
      const hit =
        display === "URGENT" ||
        (station === 2 && firstLowYield && table.id === firstLowYield.table.id);
      if (!hit) continue;
      const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
      out.push({ id: table.id, x: tx, z: tz, color: getStatusMeta(display).hex });
    }
    return out;
  }, [effectiveInside, station, tableEntries, firstLowYield]);

  const badgeEntries = useMemo(() => {
    if (!showLabels || !effectiveInside) return [];
    const out: { table: TableState; display: DisplayStatus; x: number; z: number }[] = [];
    for (const { table, display } of tableEntries) {
      const showForStation =
        (scrollActive && station === 0) ||
        station === 1 ||
        (station === 2 && (display === "LOW_YIELD" || table.id === firstLowYield?.table.id)) ||
        (station === 3 && (display === "DIRTY" || display === "URGENT" || display === "LOW_YIELD")) ||
        (station === 4 && (display === "LOW_YIELD" || table.id === "T2")) ||
        (station === 5 && (display === "URGENT" || display === "LOW_YIELD" || display === "DIRTY"));
      if (!showForStation) continue;
      const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
      out.push({ table, display, x: tx, z: tz });
    }
    return out;
  }, [showLabels, effectiveInside, tableEntries, scrollActive, station, firstLowYield]);

  return (
    <group>
      {/* Terracotta HITL Approval Pulse Ring (hidden except for 0.9s after approval) */}
      <PosApprovalPulseRing />

      {/* 1. Instanced Crisp Floor Perimeter Brackets (1 draw call) */}
      <instancedMesh ref={bracketRef} args={[undefined, undefined, maxSegments]} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial ref={bracketMatRef} color="#FFFFFF" transparent opacity={0.85} depthWrite={false} />
      </instancedMesh>

      {/* 2. Instanced Pulsing Floor Halos (1 draw call) */}
      <InstancedPulsingHalos entries={haloEntries} dampedProgressRef={dampedProgressRef} />

      {/* 3. Pre-warmed Instanced Ceiling CCTV Domes (1 draw call, visibility gated via ref — zero mid-scroll mount!) */}
      <InstancedCctvDomes roofOpen={roofOpen} dampedProgressRef={dampedProgressRef} />

      {/* 4. Instanced Subtle Downward Scan Pulses (1 draw call) */}
      <InstancedScanPulses entries={scanEntries} dampedProgressRef={dampedProgressRef} />

      {/* 5. Single-Draw-Call Batched WebGL Table Badge Atlas (1 draw call, zero DOM portals) */}
      <BatchedTableBadges badges={badgeEntries} dampedProgressRef={dampedProgressRef} />
    </group>
  );
}
