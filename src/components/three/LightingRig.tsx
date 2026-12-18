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
 * Ultra-fast laptop-GPU-friendly studio lighting rig:
 * - Zero dynamic PointLights (eliminates 3x per-fragment PBR specular + attenuation passes!)
 * - Low-overhead 64px PMREM procedural <Environment> with <Lightformer> panels
 * - Single tight-frustum directional sun caster (baked statically via ShadowBaker)
 * - Smooth warm hemisphere + bounce fill boost (+16%) upon entering the cafe interior
 */
export default function LightingRig({
  dampedProgressRef,
}: {
  dampedProgressRef?: MutableRefObject<number>;
}) {
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const fillDirRef = useRef<THREE.DirectionalLight>(null);
  const lastBoostRef = useRef(1);

  useFrame(() => {
    const p = dampedProgressRef?.current ?? 0;
    const boost = p > 0.001 ? computeScrollChoreography(p, _lightChoreo).interiorLightBoost : 1;
    if (Math.abs(boost - lastBoostRef.current) < 0.002) return;
    lastBoostRef.current = boost;
    if (hemiRef.current) hemiRef.current.intensity = 0.98 * boost;
    if (fillDirRef.current) fillDirRef.current.intensity = 0.52 * boost;
  });

  return (
    <>
      <Environment resolution={64} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.3}
          color="#FFF8EC"
          position={[0, 12, 2]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[18, 12, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.5}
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
          intensity={0.7}
          color="#F5EFE6"
          position={[0, -6, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={18}
        />
      </Environment>

      <hemisphereLight ref={hemiRef} args={["#FFF9F0", "#D9D2C5", 0.98]} />

      <directionalLight
        castShadow
        position={[15, 22, 13]}
        intensity={1.8}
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

      <directionalLight
        ref={fillDirRef}
        position={[-12, 11, -10]}
        intensity={0.52}
        color="#FFE8CC"
      />
    </>
  );
}
