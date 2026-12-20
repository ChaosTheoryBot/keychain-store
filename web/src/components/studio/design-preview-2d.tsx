"use client";

import { useEffect, useRef, useState } from "react";
import { clampLoopWallMm } from "@/config/manufacturing-tolerance";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import {
  buildShapePlate,
  clampPlateMarginMm,
  nextBodyCapForOverallSize,
  normalizeLoopSide,
  normalizeShapeMode,
  sizeArtMmForPlate,
  type LoopSide,
  type Point2,
  type ShapeMode,
} from "@/lib/preview/plate-geometry";
import {
  extractSilhouetteFromImageUrl,
  type SilhouettePath,
} from "@/lib/preview/silhouette";

type Props = {
  imageUrl?: string | null;
  /**
   * When set (AI Contour / approved plate), draw this baked PNG directly —
   * do not re-extract a geometric silhouette.
   */
  bakedPlateUrl?: string | null;
  title?: string;
  className?: string;
  shape?: ShapeMode | string;
  cornerRoundness?: number;
  holePlacement?: LoopSide | string;
  /** Subtle status while Contour AI runs. */
  contourStatus?: "idle" | "generating" | "ready" | "fallback" | null;
  contourNote?: string | null;
};

function drawPath(
  ctx: CanvasRenderingContext2D,
  pts: Point2[],
  scale: number,
  cx: number,
  cy: number,
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const x = cx + p.x * scale;
    const y = cy - p.y * scale; // Y up → canvas Y down
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * 2D keychain preview: Contour or Shape plate with integrated loop hole.
 * Logo sits inside a visible margin band; matches the baked MakerWorld PNG.
 */
export function DesignPreview2d({
  imageUrl,
  bakedPlateUrl,
  title = "Design preview",
  className,
  shape: shapeProp = "contour",
  cornerRoundness = 0.35,
  holePlacement = "top",
  contourStatus = null,
  contourNote = null,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"idle" | "drawing" | "ready" | "error">(
    "idle",
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const plateUrl = bakedPlateUrl || null;
    const artUrl = imageUrl || null;
    if (!canvas || (!plateUrl && !artUrl)) {
      setStatus("idle");
      return;
    }

    let cancelled = false;
    setStatus("drawing");

    void (async () => {
      try {
        // Pre-baked Contour/Shape plate (AI or approve) — show as-is.
        if (plateUrl) {
          const img = await loadImage(plateUrl);
          if (cancelled) return;
          const css = 360;
          const scale = css / Math.max(img.naturalWidth, img.naturalHeight, 1);
          const w = Math.max(64, Math.round(img.naturalWidth * scale));
          const h = Math.max(64, Math.round(img.naturalHeight * scale));
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          setStatus("ready");
          return;
        }

        const shape = normalizeShapeMode(shapeProp);
        const loop = normalizeLoopSide(holePlacement);
        const img = await loadImage(artUrl!);
        if (cancelled) return;

        const artW = img.naturalWidth || img.width;
        const artH = img.naturalHeight || img.height;
        const marginMm = clampPlateMarginMm(PRINT_DEFAULTS.borderMm);
        const configuredOverallMm = PRINT_DEFAULTS.widthMm;

        let plate: {
          exterior: Point2[];
          hole: { x: number; y: number; radiusMm: number };
          widthMm: number;
          heightMm: number;
          artSafeHalfW: number;
          artSafeHalfH: number;
          artCenter: Point2;
        };

        const wallMm = clampLoopWallMm(PRINT_DEFAULTS.holeWallMm);

        async function buildPreviewPlate(bodyCapMm: number) {
          const artSized = sizeArtMmForPlate(artW, artH, {
            maxBodyMm: bodyCapMm,
            marginMm,
            roundness: cornerRoundness,
            mode: shape,
          });
          if (shape === "shape") {
            return buildShapePlate({
              widthMm: artSized.artWidthMm + 2 * marginMm,
              heightMm: artSized.artHeightMm + 2 * marginMm,
              roundness: cornerRoundness,
              loopSide: loop,
              holeDiameterMm: PRINT_DEFAULTS.holeDiameterMm,
              wallMm,
              artHalfW: artSized.artWidthMm / 2,
              artHalfH: artSized.artHeightMm / 2,
              marginMm,
            });
          }
          const sil: SilhouettePath | null = await extractSilhouetteFromImageUrl(
            artUrl!,
            artSized.artWidthMm,
            artSized.artHeightMm,
            PRINT_DEFAULTS.holeDiameterMm,
            marginMm,
            loop,
            wallMm,
          );
          if (!sil) {
            return buildShapePlate({
              widthMm: artSized.artWidthMm + 2 * marginMm,
              heightMm: artSized.artHeightMm + 2 * marginMm,
              roundness: 0.35,
              loopSide: loop,
              holeDiameterMm: PRINT_DEFAULTS.holeDiameterMm,
              wallMm,
              artHalfW: artSized.artWidthMm / 2,
              artHalfH: artSized.artHeightMm / 2,
              marginMm,
            });
          }
          return {
            exterior: sil.exterior,
            hole: sil.hole,
            widthMm: sil.widthMm,
            heightMm: sil.heightMm,
            artSafeHalfW: artSized.artWidthMm / 2,
            artSafeHalfH: artSized.artHeightMm / 2,
            artCenter: sil.artCenter,
          };
        }

        let bodyCapMm: number = configuredOverallMm;
        plate = await buildPreviewPlate(bodyCapMm);
        for (let i = 0; i < 7; i++) {
          const overall = Math.max(plate.widthMm, plate.heightMm);
          if (Math.abs(overall - configuredOverallMm) <= 0.2) break;
          const nextCap = nextBodyCapForOverallSize(
            bodyCapMm,
            overall,
            configuredOverallMm,
          );
          if (Math.abs(nextCap - bodyCapMm) < 0.02) break;
          bodyCapMm = nextCap;
          plate = await buildPreviewPlate(bodyCapMm);
        }

        if (cancelled) return;

        const pad = 4;
        const css = 360;
        const scale = css / Math.max(plate.widthMm + pad * 2, plate.heightMm + pad * 2);
        const w = Math.round((plate.widthMm + pad * 2) * scale);
        const h = Math.round((plate.heightMm + pad * 2) * scale);
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, w, h);
        const cx = w / 2;
        const cy = h / 2;

        ctx.imageSmoothingEnabled = true;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";

        // Plate body (margin band shows around the logo)
        drawPath(ctx, plate.exterior, scale, cx, cy);
        ctx.fillStyle = "#F5F5F0";
        ctx.fill();

        // Artwork clipped to plate, sized to artSafe box (margin remains)
        ctx.save();
        drawPath(ctx, plate.exterior, scale, cx, cy);
        ctx.clip();
        const artWmm = plate.artSafeHalfW * 2;
        const artHmm = plate.artSafeHalfH * 2;
        const ax = cx + plate.artCenter.x * scale - plate.artSafeHalfW * scale;
        const ay = cy - plate.artCenter.y * scale - plate.artSafeHalfH * scale;
        ctx.drawImage(img, ax, ay, artWmm * scale, artHmm * scale);
        ctx.restore();

        // Punch loop hole
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.arc(
          cx + plate.hole.x * scale,
          cy - plate.hole.y * scale,
          plate.hole.radiusMm * scale,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.restore();

        // Outline for clarity
        drawPath(ctx, plate.exterior, scale, cx, cy);
        ctx.strokeStyle = "rgba(30,30,30,0.35)";
        ctx.lineWidth = 1.5;
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(
          cx + plate.hole.x * scale,
          cy - plate.hole.y * scale,
          plate.hole.radiusMm * scale,
          0,
          Math.PI * 2,
        );
        ctx.strokeStyle = "rgba(30,30,30,0.45)";
        ctx.stroke();

        // Subtle margin guide (logo bounds)
        ctx.strokeStyle = "rgba(30,30,30,0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(
          ax,
          ay,
          artWmm * scale,
          artHmm * scale,
        );

        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [imageUrl, bakedPlateUrl, shapeProp, cornerRoundness, holePlacement]);

  const showCanvas = Boolean(bakedPlateUrl || imageUrl);
  const footer =
    contourStatus === "generating"
      ? "Building Contour with AI… (a few seconds)"
      : status === "drawing"
        ? "Drawing plate + loop…"
        : contourNote
          ? contourNote
          : "Transparent PNG · hole cutout · MakerWorld-ready";

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-border ${className ?? ""}`}
    >
      <div
        className="relative flex aspect-square items-center justify-center p-4 sm:p-6"
        style={{
          // High-contrast checkerboard so PNG transparency stays obvious on dark UI.
          backgroundColor: "#c8c5be",
          backgroundImage:
            "linear-gradient(45deg, #9e9a91 25%, transparent 25%), linear-gradient(-45deg, #9e9a91 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #9e9a91 75%), linear-gradient(-45deg, transparent 75%, #9e9a91 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
        }}
      >
        {showCanvas ? (
          <canvas
            ref={canvasRef}
            className="max-h-full max-w-full object-contain drop-shadow-sm"
            aria-label={title}
          />
        ) : (
          <div className="max-w-[16rem] rounded-xl bg-background/90 p-4 text-center backdrop-blur-sm">
            <p className="font-display text-lg font-semibold text-charcoal">
              Your keychain shape
            </p>
            <p className="mt-2 text-sm text-muted">
              Contour or Shape plate with a hanging loop — transparent PNG with
              a true hole cutout.
            </p>
          </div>
        )}
        {contourStatus === "generating" ? (
          <div
            className="absolute inset-0 flex items-center justify-center bg-background/55 backdrop-blur-[2px]"
            role="status"
            aria-live="polite"
          >
            <p className="mx-4 max-w-[14rem] rounded-xl bg-background-elevated/95 px-3 py-2 text-center text-sm font-medium text-charcoal shadow-sm">
              Generating Contour…
            </p>
          </div>
        ) : null}
      </div>
      <p className="border-t border-border bg-background-elevated px-3 py-2 text-center text-[11px] font-medium tracking-wide text-soft-gray normal-case">
        {footer}
      </p>
    </div>
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image_load_failed"));
    img.src = url;
  });
}
