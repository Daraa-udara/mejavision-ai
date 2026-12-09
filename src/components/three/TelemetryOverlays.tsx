"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { AlertTriangle } from "lucide-react";
import { useFloorStore } from "@/store/useFloorStore";
import { getDisplayStatus, getStatusMeta, tableDwellMinutes } from "@/lib/status";
import { activeTimerMs } from "@/lib/stateMachine";
import { formatClock, formatIdrShort } from "@/lib/economics";
import { CASHIER_STATION, TABLE_COORDS } from "./RestaurantInterior";
import type { DisplayStatus, TableState } from "@/lib/types";

/**
 * Single Warm Terracotta (#EA580C) horizontal ring floating 0.12m above the POS terminal
 * (y = counterHeight + 0.12). Triggered via useFloorStore.subscribe() with zero React re-renders,
 * ignoring initial mount state, and expanding 0.05m -> 0.26m while fading opacity 0.75 -> 0 over 0.9s.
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
        // Restart cleanly from t = 0 even on rapid repeated approvals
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

    const p = pulseProgressRef.current / dur; // 0..1
    const eased = 1 - Math.pow(1 - p, 2);
    // Base ring outer radius = 0.26m -> scale from (0.05/0.26) to 1.0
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
      <ringGeometry args={[0.205, 0.26, 28]} />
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
 * Subtle animated pulsing floor ring strictly for URGENT (#DC2626) and LOW_YIELD (#7C3AED) tables.
 */
function PulsingFloorHalo({
  x,
  z,
  color,
  urgent,
}: {
  x: number;
  z: number;
  color: string;
  urgent: boolean;
}) {
  const ringRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const speed = urgent ? 3.2 : 2.0;
    const wave = (Math.sin(t * speed) + 1) * 0.5;
    if (ringRef.current) {
      const s = 1.0 + wave * (urgent ? 0.14 : 0.08);
      ringRef.current.scale.set(s, s, 1);
    }
    if (matRef.current) {
      matRef.current.opacity = urgent ? 0.25 + (1 - wave) * 0.45 : 0.16 + (1 - wave) * 0.26;
    }
  });

  return (
    <mesh
      ref={ringRef}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[x, 0.008, z]}
      castShadow={false}
    >
      <ringGeometry args={[0.78, 0.84, 24]} />
      <meshBasicMaterial ref={matRef} color={color} transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/**
 * Very subtle (opacity <= 0.08) downward scan pulse emitted ONLY over focal or URGENT tables.
 */
