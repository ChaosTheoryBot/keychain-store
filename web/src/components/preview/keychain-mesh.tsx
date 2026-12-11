"use client";

import { useEffect, useMemo, useState } from "react";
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
  /**
   * Subject silhouette — required for a real preview.
   * Never draw a fake plaque + opaque accent panel when missing.
   */
  silhouette: SilhouettePath;
  /** Customer name / text shown raised on the face */
  nameText?: string;
  /** Manufacturable artwork (transparent PNG) mapped onto the front face. */
  artworkUrl?: string | null;
  /**
   * Relief raise height in mm (Flat=0, Embossed=0.6, Deep=1.0).
   * Updates immediately with finish — never triggers AI regeneration.
   */
  artworkHeightMm?: number;
};

/**
 * Subject-shaped keychain preview matching manufacturing silhouette body.
 * Front face shows the real artwork texture — never a solid placeholder panel.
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
  artworkUrl,
  artworkHeightMm = 0.6,
}: Props) {
  const scale = 0.01; // mm → scene units
  const w = widthMm * scale;
  const h = heightMm * scale;
  const t = thicknessMm * scale;
  const raise = Math.max(0, artworkHeightMm) * scale;
  // Flat still shows a hairline color film so AMS layers remain visible
  const artDepth = raise > 1e-6 ? raise : Math.max(0.0008, 0.08 * scale);

  const shape = useMemo(() => {
    const s = new THREE.Shape();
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
  }, [silhouette, h, holeDiameterMm, scale]);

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
  const textColor = colors[2]?.hex ?? colors[1]?.hex ?? "#1A1A1A";

  const [artTexture, setArtTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!artworkUrl) {
      setArtTexture(null);
      return;
    }
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(
      artworkUrl,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        setArtTexture(tex);
      },
      undefined,
      () => {
        if (!cancelled) setArtTexture(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  const faceW = (silhouette.widthMm || widthMm) * scale * 0.92;
  const faceH = (silhouette.heightMm || heightMm) * scale * 0.92;

  return (
    <group rotation={[face === -1 ? Math.PI : 0, 0, 0]}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial color={baseColor} roughness={0.55} metalness={0.05} />
      </mesh>
      {/* Real artwork as raised/flush extrusion matching finish height. */}
      {artTexture ? (
        <mesh position={[0, 0, t / 2 + artDepth / 2]} castShadow>
          <boxGeometry args={[faceW, faceH, artDepth]} />
          <meshStandardMaterial
            map={artTexture}
            transparent
            roughness={0.45}
            metalness={0.02}
          />
        </mesh>
      ) : null}
      {nameText?.trim() ? (
        <NamePlate
          text={nameText.trim().slice(0, 16)}
          color={textColor}
          y={-h * 0.22}
          z={t / 2 + artDepth + 0.001}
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
