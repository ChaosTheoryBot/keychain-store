/**
 * Hybrid Contour: AI supplies a solid plate mask; we composite the ORIGINAL
 * logo pixels and attach the loop/hole deterministically.
 */

import { PNG } from "pngjs";
import {
  MANUFACTURING_TOLERANCE_MM,
  clampLoopWallMm,
} from "@/config/manufacturing-tolerance";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import {
  attachIntegratedRing,
  clampPlateMarginMm,
  holeIsIntegrated,
  isValidSimpleExterior,
  normalizeLoopSide,
  sizeArtMmForPlate,
  type LoopSide,
  type Point2,
} from "@/lib/preview/plate-geometry";
import {
  cropRgba,
  subjectBounds,
  measureMaskSideInsetsPx,
  resizeRgbaNearest,
  unionLogoIntoMask,
} from "@/lib/preview/contour-margin";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";

export type MaskCompositeInput = {
  /** Original customer logo (RGBA). */
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  /** AI plate mask image (white plate on transparent or dark). */
  maskRgba: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  holePlacement?: LoopSide | string;
  outSizePx?: number;
};

export type MaskCompositeResult = {
  png: Buffer;
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
  holePlacement: LoopSide;
  marginMm: number;
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  artCenter: Point2;
  artHalfW: number;
  artHalfH: number;
};

function isPlatePixel(r: number, g: number, b: number, a: number): boolean {
  if (a < 24) return false;
  // White / near-white solid, or any opaque bright plate
  const lum = (r + g + b) / 3;
  return lum >= 200 || (a >= 200 && lum >= 160);
}

/** Binarize AI mask → opaque white plate on transparent. */
export function normalizePlateMask(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const on = isPlatePixel(
      rgba[o] ?? 0,
      rgba[o + 1] ?? 0,
      rgba[o + 2] ?? 0,
      rgba[o + 3] ?? 0,
    );
    if (on) {
      out[o] = 255;
      out[o + 1] = 255;
      out[o + 2] = 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

function pointInPoly(pt: Point2, poly: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const inter =
      a.y > pt.y !== b.y > pt.y &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y + 1e-12) + a.x;
    if (inter) inside = !inside;
  }
  return inside;
}

