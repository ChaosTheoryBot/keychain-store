/**
 * Deterministic photo/gradient logo simplification.
 * Flattens noisy or gradient uploads into solid-color regions that follow the
 * original artwork. Does not redraw or regenerate the logo.
 */

import { colorDistance, luminance } from "@/lib/image-pipeline/color";

/** Matches the quality-gate photo/gradient bucket cutoff. */
export const PHOTO_LIKE_COLOR_BUCKETS = 120;

const MIN_ALPHA = 32;
const FLATTEN_PALETTE_SIZE = 8;
const KMEANS_ITERATIONS = 10;
const LIGHT_LUM = 220;
const DARK_LUM = 55;
const MERGE_CENTER_DISTANCE = 18;

export type FlattenLogoResult = {
  rgba: Uint8Array;
  simplified: boolean;
  uniqueBefore: number;
  uniqueAfter: number;
};

type Rgb = { r: number; g: number; b: number };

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

function collectOpaquePixels(
  rgba: Uint8Array,
  width: number,
  height: number,
): { pixels: Rgb[]; indexes: number[] } {
  const pixels: Rgb[] = [];
  const indexes: number[] = [];
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < MIN_ALPHA) continue;
    pixels.push({
      r: rgba[o] ?? 0,
      g: rgba[o + 1] ?? 0,
      b: rgba[o + 2] ?? 0,
    });
    indexes.push(i);
  }
  return { pixels, indexes };
}

function nearestCenter(pixel: Rgb, centers: Rgb[]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < centers.length; i++) {
    const d = colorDistance(pixel, centers[i]!);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Farthest-point seeded k-means. Clusters follow color, so a gradient keeps
 * its original layout instead of being sliced into unrelated channel bands.
 */
function clusterPalette(pixels: Rgb[], maxColors: number): Rgb[] {
  if (pixels.length === 0) return [];
  const k = Math.max(1, Math.min(maxColors, pixels.length));
  const centers: Rgb[] = [{ ...pixels[0]! }];
  while (centers.length < k) {
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < pixels.length; i++) {
      const pixel = pixels[i]!;
      let nearest = Infinity;
      for (const center of centers) {
        nearest = Math.min(nearest, colorDistance(pixel, center));
      }
      if (nearest > bestDist) {
        bestDist = nearest;
        bestIdx = i;
      }
    }
    if (bestDist <= 0) break;
    centers.push({ ...pixels[bestIdx]! });
  }

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    const sums = centers.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (const pixel of pixels) {
      const idx = nearestCenter(pixel, centers);
      const sum = sums[idx]!;
      sum.r += pixel.r;
      sum.g += pixel.g;
      sum.b += pixel.b;
      sum.n += 1;
    }
    for (let i = 0; i < centers.length; i++) {
      const sum = sums[i]!;
      if (sum.n === 0) continue;
      centers[i] = {
        r: Math.round(sum.r / sum.n),
        g: Math.round(sum.g / sum.n),
        b: Math.round(sum.b / sum.n),
      };
    }
  }

  const merged: Rgb[] = [];
  for (const center of centers) {
    const existing = merged.find(
      (entry) => colorDistance(entry, center) <= MERGE_CENTER_DISTANCE,
    );
    if (!existing) merged.push(center);
  }
  return merged.length > 0 ? merged : centers;
}

function paintClusters(
  source: Uint8Array,
  width: number,
  height: number,
  palette: Rgb[],
): Uint8Array {
  const out = new Uint8Array(source);
  if (palette.length === 0) return out;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((source[o + 3] ?? 0) < MIN_ALPHA) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
      continue;
    }
    const pixel = {
      r: source[o] ?? 0,
      g: source[o + 1] ?? 0,
      b: source[o + 2] ?? 0,
    };
    const center = palette[nearestCenter(pixel, palette)]!;
    out[o] = center.r;
    out[o + 1] = center.g;
    out[o + 2] = center.b;
    out[o + 3] = 255;
  }
  return out;
}

/** Drop isolated speckles without eating letter strokes or shape edges. */
function cleanSpeckles(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const o = i * 4;
      if ((rgba[o + 3] ?? 0) < MIN_ALPHA) continue;
      const key = `${rgba[o]},${rgba[o + 1]},${rgba[o + 2]}`;
      const counts = new Map<string, { n: number; r: number; g: number; b: number }>();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const n = ((y + dy) * width + (x + dx)) * 4;
          if ((rgba[n + 3] ?? 0) < MIN_ALPHA) continue;
          const nk = `${rgba[n]},${rgba[n + 1]},${rgba[n + 2]}`;
          const row = counts.get(nk) ?? {
            n: 0,
            r: rgba[n] ?? 0,
            g: rgba[n + 1] ?? 0,
            b: rgba[n + 2] ?? 0,
          };
          row.n += 1;
          counts.set(nk, row);
        }
      }
      const self = counts.get(key)?.n ?? 0;
      if (self >= 3) continue;
      let best: { n: number; r: number; g: number; b: number } | null = null;
      for (const row of counts.values()) {
        if (!best || row.n > best.n) best = row;
      }
      if (best && best.n >= 5) {
        out[o] = best.r;
        out[o + 1] = best.g;
        out[o + 2] = best.b;
      }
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
 * Keep high-contrast lettering that clustering can swallow into a nearby fill.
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
 * Flatten a photo, gradient, or otherwise noisy upload into solid colors
 * that keep the original shapes, words, and graphic.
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
  const { pixels } = collectOpaquePixels(denoised, width, height);
  const palette = clusterPalette(pixels, FLATTEN_PALETTE_SIZE);
  const painted = paintClusters(denoised, width, height, palette);
  const cleaned = cleanSpeckles(painted, width, height);
  const restored = restoreHighContrastInk(
    denoised,
    cleaned,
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
