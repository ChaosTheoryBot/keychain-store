"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, ContactShadows, Environment } from "@react-three/drei";
import { KeychainMesh, type PreviewColor } from "@/components/preview/keychain-mesh";
import { studioConfig } from "@/config/studio";
import { PRINT_DEFAULTS, AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { DEFAULT_CORNER_ROUNDNESS } from "@/config/product";
import {
  demoNeutralSilhouette,
  extractSilhouetteFromImageUrl,
  type SilhouettePath,
} from "@/lib/preview/silhouette";
import {
  buildShapePlate,
  normalizeLoopSide,
  normalizeShapeMode,
  type ShapeMode,
} from "@/lib/preview/plate-geometry";

type Props = {
  colors?: PreviewColor[];
  widthMm?: number;
  heightMm?: number;
  thicknessMm?: number;
  holeDiameterMm?: number;
  borderMm?: number;
  holePlacement?: string;
  /** Contour (die-cut) or Shape (rounded rect + roundness). */
  shape?: string;
  /** 0 = square, 1 = pill/circle. Live preview — no artwork regen. */
  cornerRoundness?: number;
  className?: string;
  /** Manufacturable artwork URL — drives subject-shaped body in Contour mode */
  artworkUrl?: string | null;
  /** Name / text placed on the keychain face */
  nameText?: string;
  /** When true, hide the local size/color tinkering (configure owns those knobs). */
  controlled?: boolean;
};

export function KeychainPreview({
  colors = [{ hex: "#F5F5F0" }, { hex: "#1A1A1A" }],
  widthMm = studioConfig.preview.defaultWidthMm,
  heightMm = studioConfig.preview.defaultHeightMm,
  thicknessMm = studioConfig.preview.defaultThicknessMm,
  holeDiameterMm = PRINT_DEFAULTS.holeDiameterMm,
  borderMm = PRINT_DEFAULTS.borderMm,
  holePlacement = "top",
  shape = "contour",
  cornerRoundness = DEFAULT_CORNER_ROUNDNESS,
  className,
  artworkUrl,
  nameText,
  controlled = false,
}: Props) {
  const [face, setFace] = useState<1 | -1>(1);
  const [contourSilhouette, setContourSilhouette] =
    useState<SilhouettePath | null>(null);
  const [silError, setSilError] = useState<string | null>(null);
  const [silLoading, setSilLoading] = useState(Boolean(artworkUrl));

  const activeColors = colors.slice(0, AMS_MAX_FILAMENT_COLORS);
  const colorKey = activeColors.map((c) => c.hex).join("|");
  const shapeMode: ShapeMode = normalizeShapeMode(shape);
  const loopSide = normalizeLoopSide(holePlacement);

  const clamped = Math.min(
    studioConfig.preview.maxWidthMm,
    Math.max(studioConfig.preview.minWidthMm, widthMm),
  );
  const heightScaled = (heightMm / widthMm) * clamped;

  // Contour extraction only when artwork exists and mode is contour
  useEffect(() => {
    let cancelled = false;
    async function run() {
      setSilError(null);
      if (!artworkUrl || shapeMode !== "contour") {
        setContourSilhouette(null);
        setSilLoading(false);
        return;
      }
      setSilLoading(true);
      setContourSilhouette(null);
      try {
        const path = await extractSilhouetteFromImageUrl(
          artworkUrl,
          clamped,
          heightScaled,
          holeDiameterMm,
          borderMm,
          loopSide,
        );
        if (cancelled) return;
        if (path) {
          setContourSilhouette(path);
          setSilError(null);
        } else {
          setContourSilhouette(null);
          setSilError(
            "Could not read a clear subject outline from artwork. Try regenerating with a plainer background, or approve again after a simpler image.",
          );
        }
      } catch {
        if (!cancelled) {
          setContourSilhouette(null);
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
    shapeMode,
    clamped,
    heightScaled,
    holeDiameterMm,
    borderMm,
    loopSide,
  ]);

  // Shape-mode plate rebuilds live from roundness / size / loop — no art regen
  const shapePlate = useMemo(() => {
    if (shapeMode !== "shape") return null;
    return buildShapePlate({
      widthMm: clamped,
      heightMm: heightScaled,
      roundness: cornerRoundness,
      loopSide,
      holeDiameterMm,
      wallMm: PRINT_DEFAULTS.holeWallMm,
    });
  }, [
    shapeMode,
    clamped,
    heightScaled,
    cornerRoundness,
    loopSide,
    holeDiameterMm,
  ]);

  const emptyPlate = useMemo(() => {
    if (artworkUrl && shapeMode === "contour") return null;
    if (shapeMode === "shape" && artworkUrl) return null;
    return demoNeutralSilhouette(clamped, {
      mode: shapeMode,
      roundness: cornerRoundness,
      loopSide,
    });
  }, [artworkUrl, shapeMode, clamped, cornerRoundness, loopSide]);

  const silhouette: SilhouettePath | null = (() => {
    if (shapeMode === "shape") {
      // With or without artwork: Shape mode uses the rounded-rect plate.
      // Artwork is textured onto the face; body does not re-extract.
      if (shapePlate) {
        return {
          exterior: shapePlate.exterior,
          holes: shapePlate.holes,
          widthMm: shapePlate.widthMm,
          heightMm: shapePlate.heightMm,
          hole: shapePlate.hole,
        };
      }
    }
    if (artworkUrl && contourSilhouette) return contourSilhouette;
    return emptyPlate;
  })();

  const clipWarning =
    shapeMode === "shape" && shapePlate?.artCornerClipWarning
      ? "Rounding may clip logo corners — enlarge the plate or reduce roundness."
      : null;

  const showMesh = Boolean(silhouette && silhouette.exterior.length >= 6);
  const awaitingArtwork =
    shapeMode === "contour" &&
    Boolean(artworkUrl) &&
    (silLoading || !contourSilhouette);

  const badgeLabel =
    shapeMode === "shape"
      ? "Shape plate · live roundness"
      : artworkUrl
        ? "Contour preview · auto conversion"
        : "Empty-state preview · upload logo to generate";

  return (
    <div className={className}>
      <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-border bg-warm-wash">
        <p className="absolute left-3 top-3 z-10 rounded-md bg-charcoal/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-white">
          {badgeLabel}
        </p>
        {!artworkUrl && showMesh ? (
          <p className="pointer-events-none absolute left-3 right-3 top-12 z-10 rounded-md bg-charcoal/70 px-2 py-1.5 text-center text-[11px] text-white">
            Upload your logo to preview
          </p>
        ) : null}
        {awaitingArtwork && silError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm font-medium text-amber-900">{silError}</p>
            <p className="text-xs text-muted">
              No fake fallback is shown for failed contour reads — regenerate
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
              key={`${colorKey}|${artworkUrl ?? "demo"}|${clamped}|${loopSide}|${holeDiameterMm}|${shapeMode}|${cornerRoundness.toFixed(2)}`}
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
            Upload your logo to preview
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
            Matches conversion defaults used for 3MF export
          </p>
        )}
      </div>

      {clipWarning ? (
        <p className="mt-2 text-[11px] text-amber-800">{clipWarning}</p>
      ) : null}
      {silError && showMesh ? (
        <p className="mt-2 text-[11px] text-amber-800">{silError}</p>
      ) : null}
    </div>
  );
}