function SubtleScanPulse({
  x,
  z,
  color,
}: {
  x: number;
  z: number;
  color: string;
}) {
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((state) => {
    if (!matRef.current) return;
    const pulse = (Math.sin(state.clock.elapsedTime * 2.4) + 1) * 0.5;
    matRef.current.opacity = 0.025 + pulse * 0.05;
  });

  return (
    <mesh position={[x, 1.55, z]} castShadow={false}>
      <cylinderGeometry args={[0.14, 0.62, 3.05, 14, 1, true]} />
      <meshBasicMaterial
        ref={matRef}
        color={color}
        transparent
        opacity={0.05}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

/** Isolated leaf timer so 1 Hz clock updates NEVER re-render TelemetryOverlays or 3D brackets! */
function TablePillClock({
  table,
  display,
}: {
  table: TableState;
  display: DisplayStatus;
}) {
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  if (display === "AVAILABLE") return <span className="font-mono text-[10px] opacity-80">OPEN</span>;
  if (display === "LOW_YIELD") {
    const dwellMins = tableDwellMinutes(table, clock, settings);
    return (
      <span className="font-mono text-[10px] opacity-80">
        {dwellMins}m · {formatIdrShort(table.posBillIdr)}
      </span>
    );
  }
  return (
    <span className="font-mono text-[10px] opacity-80">
      {formatClock(activeTimerMs(table, clock))}
    </span>
  );
}

export default function TelemetryOverlays({
  station,
  roofOpen,
  showLabels,
}: {
  station: number;
  roofOpen: boolean;
  showLabels: boolean;
}) {
  const tables = useFloorStore((s) => s.tables);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);

  const bracketRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const maxSegments = 8 * 8;

  const tableEntries = useMemo(() => {
    const clockNow = useFloorStore.getState().clock;
    return tables.slice(0, 8).map((table: TableState) => ({
      table,
      display: getDisplayStatus(table, clockNow, settings, queueDepth),
    }));
  }, [tables, settings, queueDepth]);

  // Instanced crisp L-shaped floor perimeter brackets (unchanged for Meja 1-8)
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

    for (const { table, display } of tableEntries) {
      const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
      const color = new THREE.Color(getStatusMeta(display).hex);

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
  const scanTargets = useMemo(() => {
    if (!roofOpen || station === 0) return [];
    return tableEntries.filter(({ table, display }) => {
      if (display === "URGENT") return true;
      if (station === 2 && firstLowYield && table.id === firstLowYield.table.id) return true;
      return false;
    });
  }, [roofOpen, station, tableEntries, firstLowYield]);

  const labelsVisible = showLabels && roofOpen && station !== 0;

  return (
    <group>
      {/* Terracotta HITL Approval Pulse Ring floating 0.12m above POS terminal */}
      <PosApprovalPulseRing />

      {/* Instanced Crisp Floor Perimeter Brackets (1 draw call total, castShadow={false}) */}
      <instancedMesh ref={bracketRef} args={[undefined, undefined, maxSegments]} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0.85} />
      </instancedMesh>

      {/* Pulsing floor rings strictly for URGENT & LOW_YIELD states */}
      {tableEntries.map(({ table, display }) => {
        if (display !== "URGENT" && display !== "LOW_YIELD") return null;
        const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
        const meta = getStatusMeta(display);
        return (
          <PulsingFloorHalo
            key={`halo-${table.id}`}
            x={tx}
            z={tz}
            color={meta.hex}
            urgent={display === "URGENT"}
          />
        );
      })}

      {/* Minimalist Matte-White Ceiling CCTV Domes (left dome aligned with Cashier Counter / Zone A) */}
      {roofOpen && (
        <group>
          {[
            [CASHIER_STATION.x, 3.42, CASHIER_STATION.z + 1.0],
            [2.82, 3.42, 0.05],
          ].map((pos, i) => (
            <group key={i} position={pos as [number, number, number]}>
              <mesh castShadow={false}>
                <cylinderGeometry args={[0.16, 0.14, 0.06, 12]} />
                <meshStandardMaterial color="#F5F3EE" roughness={0.65} />
              </mesh>
              <mesh position={[0, -0.05, 0]} castShadow={false}>
                <sphereGeometry args={[0.095, 10, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]} />
                <meshStandardMaterial color="#18181B" roughness={0.22} metalness={0.3} />
              </mesh>
              <mesh position={[0.08, -0.02, 0.06]} castShadow={false}>
                <sphereGeometry args={[0.018, 6, 6]} />
                <meshBasicMaterial color="#10B981" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Subtle (opacity <= 0.08) downward scan pulse ONLY on active focal or URGENT tables */}
      {scanTargets.map(({ table, display }) => {
        const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
        const meta = getStatusMeta(display);
        return <SubtleScanPulse key={`scan-${table.id}`} x={tx} z={tz} color={meta.hex} />;
      })}

      {/* Compact Fixed-Screen-Size <Html> Pills (unchanged for Meja 1-8) */}
      {labelsVisible &&
        tableEntries.map(({ table, display }: { table: TableState; display: DisplayStatus }) => {
          const showForStation =
            station === 1 ||
            (station === 2 && (display === "LOW_YIELD" || table.id === firstLowYield?.table.id)) ||
            (station === 3 && (display === "DIRTY" || display === "URGENT" || display === "LOW_YIELD")) ||
            (station === 4 && (display === "LOW_YIELD" || table.id === "T2")) ||
            (station === 5 && (display === "URGENT" || display === "LOW_YIELD" || display === "DIRTY"));

          if (!showForStation) return null;

          const [tx, tz] = TABLE_COORDS[table.id] ?? [0, 0];
          const meta = getStatusMeta(display);
          const isUrgent = display === "URGENT";
          const isLowYield = display === "LOW_YIELD";

          return (
            <Html
              key={`tag-${table.id}`}
              position={[tx, 1.62, tz]}
              center
              zIndexRange={[18, 0]}
            >
              <div
                className={`pointer-events-none flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-tight shadow-sm ${
                  isUrgent
                    ? "border-red-600/80 bg-red-50/96 text-red-800"
                    : isLowYield
                      ? "border-violet-500/75 bg-violet-50/96 text-violet-900"
                      : "border-black/10 bg-white/95 text-zinc-900"
                }`}
              >
                {isUrgent ? (
                  <AlertTriangle className="h-2.5 w-2.5 text-red-600" />
                ) : (
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.hex }} />
                )}
                <span>{table.name}</span>
                <TablePillClock table={table} display={display} />
              </div>
            </Html>
          );
        })}
    </group>
  );
}
