"use client";

import { Environment, Lightformer } from "@react-three/drei";

/**
 * High-FPS zero-network studio lighting + single tight-frustum directional sun rig.
 * - Procedural <Environment resolution={128} frames={1}> with ONLY <Lightformer> children
 * - Single shadow-casting directionalLight with 1024x1024 map over tight [-13, 13] frustum
 *   (4x fewer shadow pixels per frame while preserving crisp architectural shadows)
 * - Warm interior pointLight pools with castShadow={false}
 */
export default function LightingRig() {
  return (
    <>
      <Environment resolution={128} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.2}
          color="#FFF8EC"
          position={[0, 12, 2]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[18, 12, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.45}
          color="#FFE8C8"
          position={[14, 6, 8]}
          rotation={[0, -Math.PI / 2.6, 0]}
          scale={[14, 7, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.15}
          color="#DDEEFF"
          position={[-14, 7, -6]}
          rotation={[0, Math.PI / 2.4, 0]}
          scale={[16, 8, 1]}
        />
        <Lightformer
          form="ring"
          intensity={0.65}
          color="#F5EFE6"
          position={[0, -6, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={18}
        />
      </Environment>

      <hemisphereLight args={["#FAF7F2", "#D6D1C7", 0.75]} />

      <directionalLight
        castShadow
        position={[15, 22, 13]}
        intensity={1.75}
        color="#FFF6E5"
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-14.5}
        shadow-camera-right={14.5}
        shadow-camera-top={14.5}
        shadow-camera-bottom={-14.5}
        shadow-camera-near={2}
        shadow-camera-far={48}
        shadow-bias={-0.0005}
        shadow-normalBias={0.03}
      />

      <directionalLight position={[-12, 10, -10]} intensity={0.38} color="#DCE8F8" />

      <pointLight
        castShadow={false}
        position={[0, 3.1, 0.2]}
        intensity={1.8}
        distance={12}
        decay={2}
        color="#FFE9C7"
      />
      <pointLight
        castShadow={false}
        position={[3.4, 2.7, -3.5]}
        intensity={2.2}
        distance={9}
        decay={2}
        color="#FFDFA8"
      />
      <pointLight
        castShadow={false}
        position={[-3.7, 3.1, -3.6]}
        intensity={1.4}
        distance={8}
        decay={2}
        color="#FFEBD2"
      />
    </>
  );
}
