"use client";

import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, ContactShadows, Environment } from "@react-three/drei";
import { KeychainMesh, type PreviewColor } from "@/components/preview/keychain-mesh";
import { studioConfig } from "@/config/studio";
import {
  demoAppleSilhouette,
  extractSilhouetteFromImageUrl,
  type SilhouettePath,
} from "@/lib/preview/silhouette";

type Props = {
  colors?: PreviewColor[];
  widthMm?: number;
  heightMm?: number;
  thicknessMm?: number;
  className?: string;
  /** Manufacturable artwork URL — drives subject-shaped body */
  artworkUrl?: string | null;
  /** Name / text placed on the keychain face */
  nameText?: string;
};

export function KeychainPreview({
  colors = [{ hex: "#F5F5F0" }, { hex: "#0F766E" }],
  widthMm = studioConfig.preview.defaultWidthMm,
  heightMm = studioConfig.preview.defaultHeightMm,
  thicknessMm = studioConfig.preview.defaultThicknessMm,
  className,
  artworkUrl,
  nameText,
}: Props) {
  const [face, setFace] = useState<1 | -1>(1);
  const [colorOverrides, setColorOverrides] = useState<PreviewColor[] | null>(
    null,
  );
  const [sizeMm, setSizeMm] = useState(widthMm);
  const [silhouette, setSilhouette] = useState<SilhouettePath | null>(() =>
    demoAppleSilhouette(widthMm),
  );
  const [silError, setSilError] = useState<string | null>(null);

  const activeColors = colorOverrides ?? colors;
  const colorKey = colors.map((c) => c.hex).join("|");

  const clamped = Math.min(
    studioConfig.preview.maxWidthMm,
    Math.max(studioConfig.preview.minWidthMm, sizeMm),
  );
  const heightScaled = (heightMm / widthMm) * clamped;

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setSilError(null);
      if (!artworkUrl) {
        setSilhouette(demoAppleSilhouette(clamped));
        return;
      }
      try {
        const path = await extractSilhouetteFromImageUrl(
          artworkUrl,
          clamped,
          heightScaled,
          studioConfig.preview.holeDiameterMm,
        );
        if (cancelled) return;
        if (path) {
          setSilhouette(path);
        } else {
          setSilError("Could not read a clear subject outline from artwork.");
          setSilhouette(demoAppleSilhouette(clamped));
        }
      } catch {
        if (!cancelled) {
          setSilError("Artwork silhouette unavailable — showing demo shape.");
          setSilhouette(demoAppleSilhouette(clamped));
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, clamped, heightScaled]);

  return (
    <div className={className}>
      <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-border bg-warm-wash">
        <p className="absolute left-3 top-3 z-10 rounded-md bg-charcoal/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-white">
          Subject-shaped preview · matches manufacturing silhouette
        </p>
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-sm text-muted">
              Loading 3D preview…
            </div>
          }
        >
          <Canvas
            key={`${colorKey}|${artworkUrl ?? "demo"}|${clamped}`}
            camera={{ position: [0, 0, 0.9], fov: 35 }}
            dpr={[1, 1.5]}
            gl={{ antialias: true, powerPreference: "low-power" }}
            className="touch-none"
          >
            <ambientLight intensity={0.65} />
            <directionalLight position={[2, 3, 4]} intensity={0.85} />
            <KeychainMesh
              widthMm={clamped}
              heightMm={heightScaled}
              thicknessMm={thicknessMm}
              holeDiameterMm={studioConfig.preview.holeDiameterMm}
              colors={activeColors}
              face={face}
              silhouette={silhouette}
              nameText={nameText}
            />
            <ContactShadows
              position={[0, -0.28, 0]}
              opacity={0.35}
              scale={1.2}
              blur={2.5}
              far={0.6}
            />
            <Environment preset="city" environmentIntensity={0.35} />
            <OrbitControls
              enablePan={false}
              minDistance={0.45}
              maxDistance={1.6}
              enableDamping
              dampingFactor={0.08}
            />
          </Canvas>
        </Suspense>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFace((f) => (f === 1 ? -1 : 1))}
          className="rounded-full border border-border bg-background-elevated px-3 py-1.5 text-xs font-semibold text-charcoal"
        >
          Show {face === 1 ? "back" : "front"}
        </button>
        <button
          type="button"
          onClick={() => setColorOverrides(null)}
          className="rounded-full border border-border bg-background-elevated px-3 py-1.5 text-xs font-semibold text-charcoal"
        >
          Reset colors
        </button>
        <label className="flex items-center gap-2 text-xs text-muted">
          Size
          <input
            type="range"
            min={studioConfig.preview.minWidthMm}
            max={studioConfig.preview.maxWidthMm}
            value={clamped}
            onChange={(e) => setSizeMm(Number(e.target.value))}
            className="w-24 accent-[var(--accent)]"
          />
          <span className="tabular-nums text-charcoal">{clamped} mm</span>
        </label>
      </div>

      <div className="mt-3">
        <p className="text-xs font-medium text-muted">Preview colors</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {activeColors.map((c, i) => (
            <label key={`${c.hex}-${i}`} className="flex items-center gap-1.5 text-xs">
              <input
                type="color"
                value={c.hex}
                onChange={(e) => {
                  const next = activeColors.map((color, idx) =>
                    idx === i ? { hex: e.target.value } : color,
                  );
                  setColorOverrides(next);
                }}
                className="h-8 w-8 cursor-pointer rounded border border-border bg-transparent p-0"
                aria-label={`Color ${i + 1}`}
              />
              <span className="text-soft-gray">{c.hex}</span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-soft-gray">
          Body follows your artwork silhouette (not a round plaque). Keyring
          hole sits on a top boss. Estimated size ~
          {clamped}×{Math.round(heightScaled)}×{thicknessMm} mm.
        </p>
        {silError ? (
          <p className="mt-1 text-[11px] text-amber-800">{silError}</p>
        ) : null}
      </div>
    </div>
  );
}