function sampleLogo(
  rgba: Uint8Array,
  w: number,
  h: number,
  u: number,
  v: number,
): [number, number, number, number] {
  const x = Math.min(w - 1, Math.max(0, u * (w - 1)));
  const y = Math.min(h - 1, Math.max(0, v * (h - 1)));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const pick = (xx: number, yy: number) => {
    const i = (yy * w + xx) * 4;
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
 * Build MakerWorld-ready Contour PNG from an AI plate mask + original logo.
 * Loop/hole are attached with manufacturing geometry (not from the model).
 */
export function compositeAiContourPlate(
  input: MaskCompositeInput,
): MaskCompositeResult | null {
  const holePlacement = normalizeLoopSide(input.holePlacement);
  const marginMm = clampPlateMarginMm(PRINT_DEFAULTS.borderMm);
  const wallMm = clampLoopWallMm(PRINT_DEFAULTS.holeWallMm);
  const holeDiameterMm = Math.max(
    PRINT_DEFAULTS.holeDiameterMm,
    MANUFACTURING_TOLERANCE_MM,
  );

  const maskResized = resizeRgbaNearest(
    input.maskRgba,
    input.maskWidth,
    input.maskHeight,
    input.logoWidth,
    input.logoHeight,
  );
  const maskNormFull = normalizePlateMask(
    maskResized,
    input.logoWidth,
    input.logoHeight,
  );

  // Crop to the logo content frame so canvas padding cannot fake a margin
  // on one side (hex-G KEYS flush to the right edge).
  const bounds = subjectBounds(input.logoRgba, input.logoWidth, input.logoHeight);
  const logoCrop = cropRgba(input.logoRgba, input.logoWidth, bounds);
  const maskCrop = cropRgba(
    Uint8Array.from(maskNormFull),
    input.logoWidth,
    bounds,
  );
  const maskUnion = unionLogoIntoMask(
    logoCrop,
    maskCrop,
    bounds.w,
    bounds.h,
  );

  const artSized = sizeArtMmForPlate(bounds.w, bounds.h, {
    maxBodyMm: PRINT_DEFAULTS.widthMm,
    marginMm,
    roundness: 0.35,
    mode: "contour",
  });
  const pxPerMm =
    (bounds.w / Math.max(artSized.artWidthMm, 1) +
      bounds.h / Math.max(artSized.artHeightMm, 1)) /
    2;
  const insets = measureMaskSideInsetsPx(
    logoCrop,
    maskUnion,
    bounds.w,
    bounds.h,
    Math.max(8, marginMm * pxPerMm * 2),
  );
  const minNeedPx = marginMm * pxPerMm * 0.7;
  const maskHasUniformMargin =
    !insets.clipped &&
    insets.minPx >= minNeedPx &&
    Math.max(insets.sides.left, insets.sides.right, insets.sides.top, insets.sides.bottom) -
      insets.minPx <=
      marginMm * pxPerMm * 0.55;

  // If the AI mask already holds a uniform inset, keep it (tiny residual only).
  // Otherwise grow a full geometric margin so no side stays tight or clipped.
  const extractBorderMm = maskHasUniformMargin
    ? Math.max(MANUFACTURING_TOLERANCE_MM, 0.4)
    : marginMm;
  const extractWmm = maskHasUniformMargin
    ? artSized.artWidthMm + 2 * marginMm
    : artSized.artWidthMm;
  const extractHmm = maskHasUniformMargin
    ? artSized.artHeightMm + 2 * marginMm
    : artSized.artHeightMm;

  const sil = extractSilhouetteFromRgba(
    maskUnion,
    bounds.w,
    bounds.h,
    extractWmm,
    extractHmm,
    holeDiameterMm,
    extractBorderMm,
    wallMm,
    holePlacement,
  );
  if (!sil || !isValidSimpleExterior(sil.exterior)) {
    // Fallback: attach ring to a traced body with normal margin from the logo.
    const logoSil = extractSilhouetteFromRgba(
      logoCrop,
      bounds.w,
      bounds.h,
      artSized.artWidthMm,
      artSized.artHeightMm,
      holeDiameterMm,
      marginMm,
      wallMm,
      holePlacement,
    );
    if (!logoSil) return null;
    return rasterPlate({
      exterior: logoSil.exterior,
      hole: logoSil.hole,
      widthMm: logoSil.widthMm,
      heightMm: logoSil.heightMm,
      artCenter: logoSil.artCenter,
      artHalfW: artSized.artWidthMm / 2,
      artHalfH: artSized.artHeightMm / 2,
      logoRgba: logoCrop,
      logoWidth: bounds.w,
      logoHeight: bounds.h,
      holePlacement,
      marginMm,
      outSizePx: input.outSizePx ?? 768,
    });
  }

  // Re-assert loop integration
  const check = holeIsIntegrated(sil, wallMm * 0.75);
  let exterior = sil.exterior;
  let hole = sil.hole;
  let widthMm = sil.widthMm;
  let heightMm = sil.heightMm;
  let artCenter = sil.artCenter;
  if (!check.ok) {
    const body = sil.exterior;
    const attached = attachIntegratedRing(
      body,
      holePlacement,
      holeDiameterMm,
      wallMm,
    );
    exterior = attached.exterior;
    hole = attached.hole;
    widthMm = attached.widthMm;
    heightMm = attached.heightMm;
    artCenter = attached.artCenter;
  }

  return rasterPlate({
    exterior,
    hole,
    widthMm,
    heightMm,
    artCenter,
    artHalfW: artSized.artWidthMm / 2,
    artHalfH: artSized.artHeightMm / 2,
    logoRgba: logoCrop,
    logoWidth: bounds.w,
    logoHeight: bounds.h,
    holePlacement,
    marginMm,
    outSizePx: input.outSizePx ?? 768,
  });
}

function rasterPlate(args: {
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  widthMm: number;
  heightMm: number;
  artCenter: Point2;
  artHalfW: number;
  artHalfH: number;
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  holePlacement: LoopSide;
  marginMm: number;
  outSizePx: number;
}): MaskCompositeResult {
  const pad = 2;
  const scale =
    args.outSizePx /
    Math.max(args.widthMm + pad * 2, args.heightMm + pad * 2);
  const outW = Math.max(64, Math.round((args.widthMm + pad * 2) * scale));
  const outH = Math.max(64, Math.round((args.heightMm + pad * 2) * scale));
  const png = new PNG({ width: outW, height: outH, colorType: 6 });
  png.data.fill(0);
  const holeR2 = args.hole.radiusMm * args.hole.radiusMm;
  const toMm = (px: number, py: number): Point2 => ({
    x: px / scale - args.widthMm / 2 - pad,
    y: args.heightMm / 2 + pad - py / scale,
  });
  const aa = [0.25, 0.75] as const;

  for (let py = 0; py < outH; py++) {
    for (let px = 0; px < outW; px++) {
      let cover = 0;
      let sx = 0;
      let sy = 0;
      let samples = 0;
      for (const ox of aa) {
        for (const oy of aa) {
          samples++;
          const mm = toMm(px + ox, py + oy);
          if (!pointInPoly(mm, args.exterior)) continue;
          const dx = mm.x - args.hole.x;
          const dy = mm.y - args.hole.y;
          if (dx * dx + dy * dy <= holeR2) continue;
          cover++;
          sx += mm.x;
          sy += mm.y;
        }
      }
      if (!cover) continue;
      const mm = { x: sx / cover, y: sy / cover };
      const alpha = Math.round((255 * cover) / samples);
      const i = (py * outW + px) * 4;
      const u =
        (mm.x - args.artCenter.x + args.artHalfW) /
        Math.max(args.artHalfW * 2, 1e-3);
      const v =
        1 -
        (mm.y - args.artCenter.y + args.artHalfH) /
          Math.max(args.artHalfH * 2, 1e-3);
      if (u < 0 || u > 1 || v < 0 || v > 1) {
        png.data[i] = 245;
        png.data[i + 1] = 245;
        png.data[i + 2] = 240;
        png.data[i + 3] = alpha;
        continue;
      }
      const [r, g, b, a] = sampleLogo(
        args.logoRgba,
        args.logoWidth,
        args.logoHeight,
        u,
        v,
      );
      if (a < 16) {
        png.data[i] = 245;
        png.data[i + 1] = 245;
        png.data[i + 2] = 240;
        png.data[i + 3] = alpha;
      } else {
        png.data[i] = r;
        png.data[i + 1] = g;
        png.data[i + 2] = b;
        png.data[i + 3] = alpha;
      }
    }
  }

  return {
    png: PNG.sync.write(png),
    width: outW,
    height: outH,
    widthMm: args.widthMm,
    heightMm: args.heightMm,
    holePlacement: args.holePlacement,
    marginMm: args.marginMm,
    exterior: args.exterior,
    hole: args.hole,
    artCenter: args.artCenter,
    artHalfW: args.artHalfW,
    artHalfH: args.artHalfH,
  };
}
