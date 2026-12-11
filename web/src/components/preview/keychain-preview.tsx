"use client";

import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, ContactShadows, Environment } from "@react-three/drei";
import { KeychainMesh, type PreviewColor } from "@/components/preview/keychain-mesh";
import { studioConfig } from "@/config/studio";
import { PRINT_DEFAULTS, AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import {
  buildGeometricSilhouette,
  demoNeutralSilhouette,
  extractSilhouetteFromImageUrl,
  type HolePlacement,
  type PreviewShapeId,
  type SilhouettePath,
} from "@/lib/preview/silhouette";

type Props = {
  colors?: PreviewColor[];
  widthMm?: number;
  heightMm?: number;
  thicknessMm?: number;
  holeDiameterMm?: number;
  borderMm?: number;
  holePlacement?: HolePlacement;
  shape?: PreviewShapeId;
  className?: string;
  /** Manufacturable artwork URL — drives subject-shaped body */
  artworkUrl?: string | null;
  /** Name / text placed on the keychain face */
  nameText?: string;
  /** When true, hide the local size/color tinkering (configure owns those knobs). */
  controlled?: boolean;
  /**
   * Relief raise (mm). Finish changes update this only — silhouette/AI
   * artwork URL must NOT refetch when finish changes.
   */
  artworkHeightMm?: number;
  /** Finish label for the preview badge */
  finishLabel?: string;
};

export function KeychainPreview({
  colors = [{ hex: "#F5F5F0" }, { hex: "#1A1A1A" }],
  widthMm = studioConfig.preview.defaultWidthMm,
  heightMm = studioConfig.preview.defaultHeightMm,
  thicknessMm = studioConfig.preview.defaultThicknessMm,
  holeDiameterMm = PRINT_DEFAULTS.holeDiameterMm,
  borderMm = PRINT_DEFAULTS.borderMm,
  holePlacement = "top_center",
  shape = "custom_contour",
  className,
  artworkUrl,
  nameText,
  controlled = false,
  artworkHeightMm = 0.6,
  finishLabel,
}: Props) {
  const [face, setFace] = useState<1 | -1>(1);
  const [silhouette, setSilhouette] = useState<SilhouettePath | null>(null);
  const [silError, setSilError] = useState<string | null>(null);
  const [silLoading, setSilLoading] = useState(Boolean(artworkUrl));

  const activeColors = colors.slice(0, AMS_MAX_FILAMENT_COLORS);
  const colorKey = activeColors.map((c) => c.hex).join("|");

  const clamped = Math.min(
    studioConfig.preview.maxWidthMm,
    Math.max(studioConfig.preview.minWidthMm, widthMm),
  );
  const heightScaled = (heightMm / widthMm) * clamped;

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setSilError(null);
      // Geometric shapes: live relocate without AI regeneration.
      if (shape === "circle" || shape === "square" || shape === "rectangle") {
        setSilhouette(
          buildGeometricSilhouette(
            shape,
            clamped,
            heightScaled,
            holeDiameterMm,
            PRINT_DEFAULTS.holeWallMm,
            holePlacement,
          ),
        );
        setSilLoading(false);
        return;
      }
      if (!artworkUrl) {
        // Empty studio: neutral placeholder only (no artwork panel).
        setSilhouette(demoNeutralSilhouette(clamped));
        setSilLoading(false);
        return;
      }
      setSilLoading(true);
      setSilhouette(null);
      try {
        const path = await extractSilhouetteFromImageUrl(
          artworkUrl,
          clamped,
          heightScaled,
          holeDiameterMm,
          borderMm,
          holePlacement,
        );
        if (cancelled) return;
        if (path) {
          setSilhouette(path);
          setSilError(null);
        } else {
          setSilhouette(null);
          setSilError(
            "Could not read a clear subject outline from artwork. Try regenerating with a plainer background, or approve again after a simpler image.",
          );
        }
      } catch {
        if (!cancelled) {
          setSilhouette(null);
          setSilError(
            "Artwork silhouette unavailable. Regenerate the image or retry — we will not show a fake placeholder shape.",
          );
        }
      } finally {
        if (!cancelled) setSilLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    artworkUrl,
    clamped,
    heightScaled,
    holeDiameterMm,
    borderMm,
    holePlacement,
    shape,
  ]);

  const showMesh = Boolean(silhouette && silhouette.exterior.length >= 6);
  const awaitingArtwork = Boolean(artworkUrl) && (silLoading || !showMesh);

  return (
    <div className={className}>
      <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-border bg-warm-wash">
        <p className="absolute left-3 top-3 z-10 rounded-md bg-charcoal/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-white">
          {shape === "circle" || shape === "square" || shape === "rectangle"
            ? `${shape} · live ring preview`
            : "Custom contour · auto conversion"}
          {finishLabel ? ` · ${finishLabel}` : ""}
        </p>
        {awaitingArtwork && silError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm font-medium text-amber-900">{silError}</p>
            <p className="text-xs text-muted">
              No rounded-square fallback or solid color panel is shown — regenerate
              for a clean silhouette, then approve again.
            </p>
          </div>
        ) : awaitingArtwork && silLoading ? (
          <div className="flex h-full items-center justify-center text-sm text-muted">
            Reading subject outline…
          </div>
        ) : showMesh && silhouette ? (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center text-sm text-muted">
                Loading 3D preview…
              </div>
            }
          >
            <Canvas
              key={`${colorKey}|${artworkUrl ?? "demo"}|${clamped}|${shape}|${holePlacement}|${holeDiameterMm}|${artworkHeightMm}`}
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
                holeDiameterMm={holeDiameterMm}
                colors={activeColors}
                face={face}
                silhouette={silhouette}
                nameText={nameText}
                artworkUrl={artworkUrl}
                artworkHeightMm={artworkHeightMm}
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
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted">
            Generate or upload artwork to preview the keychain shape.
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFace((f) => (f === 1 ? -1 : 1))}
          disabled={!showMesh}
          className="rounded-full border border-border bg-background-elevated px-3 py-1.5 text-xs font-semibold text-charcoal disabled:opacity-40"
        >
          Show {face === 1 ? "back" : "front"}
        </button>
        {!controlled ? (
          <p className="text-[11px] text-soft-gray">
            ≤{AMS_MAX_FILAMENT_COLORS} AMS colors · ~
            {clamped}×{Math.round(heightScaled)}×{thicknessMm} mm
          </p>
        ) : (
          <p className="text-[11px] text-soft-gray">
            Live geometry · finish {artworkHeightMm.toFixed(1)} mm raise ·
            rotate to inspect
          </p>
        )}
      </div>

      {silError && showMesh ? (
        <p className="mt-2 text-[11px] text-amber-800">{silError}</p>
      ) : null}
    </div>
  );
}
