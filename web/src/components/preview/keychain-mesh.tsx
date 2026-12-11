"use client";

import { useMemo } from "react";
import * as THREE from "three";

export type PreviewColor = { hex: string };

type Props = {
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  holeDiameterMm: number;
  colors: PreviewColor[];
  /** 1 = front, -1 = flip to back */
  face: 1 | -1;
};

/**
 * Lightweight procedural keychain — clearly a preview, not manufacturing geometry.
 */
export function KeychainMesh({
  widthMm,
  heightMm,
  thicknessMm,
  holeDiameterMm,
  colors,
  face,
}: Props) {
  const scale = 0.01; // mm → scene units
  const w = widthMm * scale;
  const h = heightMm * scale;
  const t = thicknessMm * scale;
  const holeR = (holeDiameterMm / 2) * scale;

  const shape = useMemo(() => {
    const s = new THREE.Shape();
    const rx = w / 2;
    const ry = h / 2;
    const corner = Math.min(rx, ry) * 0.22;
    s.moveTo(-rx + corner, -ry);
    s.lineTo(rx - corner, -ry);
    s.quadraticCurveTo(rx, -ry, rx, -ry + corner);
    s.lineTo(rx, ry - corner);
    s.quadraticCurveTo(rx, ry, rx - corner, ry);
    s.lineTo(-rx + corner, ry);
    s.quadraticCurveTo(-rx, ry, -rx, ry - corner);
    s.lineTo(-rx, -ry + corner);
    s.quadraticCurveTo(-rx, -ry, -rx + corner, -ry);

    const hole = new THREE.Path();
    hole.absarc(0, ry - holeR * 2.2, holeR, 0, Math.PI * 2, true);
    s.holes.push(hole);
    return s;
  }, [w, h, holeR]);

  const geometry = useMemo(() => {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: t,
      bevelEnabled: true,
      bevelThickness: t * 0.08,
      bevelSize: Math.min(w, h) * 0.02,
      // Keep segment counts low for mobile GPU budget.
      bevelSegments: 1,
      curveSegments: 8,
    });
    geo.center();
    return geo;
  }, [shape, t, w, h]);

  const baseColor = colors[0]?.hex ?? "#F5F5F0";
  const accent = colors[1]?.hex ?? colors[0]?.hex ?? "#0F766E";

  return (
    <group rotation={[face === -1 ? Math.PI : 0, 0, 0]}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial color={baseColor} roughness={0.55} metalness={0.05} />
      </mesh>
      {/* Raised preview artwork plate — not true manufacturing layers */}
      <mesh position={[0, -h * 0.05, t / 2 + 0.002]} castShadow>
        <boxGeometry args={[w * 0.55, h * 0.45, t * 0.35]} />
        <meshStandardMaterial color={accent} roughness={0.45} metalness={0.02} />
      </mesh>
    </group>
  );
}
