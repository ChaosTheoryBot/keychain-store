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
  normalizeLoopSide,
  normalizeShapeMode,
  sizeArtMmForPlate,
  sizePlateFromArtAspect,
  type LoopSide,
  type Point2,
  type ShapeMode,
} from "@/lib/preview/plate-geometry";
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

function artBounds(rgba: Uint8Array, width: number, height: number) {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3] ?? 0;
      if (a < 16) continue;
      found = true;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!found) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, w: width, h: height };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: Math.max(1, maxX - minX + 1),
    h: Math.max(1, maxY - minY + 1),
  };
}

function sampleArt(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  bounds: ReturnType<typeof artBounds>,
  u: number,
  v: number,
): [number, number, number, number] {
  // u,v in 0..1 over art bounds (v=0 top)
  const x = bounds.minX + u * (bounds.w - 1);
  const y = bounds.minY + v * (bounds.h - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(srcW - 1, x0 + 1);
  const y1 = Math.min(srcH - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const pick = (xx: number, yy: number) => {
    const i = (yy * srcW + xx) * 4;
    return [
      rgba[i] ?? 0,
      rgba[i + 1] ?? 0,
      rgba[i + 2] ?? 0,
      rgba[i + 3] ?? 0,
    ] as const;
  };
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
  const bounds = artBounds(input.rgba, input.width, input.height);
  const marginMm = clampPlateMarginMm(PRINT_DEFAULTS.borderMm);
  const artSized = sizeArtMmForPlate(bounds.w, bounds.h, {
    maxBodyMm: PRINT_DEFAULTS.widthMm,
    marginMm,
    roundness: cornerRoundness,
    mode: shape,
  });
  const wallMm = clampLoopWallMm(PRINT_DEFAULTS.holeWallMm);
  const holeDiameterMm = Math.max(
    PRINT_DEFAULTS.holeDiameterMm,
    MANUFACTURING_TOLERANCE_MM,
  );

  let exterior: Point2[];
  let hole: { x: number; y: number; radiusMm: number };
  let widthMm: number;
  let heightMm: number;
  let artSafeHalfW: number;
  let artSafeHalfH: number;
  let artCenter: Point2 = { x: 0, y: 0 };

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

  if (shape === "shape") {
    const plate = fromShapePlate(cornerRoundness);
    exterior = plate.exterior;
    hole = plate.hole;
    widthMm = plate.widthMm;
    heightMm = plate.heightMm;
    artSafeHalfW = plate.artSafeHalfW;
    artSafeHalfH = plate.artSafeHalfH;
    artCenter = plate.artCenter;
  } else {
    const sil = extractSilhouetteFromRgba(
      input.rgba,
      input.width,
      input.height,
      artSized.artWidthMm,
      artSized.artHeightMm,
      holeDiameterMm,
      marginMm,
      wallMm,
      holePlacement,
      { bridgeShallowGaps: input.bridgeShallowGaps !== false },
    );
    if (!sil) {
      // Fallback Shape plate — still always includes integrated loop.
      const plate = fromShapePlate(0.35);
      exterior = plate.exterior;
      hole = plate.hole;
      widthMm = plate.widthMm;
      heightMm = plate.heightMm;
      artSafeHalfW = plate.artSafeHalfW;
      artSafeHalfH = plate.artSafeHalfH;
      artCenter = plate.artCenter;
    } else {
      exterior = sil.exterior;
      hole = sil.hole;
      widthMm = sil.widthMm;
      heightMm = sil.heightMm;
      artSafeHalfW = artSized.artWidthMm / 2;
      artSafeHalfH = artSized.artHeightMm / 2;
      artCenter = sil.artCenter;
    }
  }

  // Every mode (Contour, Shape, plain logo) must keep an integrated loop.
  if (!holeIsIntegrated({ exterior, hole }, wallMm * 0.75).ok) {
    const plate = fromShapePlate(shape === "shape" ? cornerRoundness : 0.35);
    exterior = plate.exterior;
    hole = plate.hole;
    widthMm = plate.widthMm;
    heightMm = plate.heightMm;
    artSafeHalfW = plate.artSafeHalfW;
    artSafeHalfH = plate.artSafeHalfH;
    artCenter = plate.artCenter;
  }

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
        // Plate margin band (opaque silhouette for MakerWorld)
        png.data[i] = 245;
        png.data[i + 1] = 245;
        png.data[i + 2] = 240;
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
      );
      if (a < 16) {
        // Transparent logo pixels → plate body shows through
        png.data[i] = 245;
        png.data[i + 1] = 245;
        png.data[i + 2] = 240;
        png.data[i + 3] = edgeAlpha;
      } else {
        png.data[i] = r;
        png.data[i + 1] = g;
        png.data[i + 2] = b;
        png.data[i + 3] = edgeAlpha;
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
  };
}
