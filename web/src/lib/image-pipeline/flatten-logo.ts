/**
 * Deterministic photo/gradient logo simplification.
 * Flattens noisy or gradient uploads into solid-color regions so the studio
 * can keep the words and graphic. Does not redraw or regenerate artwork.
 */

import { luminance } from "@/lib/image-pipeline/color";
import { quantizeRgba } from "@/lib/image-pipeline/quantize";

/** Matches the quality-gate photo/gradient bucket cutoff. */
export const PHOTO_LIKE_COLOR_BUCKETS = 120;

const MIN_ALPHA = 32;
const FLATTEN_PALETTE_SIZE = 8;
const LIGHT_LUM = 200;
const DARK_LUM = 55;

export type FlattenLogoResult = {
  rgba: Uint8Array;
  simplified: boolean;
  uniqueBefore: number;
  uniqueAfter: number;
};

function approxUniqueColors(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  const buckets = new Set<number>();
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < MIN_ALPHA) continue;
    const key =
      ((rgba[o]! >> 3) << 10) |
      ((rgba[o + 1]! >> 3) << 5) |
      (rgba[o + 2]! >> 3);
    buckets.add(key);
  }
  return buckets.size;
}

export function logoNeedsSimplification(
  rgba: Uint8Array,
  width: number,
  height: number,
): boolean {
  return approxUniqueColors(rgba, width, height) > PHOTO_LIKE_COLOR_BUCKETS;
}

function median9(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

/** 3×3 median denoise so JPEG noise does not become fake logo colors. */
export function denoiseLogoRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if ((rgba[i * 4 + 3] ?? 0) < MIN_ALPHA) continue;
      rs.length = 0;
      gs.length = 0;
      bs.length = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if ((rgba[n * 4 + 3] ?? 0) < MIN_ALPHA) continue;
          rs.push(rgba[n * 4] ?? 0);
          gs.push(rgba[n * 4 + 1] ?? 0);
          bs.push(rgba[n * 4 + 2] ?? 0);
        }
      }
      if (rs.length === 0) continue;
      const o = i * 4;
      out[o] = median9(rs);
      out[o + 1] = median9(gs);
      out[o + 2] = median9(bs);
    }
  }
  return out;
}

function averageMatching(
  rgba: Uint8Array,
  width: number,
  height: number,
  match: (lum: number) => boolean,
): { r: number; g: number; b: number; count: number } | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < MIN_ALPHA) continue;
    const lum = luminance({
      r: rgba[o] ?? 0,
      g: rgba[o + 1] ?? 0,
      b: rgba[o + 2] ?? 0,
    });
    if (!match(lum)) continue;
    r += rgba[o] ?? 0;
    g += rgba[o + 1] ?? 0;
    b += rgba[o + 2] ?? 0;
    count++;
  }
  if (count === 0) return null;
  return {
    r: Math.round(r / count),
    g: Math.round(g / count),
    b: Math.round(b / count),
    count,
  };
}

/**
 * Keep high-contrast lettering that median-cut can swallow into a nearby fill.
 * Dark ink includes near-black words. Navy stays a separate mid-dark cluster
 * when it is not swallowed, so it remains distinct from gray.
 */
function restoreHighContrastInk(
  source: Uint8Array,
  flattened: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const minKeep = Math.max(24, Math.floor(width * height * 0.002));
  const light = averageMatching(
    source,
    width,
    height,
    (lum) => lum >= LIGHT_LUM,
  );
  const dark = averageMatching(
    source,
    width,
    height,
    (lum) => lum <= DARK_LUM,
  );
  const out = new Uint8Array(flattened);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((source[o + 3] ?? 0) < MIN_ALPHA) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
      continue;
    }
    const srcLum = luminance({
      r: source[o] ?? 0,
      g: source[o + 1] ?? 0,
      b: source[o + 2] ?? 0,
    });
    const dstLum = luminance({
      r: out[o] ?? 0,
      g: out[o + 1] ?? 0,
      b: out[o + 2] ?? 0,
    });
    if (light && light.count >= minKeep && srcLum >= LIGHT_LUM && dstLum < 180) {
      out[o] = light.r;
      out[o + 1] = light.g;
      out[o + 2] = light.b;
      out[o + 3] = 255;
    } else if (
      dark &&
      dark.count >= minKeep &&
      srcLum <= DARK_LUM &&
      dstLum > srcLum + 28
    ) {
      out[o] = dark.r;
      out[o + 1] = dark.g;
      out[o + 2] = dark.b;
      out[o + 3] = 255;
    } else {
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Flatten a photo, gradient, or otherwise noisy upload into solid colors.
 * Flat logos are returned unchanged.
 */
export function simplifyUploadedLogoIfNeeded(
  rgba: Uint8Array,
  width: number,
  height: number,
): FlattenLogoResult {
  const uniqueBefore = approxUniqueColors(rgba, width, height);
  if (uniqueBefore <= PHOTO_LIKE_COLOR_BUCKETS) {
    return {
      rgba,
      simplified: false,
      uniqueBefore,
      uniqueAfter: uniqueBefore,
    };
  }

  const denoised = denoiseLogoRgba(rgba, width, height);
  const quantized = quantizeRgba(
    denoised,
    width,
    height,
    FLATTEN_PALETTE_SIZE,
  );
  const restored = restoreHighContrastInk(
    denoised,
    quantized.rgba,
    width,
    height,
  );
  // Keep the uploaded cutout. Letter holes stored as transparency must stay
  // transparent so words are not painted over or inverted on the preview plate.
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const alpha = rgba[o + 3] ?? 0;
    restored[o + 3] = alpha;
    if (alpha < MIN_ALPHA) {
      restored[o] = 0;
      restored[o + 1] = 0;
      restored[o + 2] = 0;
    }
  }
  return {
    rgba: restored,
    simplified: true,
    uniqueBefore,
    uniqueAfter: approxUniqueColors(restored, width, height),
  };
}
