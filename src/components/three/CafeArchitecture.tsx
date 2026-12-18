"use client";

import { type MutableRefObject, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { computeScrollChoreography, type ScrollChoreography } from "./TourZoomChoreography";

const _archChoreo: ScrollChoreography = {
  doorOpen: 0,
  glassFade: 0,
  roofLift: 0,
  overlayOpacity: 1,
  interiorLightBoost: 1,
  heroHudOpacity: 1,
  guideHudOpacity: 0,
};

type BoxSpec = {
  pos: [number, number, number];
  scale: [number, number, number];
  rot?: [number, number, number];
  color?: string;
};

function populateBoxes(
  mesh: THREE.InstancedMesh | null,
  specs: BoxSpec[],
  dummy: THREE.Object3D,
) {
  if (!mesh) return;
  const col = new THREE.Color();
  let hasColors = false;
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
    if (s.rot) dummy.rotation.set(s.rot[0], s.rot[1], s.rot[2]);
    else dummy.rotation.set(0, 0, 0);
    dummy.scale.set(s.scale[0], s.scale[1], s.scale[2]);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (s.color) {
      mesh.setColorAt(i, col.set(s.color));
      hasColors = true;
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (hasColors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Procedural Canvas Textures for Crisp Exterior Signage & Chalkboard Menu
// ---------------------------------------------------------------------------
function createSignTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#18181B";
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = "rgba(212, 163, 115, 0.35)";
  ctx.fillRect(0, 0, c.width, 6);
  ctx.fillRect(0, c.height - 6, c.width, 6);

  const bx = 56;
  const by = 40;
  const bs = 112;
  ctx.fillStyle = "#EA580C";
  ctx.beginPath();
  ctx.roundRect(bx, by, bs, bs, 24);
  ctx.fill();

  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(bx + 22, by + 58);
  ctx.lineTo(bx + 42, by + 58);
  ctx.lineTo(bx + 54, by + 30);
  ctx.lineTo(bx + 68, by + 84);
  ctx.lineTo(bx + 80, by + 58);
  ctx.lineTo(bx + 92, by + 58);
  ctx.stroke();

  ctx.fillStyle = "#FAF8F4";
  ctx.font = "700 76px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("GTU", 200, 74);

  ctx.fillStyle = "#E7B98A";
  ctx.font = "600 34px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("GERADO TIMOTHY UDARA", 202, 138);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createMenuBoardTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 384;
  const ctx = c.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#222428";
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.strokeStyle = "#EA580C";
  ctx.lineWidth = 5;
  ctx.strokeRect(18, 18, c.width - 36, c.height - 36);

  ctx.fillStyle = "#F5E6D3";
  ctx.font = "700 28px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("TODAY'S", c.width / 2, 74);
  ctx.fillText("MENU", c.width / 2, 108);

  ctx.fillStyle = "#EA580C";
  ctx.fillRect(72, 128, c.width - 144, 4);

  ctx.fillStyle = "rgba(250, 248, 244, 0.85)";
  ctx.font = "500 18px system-ui, sans-serif";
  const lines = ["Matcha Latte", "Wagyu Donburi", "Signature Ramen", "Artisan Pastry", "Cold Brew"];
  lines.forEach((line, idx) => {
    ctx.fillText(line, c.width / 2, 174 + idx * 36);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Sculpted Detachable Cutaway Roof — Fully Instanced (~7 draw calls total!)
// ---------------------------------------------------------------------------
const ROOF_DECK_SPECS: BoxSpec[] = [
  // 4 roof deck perimeter slabs
  { pos: [0, 3.86, -4.0], scale: [13.4, 0.32, 3.5], color: "#EAE6DE" },
  { pos: [0, 3.86, 3.7], scale: [13.4, 0.32, 3.5], color: "#EAE6DE" },
  { pos: [-5.05, 3.86, -0.15], scale: [3.3, 0.32, 4.2], color: "#EAE6DE" },
  { pos: [4.85, 3.86, -0.15], scale: [3.7, 0.32, 4.2], color: "#EAE6DE" },
  // Cedar soffit + louver slats + HVAC concrete pad + planter soil
  { pos: [0, 3.69, 5.08], scale: [13.1, 0.05, 0.72], color: "#C89660" },
  { pos: [4.55, 4.07, -3.7], scale: [2.55, 0.1, 1.9], color: "#D5D0C7" },
  { pos: [5.75, 4.2, -3.7], scale: [0.06, 0.08, 1.84], color: "#B88B5D" },
  { pos: [5.75, 4.36, -3.7], scale: [0.06, 0.08, 1.84], color: "#B88B5D" },
  { pos: [5.75, 4.52, -3.7], scale: [0.06, 0.08, 1.84], color: "#B88B5D" },
  { pos: [4.01, 4.34, -3.75], scale: [0.88, 0.44, 0.88], color: "#C8C4BC" },
  { pos: [5.09, 4.34, -3.75], scale: [0.88, 0.44, 0.88], color: "#C8C4BC" },
  { pos: [4.5, 4.36, 4.35], scale: [3.24, 0.06, 0.48], color: "#5C493A" },
];

const ROOF_STEEL_SPECS: BoxSpec[] = [
  // 4 architectural parapet copings
  { pos: [0, 3.98, 5.45], scale: [13.66, 0.56, 0.22], color: "#222429" },
  { pos: [0, 4.02, -5.75], scale: [13.66, 0.46, 0.22], color: "#222429" },
  { pos: [-6.72, 4.02, -0.15], scale: [0.22, 0.46, 11.42], color: "#222429" },
  { pos: [6.72, 4.02, -0.15], scale: [0.22, 0.46, 11.42], color: "#222429" },
  // Terracotta fascia accents
  { pos: [2.6, 3.74, 5.57], scale: [7.8, 0.07, 0.04], color: "#EA580C" },
  { pos: [6.84, 3.82, 0.2], scale: [0.04, 0.08, 9.6], color: "#EA580C" },
  // Fascia sign backing box
  { pos: [-2.1, 4.08, 5.62], scale: [4.15, 0.72, 0.14], color: "#18181B" },
  // Skylight curb frame + spine + 4 mullions
  { pos: [-0.2, 4.12, -2.27], scale: [6.56, 0.24, 0.14], color: "#27292E" },
  { pos: [-0.2, 4.12, 1.97], scale: [6.56, 0.24, 0.14], color: "#27292E" },
  { pos: [-3.42, 4.12, -0.15], scale: [0.14, 0.24, 4.38], color: "#27292E" },
  { pos: [3.02, 4.12, -0.15], scale: [0.14, 0.24, 4.38], color: "#27292E" },
  { pos: [-0.2, 4.23, -0.15], scale: [6.4, 0.08, 0.09], color: "#27292E" },
  { pos: [-2.4, 4.22, -0.15], scale: [0.07, 0.08, 4.22], color: "#2F3238" },
  { pos: [-1.05, 4.22, -0.15], scale: [0.07, 0.08, 4.22], color: "#2F3238" },
  { pos: [0.3, 4.22, -0.15], scale: [0.07, 0.08, 4.22], color: "#2F3238" },
  { pos: [1.65, 4.22, -0.15], scale: [0.07, 0.08, 4.22], color: "#2F3238" },
  // Mechanical screen walls + rooftop planter box + soffit LED accents
  { pos: [4.55, 4.36, -2.78], scale: [2.46, 0.56, 0.06], color: "#3A3D44" },
  { pos: [3.35, 4.36, -3.7], scale: [0.06, 0.56, 1.84], color: "#3A3D44" },
  { pos: [4.5, 4.22, 4.35], scale: [3.4, 0.32, 0.62], color: "#34373D" },
  ...[-5.0, -3.0, -1.0, 1.0, 3.0, 5.0].map((lx): BoxSpec => ({ pos: [lx, 3.66, 5.12], scale: [0.1, 0.02, 0.1], color: "#FFF4D6" })),
];

const ROOF_BUSH_XS = [-1.25, -0.62, 0, 0.65, 1.25];

export function SculptedCutawayRoof({
  open,
  dampedProgressRef,
}: {
  open: boolean;
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const deckRef = useRef<THREE.InstancedMesh>(null);
  const steelRef = useRef<THREE.InstancedMesh>(null);
  const bushRef = useRef<THREE.InstancedMesh>(null);
  const opacityRef = useRef(1);
  const lastAppliedFactorRef = useRef(-1);
  const trackedMatsRef = useRef<{ mat: THREE.Material; baseOpacity: number }[]>([]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const signTex = useMemo(() => createSignTexture(), []);

  useEffect(() => {
    return () => {
      signTex?.dispose();
    };
  }, [signTex]);

  useEffect(() => {
    populateBoxes(deckRef.current, ROOF_DECK_SPECS, dummy);
    populateBoxes(steelRef.current, ROOF_STEEL_SPECS, dummy);

    if (bushRef.current) {
      const colA = new THREE.Color("#7EA89A");
      const colB = new THREE.Color("#6D9789");
      ROOF_BUSH_XS.forEach((bx, i) => {
        const sc = 0.26 + (i % 2) * 0.04;
        dummy.position.set(4.5 + bx, 4.54 + (i % 2) * 0.06, 4.35 + (i % 2 === 0 ? 0.04 : -0.04));
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        bushRef.current!.setMatrixAt(i, dummy.matrix);
        bushRef.current!.setColorAt(i, i % 2 === 0 ? colA : colB);
      });
      bushRef.current.instanceMatrix.needsUpdate = true;
      if (bushRef.current.instanceColor) bushRef.current.instanceColor.needsUpdate = true;
    }
  }, [dummy]);

  // Collect every material inside the roof once so everything lifts & fades together.
  useEffect(() => {
    if (!groupRef.current) return;
    const seen = new Set<THREE.Material>();
    const list: { mat: THREE.Material; baseOpacity: number }[] = [];
    groupRef.current.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const raw = (obj as THREE.Mesh).material;
        const mats = Array.isArray(raw) ? raw : [raw];
        for (const mat of mats) {
          if (mat && !seen.has(mat)) {
            seen.add(mat);
            list.push({ mat, baseOpacity: mat.opacity });
          }
        }
      }
    });
    trackedMatsRef.current = list;
  }, [signTex]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const p = dampedProgressRef?.current ?? 0;

    let factor: number;
    if (p > 0.001) {
      computeScrollChoreography(p, _archChoreo);
      const lift = _archChoreo.roofLift;
      opacityRef.current = 1 - lift;
      factor = opacityRef.current;
      if (groupRef.current) {
        groupRef.current.position.y = lift * 8.6;
        groupRef.current.visible = factor > 0.02;
      }
    } else {
      const targetY = open ? 8.6 : 0;
      const targetOpacity = open ? 0 : 1;
      if (groupRef.current) {
        groupRef.current.position.y = THREE.MathUtils.damp(groupRef.current.position.y, targetY, 4.2, dt);
        groupRef.current.visible = opacityRef.current > 0.02;
      }
      opacityRef.current = THREE.MathUtils.damp(opacityRef.current, targetOpacity, 5.2, dt);
      factor = opacityRef.current;
    }

    if (Math.abs(factor - lastAppliedFactorRef.current) < 0.002) return;
    lastAppliedFactorRef.current = factor;

    for (const { mat, baseOpacity } of trackedMatsRef.current) {
      mat.opacity = baseOpacity * factor;
      const wantTransparent = baseOpacity < 0.99 || factor < 0.99;
      if (mat.transparent !== wantTransparent) {
        mat.transparent = wantTransparent;
      }
      mat.depthWrite = !wantTransparent;
    }
  });

  return (
    <group ref={groupRef}>
      {/* Instanced Roof Deck Slabs, Cedar Soffit, HVAC Pads & Louvers (1 draw call, single shadow caster) */}
      <instancedMesh ref={deckRef} args={[undefined, undefined, ROOF_DECK_SPECS.length]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.85} />
      </instancedMesh>

      {/* Instanced Charcoal Parapet Coping, Skylight Curb/Mullions, Terracotta Trim & Screens (1 draw call) */}
      <instancedMesh ref={steelRef} args={[undefined, undefined, ROOF_STEEL_SPECS.length]} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.5} metalness={0.3} />
      </instancedMesh>

      {/* Instanced Rooftop Planter Greenery (1 draw call) */}
      <instancedMesh ref={bushRef} args={[undefined, undefined, ROOF_BUSH_XS.length]} castShadow={false}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
      </instancedMesh>

      {/* Illuminated "GTU — Gerado Timothy Udara" Architectural Fascia Sign (1 draw call) */}
      {signTex && (
        <mesh position={[-2.1, 4.08, 5.695]} castShadow={false}>
          <planeGeometry args={[4.05, 0.66]} />
          <meshStandardMaterial
            map={signTex}
            emissive="#FFF5E6"
            emissiveMap={signTex}
            emissiveIntensity={0.35}
            roughness={0.35}
          />
        </mesh>
      )}

      {/* Central Atrium Skylight Glass Pane (1 draw call) */}
      <mesh position={[-0.2, 4.21, -0.15]} castShadow={false}>
        <boxGeometry args={[6.36, 0.03, 4.18]} />
        <meshStandardMaterial
          color="#D7E7F0"
          transparent
          opacity={0.34}
          depthWrite={false}
          roughness={0.12}
          metalness={0.25}
        />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Architectural Exterior Facade, Corner Glass Pavilion, Entryway & Patio (~14 draw calls!)
// ---------------------------------------------------------------------------
const FRONT_MULLION_XS = [-6.24, -4.45, -2.68, -0.42, 1.45, 3.85, 6.24];
const EAST_MULLION_ZS = [1.12, 2.94, 4.74];

const FACADE_STEEL_SPECS: BoxSpec[] = [
  // Front header & mid transom
  { pos: [0, 3.63, 4.76], scale: [12.82, 0.16, 0.16], color: "#23252A" },
  { pos: [0, 2.72, 4.76], scale: [12.6, 0.1, 0.13], color: "#23252A" },
  // 7 front mullions
  ...FRONT_MULLION_XS.map((mx): BoxSpec => ({ pos: [mx, 1.84, 4.76], scale: [0.11, 3.68, 0.14], color: "#23252A" })),
  // Kneewall steel caps
  { pos: [-4.46, 0.61, 4.75], scale: [3.56, 0.05, 0.16], color: "#23252A" },
  { pos: [2.91, 0.61, 4.75], scale: [6.66, 0.05, 0.16], color: "#23252A" },
  // Entrance canopy + terracotta lip
  { pos: [-1.55, 2.72, 5.3], scale: [2.56, 0.1, 1.02], color: "#23252A" },
  { pos: [-1.55, 2.72, 5.82], scale: [2.58, 0.11, 0.06], color: "#EA580C" },
  // East corner glass framing
  { pos: [6.3, 3.63, 2.93], scale: [0.16, 0.16, 3.74], color: "#23252A" },
  { pos: [6.3, 2.72, 2.93], scale: [0.13, 0.1, 3.62], color: "#23252A" },
  ...EAST_MULLION_ZS.map((mz): BoxSpec => ({ pos: [6.3, 1.84, mz], scale: [0.14, 3.68, 0.11], color: "#23252A" })),
  { pos: [6.3, 0.61, 2.93], scale: [0.16, 0.05, 3.66], color: "#23252A" },
  // East clerestory frame + 3 mullions + 2 wall sconce housings
  { pos: [6.48, 2.66, -1.8], scale: [0.12, 0.84, 3.24], color: "#23252A" },
  { pos: [6.548, 2.66, -2.78], scale: [0.03, 0.72, 0.05], color: "#23252A" },
  { pos: [6.548, 2.66, -1.8], scale: [0.03, 0.72, 0.05], color: "#23252A" },
  { pos: [6.548, 2.66, -0.82], scale: [0.03, 0.72, 0.05], color: "#23252A" },
  { pos: [6.46, 2.25, -4.78], scale: [0.12, 0.34, 0.12], color: "#1F2126" },
  { pos: [6.46, 2.25, 0.88], scale: [0.12, 0.34, 0.12], color: "#1F2126" },
  // Welcome mat + patio planter boxes + east clerestory glass tint + sconce bulbs
  { pos: [-1.55, -0.008, 5.16], scale: [1.95, 0.016, 0.68], color: "#34363C" },
  { pos: [3.85, 0.24, 7.5], scale: [4.4, 0.46, 0.38], color: "#2F3136" },
  { pos: [-4.85, 0.24, 7.1], scale: [2.3, 0.46, 0.42], color: "#2F3136" },
  { pos: [6.544, 2.66, -1.8], scale: [0.02, 0.66, 3.04], color: "#2E3B46" },
  { pos: [6.48, 2.43, -4.78], scale: [0.08, 0.04, 0.08], color: "#FFF3D1" },
  { pos: [6.48, 2.07, -4.78], scale: [0.08, 0.04, 0.08], color: "#FFF3D1" },
  { pos: [6.48, 2.43, 0.88], scale: [0.08, 0.04, 0.08], color: "#FFF3D1" },
  { pos: [6.48, 2.07, 0.88], scale: [0.08, 0.04, 0.08], color: "#FFF3D1" },
];

const FRONT_FLUTE_SPECS: BoxSpec[] = (() => {
  const out: BoxSpec[] = [];
  for (let x = -6.0; x <= -2.85; x += 0.24) {
    out.push({ pos: [x, 0.34, 4.81], scale: [0.05, 0.52, 0.04], color: "#B58454" });
  }
  for (let x = -0.25; x <= 6.0; x += 0.24) {
    out.push({ pos: [x, 0.34, 4.81], scale: [0.05, 0.52, 0.04], color: "#B58454" });
  }
  return out;
})();

const FACADE_WOOD_SPECS: BoxSpec[] = [
  // Front & east kneewalls + canopy soffit + east cedar backing + patio timber deck + east concrete planter + soil
  { pos: [-4.46, 0.3, 4.74], scale: [3.52, 0.6, 0.12], color: "#C89B6C" },
  { pos: [2.91, 0.3, 4.74], scale: [6.62, 0.6, 0.12], color: "#C89B6C" },
  { pos: [6.3, 0.3, 2.93], scale: [0.12, 0.6, 3.62], color: "#C89B6C" },
  { pos: [-1.55, 2.665, 5.3], scale: [2.44, 0.02, 0.94], color: "#C89660" },
  { pos: [6.42, 1.98, -1.8], scale: [0.04, 3.16, 5.3], color: "#2E2B28" },
  { pos: [6.8, 0.22, -1.85], scale: [0.64, 0.48, 5.6], color: "#DFDAD0" },
  { pos: [6.8, 0.45, -1.85], scale: [0.52, 0.06, 5.44], color: "#5C493A" },
  { pos: [0.2, -0.015, 6.2], scale: [12.4, 0.024, 2.75], color: "#CDB599" },
  // 24 east vertical cedar slats
  ...Array.from({ length: 24 }, (_, i): BoxSpec => ({
    pos: [6.44, 1.98, -4.25 + i * 0.215],
    scale: [0.06, 3.06, 0.11],
    color: "#C89867",
  })),
  // Front vertical wood flutes
  ...FRONT_FLUTE_SPECS,
  // Outdoor bistro chair cushions & wooden backs (4 chairs across 2 tables)
  ...[2.75, 4.95].flatMap((tx) =>
    [-0.58, 0.58].flatMap((cx): BoxSpec[] => [
      { pos: [tx + cx, 0.42, 6.38], scale: [0.36, 0.045, 0.36], color: "#3A3F45" },
      { pos: [tx + cx + (cx < 0 ? -0.16 : 0.16), 0.66, 6.38], scale: [0.035, 0.2, 0.36], color: "#C89B6C" },
    ]),
  ),
  // Wooden A-Frame chalkboard legs
  { pos: [0.754, 0.45, 5.647], scale: [0.52, 0.88, 0.04], rot: [-0.22, -0.26, 0], color: "#B58454" },
  { pos: [0.806, 0.45, 5.453], scale: [0.52, 0.88, 0.04], rot: [0.22, -0.26, 0], color: "#B58454" },
];

const PLANTER_BUSH_SPECS: { pos: [number, number, number]; scale: number; color: string }[] = [
  // East wall planter (6 bushes)
  ...[-2.2, -1.35, -0.5, 0.35, 1.2, 2.05].map((bz, i) => ({
    pos: [6.8, 0.66 + (i % 2) * 0.07, -1.85 + bz] as [number, number, number],
    scale: 0.28 + (i % 2) * 0.05,
    color: i % 2 === 0 ? "#7EA89A" : "#6B9687",
  })),
  // Right patio planter (5 bushes)
  ...[-1.7, -0.85, 0, 0.85, 1.7].map((bx, i) => ({
    pos: [3.85 + bx, 0.6, 7.5] as [number, number, number],
    scale: 0.22 + (i % 2) * 0.04,
    color: i % 2 === 0 ? "#7EA89A" : "#6D9789",
  })),
  // Left patio planter (3 bushes)
  ...[-0.7, 0, 0.7].map((bx, i) => ({
    pos: [-4.85 + bx, 0.6, 7.1] as [number, number, number],
    scale: 0.23 + (i % 2) * 0.04,
    color: i % 2 === 0 ? "#7EA89A" : "#6D9789",
  })),
];

const BISTRO_CYL_SPECS: { pos: [number, number, number]; scale: [number, number, number]; rot?: [number, number, number]; color: string }[] = [
  // 2 canopy tension rods
  { pos: [-2.67, 3.17, 5.24], scale: [0.014, 1.24, 0.014], rot: [0.76, 0, 0], color: "#27272A" },
  { pos: [-0.43, 3.17, 5.24], scale: [0.014, 1.24, 0.014], rot: [0.76, 0, 0], color: "#27272A" },
  // 2 bistro tabletops, stems, bases, cups & 4 chair stems
  ...[2.75, 4.95].flatMap((tx, idx) => [
    { pos: [tx, 0.72, 6.38] as [number, number, number], scale: [0.42, 0.04, 0.42] as [number, number, number], color: "#D4A97A" },
    { pos: [tx, 0.36, 6.38] as [number, number, number], scale: [0.052, 0.68, 0.052] as [number, number, number], color: "#27272A" },
    { pos: [tx, 0.02, 6.38] as [number, number, number], scale: [0.24, 0.04, 0.24] as [number, number, number], color: "#27272A" },
    { pos: [tx + (idx === 0 ? 0.12 : -0.1), 0.78, 6.44] as [number, number, number], scale: [0.036, 0.085, 0.036] as [number, number, number], color: idx === 0 ? "#FAF8F4" : "#D47B52" },
    { pos: [tx - 0.58, 0.21, 6.38] as [number, number, number], scale: [0.028, 0.42, 0.028] as [number, number, number], color: "#27272A" },
    { pos: [tx + 0.58, 0.21, 6.38] as [number, number, number], scale: [0.028, 0.42, 0.028] as [number, number, number], color: "#27272A" },
  ]),
];

const STOREFRONT_GLASS_SPECS: BoxSpec[] = [
  { pos: [-4.46, 2.12, 4.74], scale: [3.44, 2.98, 0.035] },
  { pos: [2.91, 2.12, 4.74], scale: [6.52, 2.98, 0.035] },
  { pos: [-1.55, 3.16, 4.74], scale: [2.2, 0.84, 0.035] },
  { pos: [6.3, 2.12, 2.93], scale: [0.035, 2.98, 3.54] },
];

/** Merge a sliding door leaf's stile, bottom rail, and brass pull handle into 1 geometry (saves 4 draw calls). */
function buildDoorFrameGeometry(sign: -1 | 1): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: string; offset: [number, number, number] }[] = [
    { geo: new THREE.BoxGeometry(0.028, 2.66, 0.08), color: "#23252A", offset: [sign * 0.014, 1.34, 0.01] },
    { geo: new THREE.BoxGeometry(1.09, 0.14, 0.08), color: "#23252A", offset: [sign * 0.545, 0.07, 0.01] },
    { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.64, 7), color: "#D9A86C", offset: [sign * 0.14, 1.18, 0.08] },
  ];

  let totalVerts = 0;
  const prepared = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    g.translate(p.offset[0], p.offset[1], p.offset[2]);
    totalVerts += g.attributes.position.count;
    p.geo.dispose();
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

export function CafeExteriorFacade({
  dampedProgressRef,
}: {
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const steelRef = useRef<THREE.InstancedMesh>(null);
  const woodRef = useRef<THREE.InstancedMesh>(null);
  const bushesRef = useRef<THREE.InstancedMesh>(null);
  const bistroCylRef = useRef<THREE.InstancedMesh>(null);
  const storefrontGlassRef = useRef<THREE.InstancedMesh>(null);

  const leftDoorLeafRef = useRef<THREE.Group>(null);
  const rightDoorLeafRef = useRef<THREE.Group>(null);
  const leftDoorGlassMeshRef = useRef<THREE.Mesh>(null);
  const rightDoorGlassMeshRef = useRef<THREE.Mesh>(null);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const menuTex = useMemo(() => createMenuBoardTexture(), []);
  const leftDoorFrameGeo = useMemo(() => buildDoorFrameGeometry(-1), []);
  const rightDoorFrameGeo = useMemo(() => buildDoorFrameGeometry(1), []);

  useEffect(() => {
    return () => {
      menuTex?.dispose();
      leftDoorFrameGeo.dispose();
      rightDoorFrameGeo.dispose();
    };
  }, [menuTex, leftDoorFrameGeo, rightDoorFrameGeo]);

  useEffect(() => {
    populateBoxes(steelRef.current, FACADE_STEEL_SPECS, dummy);
    populateBoxes(woodRef.current, FACADE_WOOD_SPECS, dummy);
    populateBoxes(storefrontGlassRef.current, STOREFRONT_GLASS_SPECS, dummy);

    if (bushesRef.current) {
      const col = new THREE.Color();
      PLANTER_BUSH_SPECS.forEach((b, i) => {
        dummy.position.set(b.pos[0], b.pos[1], b.pos[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(b.scale);
        dummy.updateMatrix();
        bushesRef.current!.setMatrixAt(i, dummy.matrix);
        bushesRef.current!.setColorAt(i, col.set(b.color));
      });
      bushesRef.current.instanceMatrix.needsUpdate = true;
      if (bushesRef.current.instanceColor) bushesRef.current.instanceColor.needsUpdate = true;
    }

    if (bistroCylRef.current) {
      const col = new THREE.Color();
      BISTRO_CYL_SPECS.forEach((c, i) => {
        dummy.position.set(c.pos[0], c.pos[1], c.pos[2]);
        if (c.rot) dummy.rotation.set(c.rot[0], c.rot[1], c.rot[2]);
        else dummy.rotation.set(0, 0, 0);
        dummy.scale.set(c.scale[0], c.scale[1], c.scale[2]);
        dummy.updateMatrix();
        bistroCylRef.current!.setMatrixAt(i, dummy.matrix);
        bistroCylRef.current!.setColorAt(i, col.set(c.color));
      });
      bistroCylRef.current.instanceMatrix.needsUpdate = true;
      if (bistroCylRef.current.instanceColor) bistroCylRef.current.instanceColor.needsUpdate = true;
    }
  }, [dummy]);

  const lastDoorRef = useRef(-1);
  const lastGlassRef = useRef(-1);

  // Deterministic sliding entrance doors + storefront glass fade (dirty-checked for zero idle work)
  useFrame(() => {
    const p = dampedProgressRef?.current ?? 0;
    let doorOffset = 0;
    let glassFactor = 1;
    if (p > 0.001) {
      computeScrollChoreography(p, _archChoreo);
      doorOffset = _archChoreo.doorOpen * 0.98;
      glassFactor = 1 - _archChoreo.glassFade;
    }

    if (Math.abs(doorOffset - lastDoorRef.current) >= 0.001) {
      lastDoorRef.current = doorOffset;
      if (leftDoorLeafRef.current) leftDoorLeafRef.current.position.x = -doorOffset;
      if (rightDoorLeafRef.current) rightDoorLeafRef.current.position.x = doorOffset;
    }

    if (Math.abs(glassFactor - lastGlassRef.current) >= 0.002) {
      lastGlassRef.current = glassFactor;
      const applyGlass = (mesh: THREE.Mesh | THREE.InstancedMesh | null, baseOpacity: number) => {
        if (!mesh) return;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const nextOp = baseOpacity * glassFactor;
        mat.opacity = nextOp;
        mat.depthWrite = false;
        mesh.visible = nextOp >= 0.01;
      };

      applyGlass(storefrontGlassRef.current, 0.22);
      applyGlass(leftDoorGlassMeshRef.current, 0.28);
      applyGlass(rightDoorGlassMeshRef.current, 0.28);
    }
  });

  return (
    <group>
      {/* 1. Instanced Dark Charcoal Steel Framing, Mullions, Canopy & Planters (1 draw call) */}
      <instancedMesh ref={steelRef} args={[undefined, undefined, FACADE_STEEL_SPECS.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" metalness={0.5} roughness={0.4} />
      </instancedMesh>

      {/* 2. Instanced Warm Oak Kneewalls, Flutes, Cedar Slats, Patio Deck & Bistro Chairs (1 draw call) */}
      <instancedMesh ref={woodRef} args={[undefined, undefined, FACADE_WOOD_SPECS.length]} castShadow={false} receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.78} />
      </instancedMesh>

      {/* 3. Instanced Exterior Planter Greenery across East & Patio Planters (1 draw call) */}
      <instancedMesh ref={bushesRef} args={[undefined, undefined, PLANTER_BUSH_SPECS.length]} castShadow={false}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.86} flatShading />
      </instancedMesh>

      {/* 4. Instanced Cylindrical Bistro Tabletops, Stems, Cups & Canopy Tension Rods (1 draw call) */}
      <instancedMesh ref={bistroCylRef} args={[undefined, undefined, BISTRO_CYL_SPECS.length]} castShadow={false} receiveShadow>
        <cylinderGeometry args={[1, 1, 1, 12]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.55} metalness={0.25} />
      </instancedMesh>

      {/* 5. Instanced Storefront & Corner Glass Panes (1 draw call, fades cleanly during zoom-in) */}
      <instancedMesh ref={storefrontGlassRef} args={[undefined, undefined, STOREFRONT_GLASS_SPECS.length]} castShadow={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#E6F0F5" transparent opacity={0.22} depthWrite={false} roughness={0.08} metalness={0.22} />
      </instancedMesh>

      {/* 7–10. Sliding Double Glass Entrance Doors (4 draw calls total instead of 8) */}
      <group position={[-1.55, 0, 4.74]}>
        <group ref={leftDoorLeafRef}>
          <mesh geometry={leftDoorFrameGeo} castShadow={false}>
            <meshStandardMaterial vertexColors metalness={0.58} roughness={0.34} />
          </mesh>
          <mesh ref={leftDoorGlassMeshRef} position={[-0.535, 1.4, 0]} castShadow={false}>
            <boxGeometry args={[1.07, 2.52, 0.03]} />
            <meshStandardMaterial color="#DCEAF2" transparent opacity={0.28} depthWrite={false} roughness={0.08} metalness={0.22} />
          </mesh>
        </group>

        <group ref={rightDoorLeafRef}>
          <mesh geometry={rightDoorFrameGeo} castShadow={false}>
            <meshStandardMaterial vertexColors metalness={0.58} roughness={0.34} />
          </mesh>
          <mesh ref={rightDoorGlassMeshRef} position={[0.535, 1.4, 0]} castShadow={false}>
            <boxGeometry args={[1.07, 2.52, 0.03]} />
            <meshStandardMaterial color="#DCEAF2" transparent opacity={0.28} depthWrite={false} roughness={0.08} metalness={0.22} />
          </mesh>
        </group>
      </group>

      {/* 11. Chalkboard Menu Face on A-Frame Stand */}
      {menuTex && (
        <mesh position={[0.747, 0.47, 5.671]} rotation={[-0.22, -0.26, 0]} castShadow={false}>
          <planeGeometry args={[0.42, 0.68]} />
          <meshStandardMaterial map={menuTex} roughness={0.88} />
        </mesh>
      )}
    </group>
  );
}
