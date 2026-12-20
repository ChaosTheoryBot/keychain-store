/**
 * Rasterize Contour/Shape plate + integrated loop hole into a MakerWorld-ready PNG.
 * Outside the plate and the loop hole are fully transparent (PNG alpha cutouts).
 * Opaque pixels define the keychain silhouette (plate body + logo); hole is a true cutout.
 * Logo sits inside a visible margin (≥ 0.4 mm at print size).
 */

import { PNG } from "pngjs";
import {
  clampLoopWallMm,
  MANUFACTURING_TOLERANCE_MM,
} from "@/config/manufacturing-tolerance";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import {
  buildShapePlate,
  clampPlateMarginMm,
  holeIsIntegrated,
  nextBodyCapForOverallSize,
  normalizeLoopSide,
  normalizeShapeMode,
  sizeArtMmForPlate,
  sizePlateFromArtAspect,
  type LoopSide,
  type Point2,
  type ShapeMode,
} from "@/lib/preview/plate-geometry";
import { alphaBounds, cropRgba, subjectBounds } from "@/lib/preview/contour-margin";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";

export { sizePlateFromArtAspect };

export type BakePlateInput = {
  rgba: Uint8Array;
  width: number;
  height: number;
  shape?: ShapeMode | string;
  cornerRoundness?: number;
  holePlacement?: LoopSide | string;
  /** Output raster long-edge (px). */
  outSizePx?: number;
  /** Bridge shallow letter openings (default true). */
  bridgeShallowGaps?: boolean;
  /** Contour offset / plate margin in mm. */
  marginMm?: number;
  /**
   * Configured overall keychain size in mm, including the keyring loop.
   * The body is scaled so max(width, height) after attaching the loop matches this.
   */
  maxBodyMm?: number;
  holeDiameterMm?: number;
  holeWallMm?: number;
  /** Solid backing RGB. Defaults to warm off-white for Shape/legacy bakes. */
  backingColor?: { r: number; g: number; b: number };
  /** Optional outer border color. When omitted, the margin uses the backing color. */
  borderColor?: { r: number; g: number; b: number } | null;
  /**
   * When true, copy nearest original logo pixels (no bilinear blend).
   * Uploaded-logo composites must keep brand colors.
   */
  preserveOriginalPixels?: boolean;
  /** Structural bridge width in mm. */
  bridgeWidthMm?: number;
  /** 0 = follow notches, 1 = smoother contour. */
  smoothness?: number;
  /** Simplified contour uses stronger close + shallow bridging. */
  simplifyContour?: boolean;
};

export type BakePlateResult = {
  png: Buffer;
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
  shape: ShapeMode;
  cornerRoundness: number;
  holePlacement: LoopSide;
  marginMm: number;
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  artCenter: Point2;
  artHalfW: number;
  artHalfH: number;
};

function pointInPoly(pt: Point2, poly: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const intersect =
      a.y > pt.y !== b.y > pt.y &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y + 1e-12) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function artBounds(
  rgba: Uint8Array,
  width: number,
  height: number,
  mode: "alpha" | "subject",
) {
  return mode === "subject"
    ? subjectBounds(rgba, width, height)
    : alphaBounds(rgba, width, height);
}

