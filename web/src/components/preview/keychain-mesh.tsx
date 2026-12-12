"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { SilhouettePath } from "@/lib/preview/silhouette";
import { remapImageDataToSwatches } from "@/lib/preview/recolor-artwork";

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
   * Relief raise height in mm (Flat=0, Embossed≈0.6, Deep≈1.0).
   * Preview-only; does not trigger AI regeneration.
   */
  artworkHeightMm?: number;
};

/** Bevel fraction of body thickness — must match ExtrudeGeometry options below. */
export const BODY_BEVEL_THICKNESS_FRAC = 0.06;

/**
 * Z of the front face after ExtrudeGeometry({depth:t, bevelThickness}) + center().
 * Artwork must sit strictly in front of this or depth-testing hides multicolor text.
 */
export function frontFaceZ(thicknessScene: number): number {
  const bevel = thicknessScene * BODY_BEVEL_THICKNESS_FRAC;
  return thicknessScene / 2 + bevel;
}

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
  // Fit silhouette AABB (incl. integrated ring tab) into ~0.55 scene units
  // so Shape-mode plates with a protruding boss never blow past the camera.
  const silBounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of silhouette.exterior) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    return { bw, bh, maxDim: Math.max(bw, bh) };
  }, [silhouette]);
  const scale = 0.55 / silBounds.maxDim;
  const w = (silhouette.widthMm || widthMm) * scale;
  const h = (silhouette.heightMm || heightMm) * scale;
  const t = thicknessMm * scale;
  const bevel = t * BODY_BEVEL_THICKNESS_FRAC;
  const raise = Math.max(0, artworkHeightMm) * scale;
  // Thin color film when flat so AMS layers stay visible in the preview
  const artDepth = raise > 1e-6 ? raise : Math.max(0.0008, 0.08 * scale);
  // Extra epsilon so artwork never sits inside the beveled front face.
  const artZ = frontFaceZ(t) + artDepth / 2 + 0.004;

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
      bevelThickness: bevel,
      bevelSize: Math.min(w, h) * 0.015,
      // More bevel segments + curve segments → smoother rim highlights
      bevelSegments: 4,
      curveSegments: 64,
      steps: 1,
    });
    geo.center();
    // Ensure smooth shading on the extruded walls (avoids faceted look)
    geo.computeVertexNormals();
    return geo;
  }, [shape, t, w, h, bevel]);

  /**
   * Artwork as a thin front plane (not ExtrudeGeometry).
   * Extrude + UV mapping was failing to show multicolor lettering in WebGL
   * (preview looked like a solid base-color body). A plane with the PNG
   * (transparent outside the subject) sits just in front of the beveled face.
   */
  const artPlaneSize = useMemo(() => {
    // Artwork sits on the plate body (exclude ring protrusion roughly via
    // the smaller of silhouette AABB vs declared plate size).
    const bodyW = Math.min(silBounds.bw, silhouette.widthMm || widthMm);
    const bodyH = Math.min(silBounds.bh, silhouette.heightMm || heightMm);
    return { pw: bodyW * scale * 0.92, ph: bodyH * scale * 0.92 };
  }, [silhouette, scale, silBounds, widthMm, heightMm]);

  const baseColor = colors[0]?.hex ?? "#F5F5F0";
  const textColor = colors[2]?.hex ?? colors[1]?.hex ?? "#1A1A1A";

  const colorKey = colors.map((c) => c.hex).join("|");
  const [artTexture, setArtTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!artworkUrl) {
      setArtTexture(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    let texToDispose: THREE.Texture | null = null;

    function applyTex(tex: THREE.Texture) {
      if (cancelled) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      // ExtrudeGeometry front-cap UVs are Y-up from the shape; keep PNG top at top.
      tex.flipY = true;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      texToDispose = tex;
      setArtTexture(tex);
    }

    async function loadViaBlob(url: string) {
      const res = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!res.ok) throw new Error(`artwork fetch ${res.status}`);
      const blob = await res.blob();
      objectUrl = URL.createObjectURL(blob);
      return loadViaImage(objectUrl);
    }

    function loadViaImage(url: string): Promise<void> {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            // Canvas round-trip → CanvasTexture: works for data:/blob:/same-origin
            // and avoids WebGL TextureLoader failures on some signed CDN URLs.
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("no 2d context"));
              return;
            }
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            // Interim live remap: snap artwork pixels onto customer filament swatches
            // without regenerating AI artwork (Stage 4 stopgap until geometry API).
            if (colors.length > 0) {
              const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const remapped = remapImageDataToSwatches(src, colors);
              const pixels = new Uint8ClampedArray(remapped.data);
              ctx.putImageData(
                new ImageData(pixels, remapped.width, remapped.height),
                0,
                0,
              );
            }
            const tex = new THREE.CanvasTexture(canvas);
            applyTex(tex);
            resolve();
          } catch (e) {
            reject(e);
          }
        };
        img.onerror = () => reject(new Error("image decode failed"));
        img.src = url;
      });
    }

    async function load() {
      try {
        await loadViaBlob(artworkUrl!);
      } catch {
        try {
          await loadViaImage(artworkUrl!);
        } catch {
          if (!cancelled) setArtTexture(null);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (texToDispose) texToDispose.dispose();
    };
  }, [artworkUrl, colorKey, colors]);

  return (
    <group rotation={[face === -1 ? Math.PI : 0, 0, 0]}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial color={baseColor} roughness={0.55} metalness={0.05} />
      </mesh>
      {/*
        Multicolor artwork MUST sit in front of the beveled body front face.
        Previously z≈t/2 sat inside the bevel → depth test hid white lettering
        and the preview looked like a solid base-color extrusion.
      */}
      {artTexture ? (
        <mesh
          position={[0, 0, artZ]}
          castShadow
          renderOrder={2}
        >
          <planeGeometry args={[artPlaneSize.pw, artPlaneSize.ph]} />
          {/*
            Unlit plane so white lettering stays bright. alphaTest cuts clear
            PNG pixels; plane sits just in front of bevel frontFaceZ.
          */}
          <meshBasicMaterial
            map={artTexture}
            transparent
            alphaTest={0.05}
            depthWrite={false}
            depthTest
            side={THREE.DoubleSide}
            toneMapped={false}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
          />
        </mesh>
      ) : null}
      {nameText?.trim() ? (
        <NamePlate
          text={nameText.trim().slice(0, 16)}
          color={textColor}
          y={-h * 0.22}
          z={artZ + artDepth / 2 + 0.002}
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
    <mesh position={[0, y, z]} renderOrder={3}>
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
