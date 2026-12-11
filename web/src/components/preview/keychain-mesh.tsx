"use client";

import { useMemo } from "react";
import * as THREE from "three";
import type { SilhouettePath } from "@/lib/preview/silhouette";

export type PreviewColor = { hex: string };

type Props = {
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  holeDiameterMm: number;
  colors: PreviewColor[];
  /** 1 = front, -1 = flip to back */
  face: 1 | -1;
  /** Subject silhouette — when set, body follows artwork outline (not a plaque). */
  silhouette?: SilhouettePath | null;
  /** Customer name / text shown raised on the face */
  nameText?: string;
};

/**
 * Subject-shaped keychain preview matching manufacturing silhouette body.
 * Falls back to a soft rounded plaque only when no silhouette is available.
 */
export function KeychainMesh({
  widthMm,
  heightMm,
  thicknessMm,
  holeDiameterMm,
  colors,
  face,
  silhouette,
  nameText,
}: Props) {
  const scale = 0.01; // mm → scene units
  const w = widthMm * scale;
  const h = heightMm * scale;
  const t = thicknessMm * scale;
  const holeR = (holeDiameterMm / 2) * scale;

  const shape = useMemo(() => {
    const s = new THREE.Shape();

    if (silhouette && silhouette.exterior.length >= 6) {
      const pts = silhouette.exterior;
      s.moveTo(pts[0]!.x * scale, pts[0]!.y * scale);
      for (let i = 1; i < pts.length; i++) {
        s.lineTo(pts[i]!.x * scale, pts[i]!.y * scale);
      }
      s.closePath();
      for (const holePts of silhouette.holes) {
        if (holePts.length < 6) continue;
        const path = new THREE.Path();
        path.moveTo(holePts[0]!.x * scale, holePts[0]!.y * scale);
        for (let i = 1; i < holePts.length; i++) {
          path.lineTo(holePts[i]!.x * scale, holePts[i]!.y * scale);
        }
        path.closePath();
        s.holes.push(path);
      }
      const hx = (silhouette.hole?.x ?? 0) * scale;
      const hy = (silhouette.hole?.y ?? h * 0.4) * scale;
      const hr = (silhouette.hole?.radiusMm ?? holeDiameterMm / 2) * scale;
      const ring = new THREE.Path();
      ring.absarc(hx, hy, hr, 0, Math.PI * 2, true);
      s.holes.push(ring);
      return s;
    }

    // Legacy plaque fallback (only when no artwork silhouette yet)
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
  }, [silhouette, w, h, holeR, holeDiameterMm, scale]);

  const geometry = useMemo(() => {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: t,
      bevelEnabled: true,
      bevelThickness: t * 0.06,
      bevelSize: Math.min(w, h) * 0.015,
      bevelSegments: 2,
      curveSegments: 16,
    });
    geo.center();
    return geo;
  }, [shape, t, w, h]);

  const baseColor = colors[0]?.hex ?? "#F5F5F0";
  const accent = colors[1]?.hex ?? colors[0]?.hex ?? "#1A1A1A";
  const textColor = colors[2]?.hex ?? "#1A1A1A";

  const artGeometry = useMemo(() => {
    const aw = (silhouette?.widthMm ?? widthMm) * scale * 0.55;
    const ah = (silhouette?.heightMm ?? heightMm) * scale * 0.4;
    return new THREE.BoxGeometry(aw, ah, t * 0.35);
  }, [silhouette, widthMm, heightMm, scale, t]);

  return (
    <group rotation={[face === -1 ? Math.PI : 0, 0, 0]}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial color={baseColor} roughness={0.55} metalness={0.05} />
      </mesh>
      <mesh position={[0, -h * 0.04, t / 2 + 0.002]} castShadow geometry={artGeometry}>
        <meshStandardMaterial color={accent} roughness={0.45} metalness={0.02} />
      </mesh>
      {nameText?.trim() ? (
        <NamePlate
          text={nameText.trim().slice(0, 16)}
          color={textColor}
          y={-h * 0.22}
          z={t / 2 + 0.006}
          maxWidth={w * 0.7}
        />
      ) : null}
    </group>
  );
}

function NamePlate({
  text,
  color,
  y,
  z,
  maxWidth,
}: {
  text: string;
  color: string;
  y: number;
  z: number;
  maxWidth: number;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = color;
    ctx.font = "bold 72px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [text, color]);

  if (!texture) return null;
  const aspect = 4;
  const height = maxWidth / aspect;

  return (
    <mesh position={[0, y, z]}>
      <planeGeometry args={[maxWidth, height]} />
      <meshStandardMaterial
        map={texture}
        transparent
        roughness={0.4}
        metalness={0.02}
        depthWrite={false}
      />
    </mesh>
  );
}
