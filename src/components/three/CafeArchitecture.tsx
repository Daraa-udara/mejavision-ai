"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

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

  // Deep matte charcoal fascia sign board
  ctx.fillStyle = "#18181B";
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle top/bottom brass hairline border
  ctx.fillStyle = "rgba(212, 163, 115, 0.35)";
  ctx.fillRect(0, 0, c.width, 6);
  ctx.fillRect(0, c.height - 6, c.width, 6);

  // Terracotta brand emblem badge on the left
  const bx = 56;
  const by = 40;
  const bs = 112;
  ctx.fillStyle = "#EA580C";
  ctx.beginPath();
  ctx.roundRect(bx, by, bs, bs, 24);
  ctx.fill();

  // Crisp pulse/vision icon inside badge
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

  // Brand title
  ctx.fillStyle = "#FAF8F4";
  ctx.font = "700 76px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("GTU", 200, 74);

  // Warm gold subtitle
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
// Sculpted Detachable Cutaway Roof (Atrium Skylight + Charcoal Parapet + Sign)
// ---------------------------------------------------------------------------
export function SculptedCutawayRoof({ open }: { open: boolean }) {
  const groupRef = useRef<THREE.Group>(null);
  const opacityRef = useRef(1);
  const trackedMatsRef = useRef<{ mat: THREE.Material; baseOpacity: number }[]>([]);
  const signTex = useMemo(() => createSignTexture(), []);

  useEffect(() => {
    return () => {
      signTex?.dispose();
    };
  }, [signTex]);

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
    const dt = Math.min(delta, 0.1);
    const targetY = open ? 8.6 : 0;
    const targetOpacity = open ? 0 : 1;

    if (groupRef.current) {
      groupRef.current.position.y = THREE.MathUtils.damp(groupRef.current.position.y, targetY, 4.2, dt);
      groupRef.current.visible = opacityRef.current > 0.02;
    }
    opacityRef.current = THREE.MathUtils.damp(opacityRef.current, targetOpacity, 5.2, dt);
    const factor = opacityRef.current;
    for (const { mat, baseOpacity } of trackedMatsRef.current) {
      mat.opacity = baseOpacity * factor;
      mat.transparent = baseOpacity < 0.99 || factor < 0.99;
    }
  });

  const skylightMullionXs = [-2.2, -0.85, 0.5, 1.85];
  const louverZs = [-4.45, -4.15, -3.85, -3.55, -3.25, -2.95];

  return (
    <group ref={groupRef}>
      {/* 4 Roof Deck Perimeter Sections framing a real recessed central glass skylight */}
      {/* North deck (z: -5.75 to -2.25) */}
      <mesh position={[0, 3.86, -4.0]} castShadow receiveShadow>
        <boxGeometry args={[13.4, 0.32, 3.5]} />
        <meshStandardMaterial color="#EAE6DE" roughness={0.9} />
      </mesh>
      {/* South deck + front overhang (z: 1.95 to 5.45) */}
      <mesh position={[0, 3.86, 3.7]} castShadow receiveShadow>
        <boxGeometry args={[13.4, 0.32, 3.5]} />
        <meshStandardMaterial color="#EAE6DE" roughness={0.9} />
      </mesh>
      {/* West deck (x: -6.7 to -3.4, z: -2.25 to 1.95) */}
      <mesh position={[-5.05, 3.86, -0.15]} castShadow receiveShadow>
        <boxGeometry args={[3.3, 0.32, 4.2]} />
        <meshStandardMaterial color="#EAE6DE" roughness={0.9} />
      </mesh>
      {/* East deck (x: 3.0 to 6.7, z: -2.25 to 1.95) */}
      <mesh position={[4.85, 3.86, -0.15]} castShadow receiveShadow>
        <boxGeometry args={[3.7, 0.32, 4.2]} />
        <meshStandardMaterial color="#EAE6DE" roughness={0.9} />
      </mesh>

      {/* Crisp Dark Matte Charcoal Architectural Parapet Coping wrapping all 4 edges */}
      {/* Front (South) Fascia Coping */}
      <mesh position={[0, 3.98, 5.45]} castShadow>
        <boxGeometry args={[13.66, 0.56, 0.22]} />
        <meshStandardMaterial color="#222429" roughness={0.55} metalness={0.25} />
      </mesh>
      {/* Rear (North) Coping */}
      <mesh position={[0, 4.02, -5.75]} castShadow={false}>
        <boxGeometry args={[13.66, 0.46, 0.22]} />
        <meshStandardMaterial color="#222429" roughness={0.55} metalness={0.25} />
      </mesh>
      {/* Left (West) Coping */}
      <mesh position={[-6.72, 4.02, -0.15]} castShadow={false}>
        <boxGeometry args={[0.22, 0.46, 11.42]} />
        <meshStandardMaterial color="#222429" roughness={0.55} metalness={0.25} />
      </mesh>
      {/* Right (East) Coping */}
      <mesh position={[6.72, 4.02, -0.15]} castShadow={false}>
        <boxGeometry args={[0.22, 0.46, 11.42]} />
        <meshStandardMaterial color="#222429" roughness={0.55} metalness={0.25} />
      </mesh>

      {/* Warm Cedar Wood-Slat Underside Soffit under the front overhang + warm LED spots */}
      <mesh position={[0, 3.69, 5.08]} castShadow={false}>
        <boxGeometry args={[13.1, 0.05, 0.72]} />
        <meshStandardMaterial color="#C89660" roughness={0.72} />
      </mesh>
      {[-5.0, -3.0, -1.0, 1.0, 3.0, 5.0].map((lx) => (
        <mesh key={lx} position={[lx, 3.66, 5.12]} castShadow={false}>
          <cylinderGeometry args={[0.06, 0.06, 0.02, 8]} />
          <meshStandardMaterial color="#FFF4D6" emissive="#FFD584" emissiveIntensity={1.6} />
        </mesh>
      ))}

      {/* Subtle Terracotta Architectural Accent Line along front & east fascia */}
      <mesh position={[2.6, 3.74, 5.57]} castShadow={false}>
        <boxGeometry args={[7.8, 0.07, 0.04]} />
        <meshStandardMaterial color="#EA580C" roughness={0.45} />
      </mesh>
      <mesh position={[6.84, 3.82, 0.2]} castShadow={false}>
        <boxGeometry args={[0.04, 0.08, 9.6]} />
        <meshStandardMaterial color="#EA580C" roughness={0.45} />
      </mesh>

      {/* Illuminated "GTU — Gerado Timothy Udara" Architectural Fascia Sign above entrance */}
      <group position={[-2.1, 4.08, 5.62]}>
        <mesh castShadow={false}>
          <boxGeometry args={[4.15, 0.72, 0.14]} />
          <meshStandardMaterial color="#18181B" roughness={0.42} metalness={0.2} />
        </mesh>
        {signTex && (
          <mesh position={[0, 0, 0.075]} castShadow={false}>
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
      </group>

      {/* Central Architectural Glass Atrium Skylight (lets you see into the warm café!) */}
      <group position={[-0.2, 4.08, -0.15]}>
        {/* Raised dark steel curb frame */}
        <mesh position={[0, 0.04, -2.12]} castShadow={false}>
          <boxGeometry args={[6.56, 0.24, 0.14]} />
          <meshStandardMaterial color="#27292E" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[0, 0.04, 2.12]} castShadow={false}>
          <boxGeometry args={[6.56, 0.24, 0.14]} />
          <meshStandardMaterial color="#27292E" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[-3.22, 0.04, 0]} castShadow={false}>
          <boxGeometry args={[0.14, 0.24, 4.38]} />
          <meshStandardMaterial color="#27292E" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[3.22, 0.04, 0]} castShadow={false}>
          <boxGeometry args={[0.14, 0.24, 4.38]} />
          <meshStandardMaterial color="#27292E" roughness={0.45} metalness={0.4} />
        </mesh>
        {/* Center spine beam + cross structural mullions */}
        <mesh position={[0, 0.15, 0]} castShadow={false}>
          <boxGeometry args={[6.4, 0.08, 0.09]} />
          <meshStandardMaterial color="#27292E" roughness={0.45} metalness={0.4} />
        </mesh>
        {skylightMullionXs.map((mx) => (
          <mesh key={mx} position={[mx, 0.14, 0]} castShadow={false}>
            <boxGeometry args={[0.07, 0.08, 4.22]} />
            <meshStandardMaterial color="#2F3238" roughness={0.45} metalness={0.35} />
          </mesh>
        ))}
        {/* Semi-transparent sky-tinted glass pane */}
        <mesh position={[0, 0.13, 0]} castShadow={false}>
          <boxGeometry args={[6.36, 0.03, 4.18]} />
          <meshStandardMaterial
            color="#D7E7F0"
            transparent
            opacity={0.34}
            roughness={0.12}
            metalness={0.25}
          />
        </mesh>
      </group>

      {/* Detailed Louvered Rooftop Mechanical Screen + Dual HVAC Units */}
      <group position={[4.55, 4.02, -3.7]}>
        {/* Concrete equipment pad */}
        <mesh position={[0, 0.05, 0]} castShadow={false}>
          <boxGeometry args={[2.55, 0.1, 1.9]} />
          <meshStandardMaterial color="#D5D0C7" roughness={0.9} />
        </mesh>
        {/* Louvered privacy screen walls */}
        <mesh position={[0, 0.34, 0.92]} castShadow={false}>
          <boxGeometry args={[2.46, 0.56, 0.06]} />
          <meshStandardMaterial color="#3A3D44" roughness={0.55} metalness={0.3} />
        </mesh>
        <mesh position={[-1.2, 0.34, 0]} castShadow={false}>
          <boxGeometry args={[0.06, 0.56, 1.84]} />
          <meshStandardMaterial color="#3A3D44" roughness={0.55} metalness={0.3} />
        </mesh>
        {/* Horizontal cedar louver slats on east face */}
        {[0.18, 0.34, 0.5].map((ly) => (
          <mesh key={ly} position={[1.2, ly, 0]} castShadow={false}>
            <boxGeometry args={[0.06, 0.08, 1.84]} />
            <meshStandardMaterial color="#B88B5D" roughness={0.75} />
          </mesh>
        ))}
        {/* Two cylindrical HVAC condenser units + dark fan grilles */}
        {[-0.54, 0.54].map((ux) => (
          <group key={ux} position={[ux, 0.32, -0.05]}>
            <mesh castShadow={false}>
              <boxGeometry args={[0.88, 0.44, 0.88]} />
              <meshStandardMaterial color="#C8C4BC" roughness={0.72} metalness={0.15} />
            </mesh>
            <mesh position={[0, 0.23, 0]} castShadow={false}>
              <cylinderGeometry args={[0.31, 0.31, 0.03, 14]} />
              <meshStandardMaterial color="#27272A" roughness={0.6} metalness={0.3} />
            </mesh>
          </group>
        ))}
        {/* Subtle skylight-style louver accents on north side */}
        {louverZs.slice(0, 2).map((lz, i) => (
          <mesh key={lz} position={[-1.9 - i * 0.45, 0.14, 0.35]} castShadow={false}>
            <cylinderGeometry args={[0.12, 0.12, 0.28, 10]} />
            <meshStandardMaterial color="#B8B3AA" roughness={0.65} metalness={0.25} />
          </mesh>
        ))}
      </group>

      {/* Rooftop Architectural Planter Trough with Sage Greenery (front-right corner) */}
      <group position={[4.5, 4.06, 4.35]}>
        <mesh position={[0, 0.16, 0]} castShadow={false}>
          <boxGeometry args={[3.4, 0.32, 0.62]} />
          <meshStandardMaterial color="#34373D" roughness={0.65} />
        </mesh>
        <mesh position={[0, 0.3, 0]} castShadow={false}>
          <boxGeometry args={[3.24, 0.06, 0.48]} />
          <meshStandardMaterial color="#5C493A" roughness={0.95} />
        </mesh>
        {[-1.25, -0.62, 0, 0.65, 1.25].map((bx, i) => (
          <mesh key={bx} position={[bx, 0.48 + (i % 2) * 0.06, (i % 2 === 0 ? 0.04 : -0.04)]} castShadow={false}>
            <icosahedronGeometry args={[0.26 + (i % 2) * 0.04, 0]} />
            <meshStandardMaterial color={i % 2 === 0 ? "#7EA89A" : "#6D9789"} roughness={0.86} flatShading />
          </mesh>
        ))}
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Architectural Exterior Facade, Corner Glass Pavilion, Entryway & Patio
// ---------------------------------------------------------------------------
export function CafeExteriorFacade() {
  const eastSlatsRef = useRef<THREE.InstancedMesh>(null);
  const frontFlutesRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const menuTex = useMemo(() => createMenuBoardTexture(), []);

  useEffect(() => {
    return () => {
      menuTex?.dispose();
    };
  }, [menuTex]);

  const eastSlatCount = 24;
  const frontFluteXs = useMemo(() => {
    const xs: number[] = [];
    // Left bay flutes (x: -6.05 to -2.85)
    for (let x = -6.0; x <= -2.85; x += 0.24) xs.push(x);
    // Right bay flutes (x: -0.25 to 6.0)
    for (let x = -0.25; x <= 6.0; x += 0.24) xs.push(x);
    return xs;
  }, []);

  useEffect(() => {
    if (eastSlatsRef.current) {
      for (let i = 0; i < eastSlatCount; i++) {
        const z = -4.25 + i * 0.215;
        dummy.position.set(6.44, 1.98, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        eastSlatsRef.current.setMatrixAt(i, dummy.matrix);
      }
      eastSlatsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (frontFlutesRef.current) {
      frontFluteXs.forEach((x, i) => {
        dummy.position.set(x, 0.34, 4.81);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        frontFlutesRef.current!.setMatrixAt(i, dummy.matrix);
      });
      frontFlutesRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [dummy, frontFluteXs]);

  const frontMullionXs = [-6.24, -4.45, -2.68, -0.42, 1.45, 3.85, 6.24];
  const eastMullionZs = [1.12, 2.94, 4.74];

  return (
    <group>
      {/* ===================== 1. FRONT STOREFRONT PORTAL (z = 4.74) ===================== */}
      {/* Structural dark charcoal top header beam & mid transom */}
      <mesh position={[0, 3.63, 4.76]} castShadow={false}>
        <boxGeometry args={[12.82, 0.16, 0.16]} />
        <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
      </mesh>
      <mesh position={[0, 2.72, 4.76]} castShadow={false}>
        <boxGeometry args={[12.6, 0.1, 0.13]} />
        <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
      </mesh>
      {/* Vertical portal mullions */}
      {frontMullionXs.map((mx) => (
        <mesh key={mx} position={[mx, 1.84, 4.76]} castShadow={false}>
          <boxGeometry args={[0.11, 3.68, 0.14]} />
          <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
        </mesh>
      ))}

      {/* Warm Fluted Oak Low Kneewall Plinths (left & right of the entrance doorway) */}
      {/* Left bay kneewall */}
      <mesh position={[-4.46, 0.3, 4.74]} castShadow receiveShadow>
        <boxGeometry args={[3.52, 0.6, 0.12]} />
        <meshStandardMaterial color="#C89B6C" roughness={0.74} />
      </mesh>
      <mesh position={[-4.46, 0.61, 4.75]} castShadow={false}>
        <boxGeometry args={[3.56, 0.05, 0.16]} />
        <meshStandardMaterial color="#23252A" roughness={0.45} metalness={0.4} />
      </mesh>
      {/* Right bay kneewall */}
      <mesh position={[2.91, 0.3, 4.74]} castShadow receiveShadow>
        <boxGeometry args={[6.62, 0.6, 0.12]} />
        <meshStandardMaterial color="#C89B6C" roughness={0.74} />
      </mesh>
      <mesh position={[2.91, 0.61, 4.75]} castShadow={false}>
        <boxGeometry args={[6.66, 0.05, 0.16]} />
        <meshStandardMaterial color="#23252A" roughness={0.45} metalness={0.4} />
      </mesh>
      {/* Instanced vertical wood flutes on front kneewalls */}
      <instancedMesh ref={frontFlutesRef} args={[undefined, undefined, frontFluteXs.length]} castShadow={false}>
        <boxGeometry args={[0.05, 0.52, 0.04]} />
        <meshStandardMaterial color="#B58454" roughness={0.76} />
      </instancedMesh>

      {/* Storefront glass (cleanly split around the doorway) */}
      <mesh position={[-4.46, 2.12, 4.74]} castShadow={false}>
        <boxGeometry args={[3.44, 2.98, 0.035]} />
        <meshStandardMaterial color="#E6F0F5" transparent opacity={0.22} roughness={0.08} metalness={0.22} />
      </mesh>
      <mesh position={[2.91, 2.12, 4.74]} castShadow={false}>
        <boxGeometry args={[6.52, 2.98, 0.035]} />
        <meshStandardMaterial color="#E6F0F5" transparent opacity={0.22} roughness={0.08} metalness={0.22} />
      </mesh>
      {/* Clerestory glass above the entrance doors */}
      <mesh position={[-1.55, 3.16, 4.74]} castShadow={false}>
        <boxGeometry args={[2.2, 0.84, 0.035]} />
        <meshStandardMaterial color="#E6F0F5" transparent opacity={0.24} roughness={0.08} metalness={0.22} />
      </mesh>

      {/* ===================== 2. DOUBLE GLASS ENTRANCE & CANOPY (x = -1.55) ===================== */}
      <group position={[-1.55, 0, 4.74]}>
        {/* Center meeting stile + door kickplates */}
        <mesh position={[0, 1.34, 0.01]} castShadow={false}>
          <boxGeometry args={[0.055, 2.66, 0.08]} />
          <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
        </mesh>
        <mesh position={[0, 0.07, 0.01]} castShadow={false}>
          <boxGeometry args={[2.18, 0.14, 0.08]} />
          <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
        </mesh>
        {/* Subtle tinted double-door glass */}
        <mesh position={[0, 1.4, 0]} castShadow={false}>
          <boxGeometry args={[2.14, 2.52, 0.03]} />
          <meshStandardMaterial color="#DCEAF2" transparent opacity={0.28} roughness={0.08} metalness={0.22} />
        </mesh>
        {/* Warm brushed-brass vertical pull handles */}
        {[-0.14, 0.14].map((hx) => (
          <mesh key={hx} position={[hx, 1.18, 0.08]} castShadow={false}>
            <cylinderGeometry args={[0.018, 0.018, 0.64, 8]} />
            <meshStandardMaterial color="#D9A86C" metalness={0.78} roughness={0.25} />
          </mesh>
        ))}
        {/* Woven charcoal welcome mat right outside the double doors */}
        <mesh position={[0, -0.008, 0.42]} receiveShadow>
          <boxGeometry args={[1.95, 0.016, 0.68]} />
          <meshStandardMaterial color="#34363C" roughness={0.96} />
        </mesh>
        {/* Structural entrance canopy anchored to the transom beam (y = 2.72) */}
        <group position={[0, 2.72, 0.56]}>
          <mesh castShadow>
            <boxGeometry args={[2.56, 0.1, 1.02]} />
            <meshStandardMaterial color="#23252A" roughness={0.48} metalness={0.35} />
          </mesh>
          {/* Warm terracotta front canopy lip */}
          <mesh position={[0, 0, 0.52]} castShadow={false}>
            <boxGeometry args={[2.58, 0.11, 0.06]} />
            <meshStandardMaterial color="#EA580C" roughness={0.45} />
          </mesh>
          {/* Warm soffit underside */}
          <mesh position={[0, -0.055, 0]} castShadow={false}>
            <boxGeometry args={[2.44, 0.02, 0.94]} />
            <meshStandardMaterial color="#C89660" roughness={0.75} />
          </mesh>
          {/* Twin slender steel tension rods anchored up to the storefront header */}
          {[-1.12, 1.12].map((rx) => (
            <mesh key={rx} position={[rx, 0.45, -0.06]} rotation={[0.76, 0, 0]} castShadow={false}>
              <cylinderGeometry args={[0.014, 0.014, 1.24, 6]} />
              <meshStandardMaterial color="#27272A" metalness={0.65} roughness={0.35} />
            </mesh>
          ))}
        </group>
      </group>

      {/* ===================== 3. EAST CORNER GLASS BAY & FEATURE WALL (x = 6.3) ===================== */}
      {/* Corner wrap-around glass bay (z: 1.12 to 4.74) */}
      <mesh position={[6.3, 3.63, 2.93]} castShadow={false}>
        <boxGeometry args={[0.16, 0.16, 3.74]} />
        <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
      </mesh>
      <mesh position={[6.3, 2.72, 2.93]} castShadow={false}>
        <boxGeometry args={[0.13, 0.1, 3.62]} />
        <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
      </mesh>
      {eastMullionZs.map((mz) => (
        <mesh key={mz} position={[6.3, 1.84, mz]} castShadow={false}>
          <boxGeometry args={[0.14, 3.68, 0.11]} />
          <meshStandardMaterial color="#23252A" metalness={0.55} roughness={0.36} />
        </mesh>
      ))}
      <mesh position={[6.3, 0.3, 2.93]} castShadow receiveShadow>
        <boxGeometry args={[0.12, 0.6, 3.62]} />
        <meshStandardMaterial color="#C89B6C" roughness={0.74} />
      </mesh>
      <mesh position={[6.3, 0.61, 2.93]} castShadow={false}>
        <boxGeometry args={[0.16, 0.05, 3.66]} />
        <meshStandardMaterial color="#23252A" roughness={0.45} metalness={0.4} />
      </mesh>
      <mesh position={[6.3, 2.12, 2.93]} castShadow={false}>
        <boxGeometry args={[0.035, 2.98, 3.54]} />
        <meshStandardMaterial color="#E6F0F5" transparent opacity={0.22} roughness={0.08} metalness={0.22} />
      </mesh>

      {/* Exterior Cedar Wood-Slat Feature Cladding on the solid east wall (z: -4.4 to 0.7) */}
      <mesh position={[6.42, 1.98, -1.8]} castShadow={false}>
        <boxGeometry args={[0.04, 3.16, 5.3]} />
        <meshStandardMaterial color="#2E2B28" roughness={0.85} />
      </mesh>
      <instancedMesh ref={eastSlatsRef} args={[undefined, undefined, eastSlatCount]} castShadow={false}>
        <boxGeometry args={[0.06, 3.06, 0.11]} />
        <meshStandardMaterial color="#C89867" roughness={0.74} />
      </instancedMesh>

      {/* Sleek Horizontal Feature Clerestory Window Box on the east wall */}
      <group position={[6.48, 2.66, -1.8]}>
        <mesh castShadow={false}>
          <boxGeometry args={[0.12, 0.84, 3.24]} />
          <meshStandardMaterial color="#23252A" metalness={0.45} roughness={0.4} />
        </mesh>
        <mesh position={[0.064, 0, 0]} rotation={[0, Math.PI / 2, 0]} castShadow={false}>
          <planeGeometry args={[3.04, 0.66]} />
          <meshStandardMaterial
            color="#2E3B46"
            emissive="#FFD89E"
            emissiveIntensity={0.12}
            roughness={0.14}
            metalness={0.38}
          />
        </mesh>
        {[-0.98, 0, 0.98].map((mz) => (
          <mesh key={mz} position={[0.068, 0, mz]} castShadow={false}>
            <boxGeometry args={[0.03, 0.72, 0.05]} />
            <meshStandardMaterial color="#23252A" metalness={0.5} roughness={0.38} />
          </mesh>
        ))}
      </group>

      {/* Two Modern Matte-Black Architectural Wall Sconces on the east facade */}
      {[-4.78, 0.88].map((sz) => (
        <group key={sz} position={[6.46, 2.25, sz]}>
          <mesh castShadow={false}>
            <boxGeometry args={[0.12, 0.34, 0.12]} />
            <meshStandardMaterial color="#1F2126" metalness={0.5} roughness={0.4} />
          </mesh>
          <mesh position={[0.02, 0.18, 0]} castShadow={false}>
            <boxGeometry args={[0.08, 0.04, 0.08]} />
            <meshStandardMaterial color="#FFF3D1" emissive="#FFD584" emissiveIntensity={1.7} />
          </mesh>
          <mesh position={[0.02, -0.18, 0]} castShadow={false}>
            <boxGeometry args={[0.08, 0.04, 0.08]} />
            <meshStandardMaterial color="#FFF3D1" emissive="#FFD584" emissiveIntensity={1.7} />
          </mesh>
        </group>
      ))}

      {/* Long Architectural Concrete Planter Box hugging the east wall */}
      <group position={[6.8, 0.22, -1.85]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.64, 0.48, 5.6]} />
          <meshStandardMaterial color="#DFDAD0" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.23, 0]} castShadow={false}>
          <boxGeometry args={[0.52, 0.06, 5.44]} />
          <meshStandardMaterial color="#5C493A" roughness={0.95} />
        </mesh>
        {[-2.2, -1.35, -0.5, 0.35, 1.2, 2.05].map((bz, i) => (
          <mesh key={bz} position={[0, 0.44 + (i % 2) * 0.07, bz]} castShadow={false}>
            <icosahedronGeometry args={[0.28 + (i % 2) * 0.05, 0]} />
            <meshStandardMaterial color={i % 2 === 0 ? "#7EA89A" : "#6B9687"} roughness={0.86} flatShading />
          </mesh>
        ))}
      </group>

      {/* ===================== 4. COZY FRONT PATIO DECK, MENU STAND & OUTDOOR BISTRO ===================== */}
      {/* Warm Timber Deck Apron outside the storefront */}
      <mesh position={[0.2, -0.015, 6.2]} receiveShadow>
        <boxGeometry args={[12.4, 0.024, 2.75]} />
        <meshStandardMaterial color="#CDB599" roughness={0.84} />
      </mesh>

      {/* Wooden A-Frame Chalkboard Menu Stand beside the waiting queue */}
      <group position={[0.78, 0, 5.55]} rotation={[0, -0.26, 0]}>
        {/* Front & back tilted boards */}
        <mesh position={[0, 0.45, 0.1]} rotation={[-0.22, 0, 0]} castShadow>
          <boxGeometry args={[0.52, 0.88, 0.04]} />
          <meshStandardMaterial color="#B58454" roughness={0.76} />
        </mesh>
        <mesh position={[0, 0.45, -0.1]} rotation={[0.22, 0, 0]} castShadow>
          <boxGeometry args={[0.52, 0.88, 0.04]} />
          <meshStandardMaterial color="#B58454" roughness={0.76} />
        </mesh>
        {menuTex && (
          <mesh position={[0, 0.47, 0.125]} rotation={[-0.22, 0, 0]} castShadow={false}>
            <planeGeometry args={[0.42, 0.68]} />
            <meshStandardMaterial map={menuTex} roughness={0.88} />
          </mesh>
        )}
      </group>

      {/* Two Cozy Outdoor Sidewalk Bistro Tables on the right patio (well clear of queue & interior) */}
      {[2.75, 4.95].map((tx, idx) => (
        <group key={tx} position={[tx, 0, 6.38]}>
          {/* Round white-oak bistro tabletop */}
          <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.42, 0.42, 0.04, 16]} />
            <meshStandardMaterial color="#D4A97A" roughness={0.7} />
          </mesh>
          <mesh position={[0, 0.36, 0]} castShadow>
            <cylinderGeometry args={[0.045, 0.06, 0.68, 8]} />
            <meshStandardMaterial color="#27272A" metalness={0.6} roughness={0.35} />
          </mesh>
          <mesh position={[0, 0.02, 0]} receiveShadow>
            <cylinderGeometry args={[0.22, 0.25, 0.04, 12]} />
            <meshStandardMaterial color="#27272A" metalness={0.6} roughness={0.35} />
          </mesh>
          {/* Mini coffee cup on each outdoor table */}
          <mesh position={[idx === 0 ? 0.12 : -0.1, 0.78, 0.06]} castShadow={false}>
            <cylinderGeometry args={[0.04, 0.032, 0.085, 8]} />
            <meshStandardMaterial color={idx === 0 ? "#FAF8F4" : "#D47B52"} roughness={0.4} />
          </mesh>
          {/* Pair of matching café chairs */}
          {[-0.58, 0.58].map((cx) => (
            <group key={cx} position={[cx, 0, 0]} rotation={[0, cx < 0 ? Math.PI / 2 : -Math.PI / 2, 0]}>
              <mesh position={[0, 0.42, 0]} castShadow>
                <boxGeometry args={[0.36, 0.045, 0.36]} />
                <meshStandardMaterial color="#3A3F45" roughness={0.85} />
              </mesh>
              <mesh position={[0, 0.66, -0.16]} castShadow>
                <boxGeometry args={[0.36, 0.2, 0.035]} />
                <meshStandardMaterial color="#C89B6C" roughness={0.74} />
              </mesh>
              <mesh position={[0, 0.21, 0]} castShadow={false}>
                <cylinderGeometry args={[0.025, 0.03, 0.42, 6]} />
                <meshStandardMaterial color="#27272A" metalness={0.55} roughness={0.38} />
              </mesh>
            </group>
          ))}
        </group>
      ))}

      {/* Low Café Patio Planter Rail separating outdoor seating from the sidewalk */}
      <group position={[3.85, 0.24, 7.5]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[4.4, 0.46, 0.38]} />
          <meshStandardMaterial color="#2F3136" roughness={0.68} />
        </mesh>
        {[-1.7, -0.85, 0, 0.85, 1.7].map((bx, i) => (
          <mesh key={bx} position={[bx, 0.36, 0]} castShadow={false}>
            <icosahedronGeometry args={[0.22 + (i % 2) * 0.04, 0]} />
            <meshStandardMaterial color={i % 2 === 0 ? "#7EA89A" : "#6D9789"} roughness={0.86} flatShading />
          </mesh>
        ))}
      </group>

      {/* Matching Left Patio Planter framing the queue entrance */}
      <group position={[-4.85, 0.24, 7.1]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[2.3, 0.46, 0.42]} />
          <meshStandardMaterial color="#2F3136" roughness={0.68} />
        </mesh>
        {[-0.7, 0, 0.7].map((bx, i) => (
          <mesh key={bx} position={[bx, 0.36, 0]} castShadow={false}>
            <icosahedronGeometry args={[0.23 + (i % 2) * 0.04, 0]} />
            <meshStandardMaterial color={i % 2 === 0 ? "#7EA89A" : "#6D9789"} roughness={0.86} flatShading />
          </mesh>
        ))}
      </group>
    </group>
  );
}
