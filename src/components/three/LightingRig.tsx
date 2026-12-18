"use client";

import { type MutableRefObject, useRef } from "react";
import type * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { computeScrollChoreography, type ScrollChoreography } from "./TourZoomChoreography";

const _lightChoreo: ScrollChoreography = {
  doorOpen: 0,
  glassFade: 0,
  roofLift: 0,
  overlayOpacity: 1,
  interiorLightBoost: 1,
  heroHudOpacity: 1,
  guideHudOpacity: 0,
};

/**
 * High-FPS zero-network studio lighting + single tight-frustum directional sun rig.
 * - Procedural <Environment resolution={128} frames={1}> with ONLY <Lightformer> children
 * - Single shadow-casting directionalLight with 1024x1024 map over tight [-13, 13] frustum
 * - Warm interior pointLight pools with castShadow={false}, boosted subtly (+14%) upon entering interior
 */
export default function LightingRig({
  dampedProgressRef,
}: {
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const centerFillRef = useRef<THREE.PointLight>(null);
  const espressoFillRef = useRef<THREE.PointLight>(null);
  const cashierFillRef = useRef<THREE.PointLight>(null);

  useFrame(() => {
    const p = dampedProgressRef?.current ?? 0;
    const boost = p > 0.001 ? computeScrollChoreography(p, _lightChoreo).interiorLightBoost : 1;
    if (centerFillRef.current) centerFillRef.current.intensity = 1.8 * boost;
    if (espressoFillRef.current) espressoFillRef.current.intensity = 2.2 * boost;
    if (cashierFillRef.current) cashierFillRef.current.intensity = 1.4 * boost;
  });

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
        ref={centerFillRef}
        castShadow={false}
        position={[0, 3.1, 0.2]}
        intensity={1.8}
        distance={12}
        decay={2}
        color="#FFE9C7"
      />
      <pointLight
        ref={espressoFillRef}
        castShadow={false}
        position={[3.4, 2.7, -3.5]}
        intensity={2.2}
        distance={9}
        decay={2}
        color="#FFDFA8"
      />
      <pointLight
        ref={cashierFillRef}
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