function sampleArt(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  bounds: ReturnType<typeof artBounds>,
  u: number,
  v: number,
  nearest: boolean,
): [number, number, number, number] {
  // u,v in 0..1 over art bounds (v=0 top)
  const x = bounds.minX + u * (bounds.w - 1);
  const y = bounds.minY + v * (bounds.h - 1);
  const pick = (xx: number, yy: number) => {
    const i = (yy * srcW + xx) * 4;
    return [
      rgba[i] ?? 0,
      rgba[i + 1] ?? 0,
      rgba[i + 2] ?? 0,
      rgba[i + 3] ?? 0,
    ] as const;
  };
  if (nearest) {
    const xn = Math.min(srcW - 1, Math.max(0, Math.round(x)));
    const yn = Math.min(srcH - 1, Math.max(0, Math.round(y)));
    return [...pick(xn, yn)];
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(srcW - 1, x0 + 1);
  const y1 = Math.min(srcH - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const c00 = pick(x0, y0);
  const c10 = pick(x1, y0);
  const c01 = pick(x0, y1);
  const c11 = pick(x1, y1);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return [
    Math.round(lerp(lerp(c00[0], c10[0], tx), lerp(c01[0], c11[0], tx), ty)),
    Math.round(lerp(lerp(c00[1], c10[1], tx), lerp(c01[1], c11[1], tx), ty)),
    Math.round(lerp(lerp(c00[2], c10[2], tx), lerp(c01[2], c11[2], tx), ty)),
    Math.round(lerp(lerp(c00[3], c10[3], tx), lerp(c01[3], c11[3], tx), ty)),
  ];
}

/**
 * Bake artwork into Contour or Shape plate with integrated loop hole.
 */
export function bakeKeychainPlatePng(input: BakePlateInput): BakePlateResult {
  const shape = normalizeShapeMode(input.shape);
  const holePlacement = normalizeLoopSide(input.holePlacement);
  const cornerRoundness = Math.min(
    1,
    Math.max(0, input.cornerRoundness ?? 0.35),
  );
  const bounds = artBounds(
    input.rgba,
    input.width,
    input.height,
    shape === "contour" ? "subject" : "alpha",
  );
  const marginMm = clampPlateMarginMm(input.marginMm ?? PRINT_DEFAULTS.borderMm);
  const configuredOverallMm = input.maxBodyMm ?? PRINT_DEFAULTS.widthMm;
  const wallMm = clampLoopWallMm(input.holeWallMm ?? PRINT_DEFAULTS.holeWallMm);
  const holeDiameterMm = Math.max(
    input.holeDiameterMm ?? PRINT_DEFAULTS.holeDiameterMm,
    MANUFACTURING_TOLERANCE_MM,
  );
  const backing = input.backingColor ?? { r: 245, g: 245, b: 240 };
  const border = input.borderColor ?? null;
  const nearest = Boolean(input.preserveOriginalPixels);

  type PlateGeom = {
    exterior: Point2[];
    hole: { x: number; y: number; radiusMm: number };
    widthMm: number;
    heightMm: number;
    artSafeHalfW: number;
    artSafeHalfH: number;
    artCenter: Point2;
  };

  function buildGeometry(bodyCapMm: number): PlateGeom {
    const artSized = sizeArtMmForPlate(bounds.w, bounds.h, {
      maxBodyMm: bodyCapMm,
      marginMm,
      roundness: cornerRoundness,
      mode: shape,
    });

    function fromShapePlate(roundness: number) {
      return buildShapePlate({
        widthMm: artSized.artWidthMm + 2 * marginMm,
        heightMm: artSized.artHeightMm + 2 * marginMm,
        roundness,
        loopSide: holePlacement,
        holeDiameterMm,
        wallMm,
        artHalfW: artSized.artWidthMm / 2,
        artHalfH: artSized.artHeightMm / 2,
        marginMm,
      });
    }

    let geom: PlateGeom;
    if (shape === "shape") {
      const plate = fromShapePlate(cornerRoundness);
      geom = {
        exterior: plate.exterior,
        hole: plate.hole,
        widthMm: plate.widthMm,
        heightMm: plate.heightMm,
        artSafeHalfW: plate.artSafeHalfW,
        artSafeHalfH: plate.artSafeHalfH,
        artCenter: plate.artCenter,
      };
    } else {
      // Crop to the opaque art frame so silhouette mm-mapping matches logo paint.
      // Transparent canvas padding must not become extra plate on one side.
      const cropped = cropRgba(input.rgba, input.width, bounds);
      const sil = extractSilhouetteFromRgba(
        cropped,
        bounds.w,
        bounds.h,
        artSized.artWidthMm,
        artSized.artHeightMm,
        holeDiameterMm,
        marginMm,
        wallMm,
        holePlacement,
        {
          bridgeShallowGaps: input.bridgeShallowGaps,
          bridgeWidthMm: input.bridgeWidthMm,
          smoothness: input.smoothness,
          simplify: Boolean(input.simplifyContour),
        },
      );
      if (!sil) {
        // Fallback Shape plate — still always includes integrated loop.
        const plate = fromShapePlate(0.35);
        geom = {
          exterior: plate.exterior,
          hole: plate.hole,
          widthMm: plate.widthMm,
          heightMm: plate.heightMm,
          artSafeHalfW: plate.artSafeHalfW,
          artSafeHalfH: plate.artSafeHalfH,
          artCenter: plate.artCenter,
        };
      } else {
        geom = {
          exterior: sil.exterior,
          hole: sil.hole,
          widthMm: sil.widthMm,
          heightMm: sil.heightMm,
          artSafeHalfW: artSized.artWidthMm / 2,
          artSafeHalfH: artSized.artHeightMm / 2,
          artCenter: sil.artCenter,
        };
      }
    }

    // Every mode (Contour, Shape, plain logo) must keep an integrated loop.
    if (
      !holeIsIntegrated(
        { exterior: geom.exterior, hole: geom.hole },
        wallMm * 0.75,
      ).ok
    ) {
      const plate = fromShapePlate(shape === "shape" ? cornerRoundness : 0.35);
      geom = {
        exterior: plate.exterior,
        hole: plate.hole,
        widthMm: plate.widthMm,
        heightMm: plate.heightMm,
        artSafeHalfW: plate.artSafeHalfW,
        artSafeHalfH: plate.artSafeHalfH,
        artCenter: plate.artCenter,
      };
    }
    return geom;
  }

  // Size the body so the finished plate, including the loop, matches configured size.
  let bodyCapMm = configuredOverallMm;
  let geom = buildGeometry(bodyCapMm);
  for (let i = 0; i < 7; i++) {
    const overall = Math.max(geom.widthMm, geom.heightMm);
    if (Math.abs(overall - configuredOverallMm) <= 0.2) break;
    const nextCap = nextBodyCapForOverallSize(
      bodyCapMm,
      overall,
      configuredOverallMm,
    );
    if (Math.abs(nextCap - bodyCapMm) < 0.02) break;
    bodyCapMm = nextCap;
    geom = buildGeometry(bodyCapMm);
  }

  const {
    exterior,
    hole,
    widthMm,
    heightMm,
    artSafeHalfW,
    artSafeHalfH,
    artCenter,
  } = geom;

  const pad = 2;
  const outLong = input.outSizePx ?? 1024;
  const scale = outLong / Math.max(widthMm + pad * 2, heightMm + pad * 2);
  const outW = Math.max(64, Math.round((widthMm + pad * 2) * scale));
  const outH = Math.max(64, Math.round((heightMm + pad * 2) * scale));

  // RGBA PNG — start fully transparent (outside plate + hole stay alpha 0).
  const png = new PNG({ width: outW, height: outH, colorType: 6 });
  png.data.fill(0);

  const toMm = (px: number, py: number): Point2 => ({
    x: px / scale - widthMm / 2 - pad,
    y: heightMm / 2 + pad - py / scale, // Y up
  });

  const holeR2 = hole.radiusMm * hole.radiusMm;
  // 2×2 coverage samples for anti-aliased plate / hole edges.
  const aaOffsets = [0.2, 0.8] as const;

  for (let py = 0; py < outH; py++) {
    for (let px = 0; px < outW; px++) {
      const i = (py * outW + px) * 4;
      let cover = 0;
      let samples = 0;
      let sumX = 0;
      let sumY = 0;
      for (const ox of aaOffsets) {
        for (const oy of aaOffsets) {
          samples++;
          const mm = toMm(px + ox, py + oy);
          if (!pointInPoly(mm, exterior)) continue;
          const dx = mm.x - hole.x;
          const dy = mm.y - hole.y;
          if (dx * dx + dy * dy <= holeR2) continue; // hole cutout
          cover++;
          sumX += mm.x;
          sumY += mm.y;
        }
      }
      if (cover === 0) continue; // fully outside / hole → remain transparent

      const mm = {
        x: sumX / cover,
        y: sumY / cover,
      };
      const edgeAlpha = Math.round((255 * cover) / samples);

      // Map into art safe box around body center (not loop-shifted AABB)
      const u =
        (mm.x - artCenter.x + artSafeHalfW) / Math.max(artSafeHalfW * 2, 1e-3);
      const v =
        1 -
        (mm.y - artCenter.y + artSafeHalfH) / Math.max(artSafeHalfH * 2, 1e-3);
      if (u < 0 || u > 1 || v < 0 || v > 1) {
        const rim = border ?? backing;
        png.data[i] = rim.r;
        png.data[i + 1] = rim.g;
        png.data[i + 2] = rim.b;
        png.data[i + 3] = edgeAlpha;
        continue;
      }
      const [r, g, b, a] = sampleArt(
        input.rgba,
        input.width,
        input.height,
        bounds,
        u,
        v,
        nearest,
      );
      if (a < 16) {
        png.data[i] = backing.r;
        png.data[i + 1] = backing.g;
        png.data[i + 2] = backing.b;
        png.data[i + 3] = edgeAlpha;
      } else {
        png.data[i] = r;
        png.data[i + 1] = g;
        png.data[i + 2] = b;
        png.data[i + 3] = nearest ? 255 : edgeAlpha;
      }
    }
  }

  return {
    png: PNG.sync.write(png),
    width: outW,
    height: outH,
    widthMm,
    heightMm,
    shape,
    cornerRoundness,
    holePlacement,
    marginMm,
    exterior,
    hole,
    artCenter,
    artHalfW: artSafeHalfW,
    artHalfH: artSafeHalfH,
  };
}
