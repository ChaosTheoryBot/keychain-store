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
const GRADIENT_RAMP_MERGE_DISTANCE = 62;
const GRADIENT_RAMP_MIN_COLORS = 2;
const KMEANS_ITERATIONS = 10;
const LIGHT_LUM = 220;
const DARK_LUM = 55;
const MERGE_CENTER_DISTANCE = 18;
const MUDDY_CHROMA = 36;
const MUDDY_HUE_BUCKETS = 4;
const SMOOTH_RADIUS = 4;
const SMOOTH_PASSES = 6;
const SMOOTH_SOURCE_DISTANCE = 36;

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

function neighborDelta(
  rgba: Uint8Array,
  width: number,
  x: number,
  y: number,
  nx: number,
  ny: number,
): number {
  const i = (y * width + x) * 4;
  const j = (ny * width + nx) * 4;
  if ((rgba[j + 3] ?? 0) < MIN_ALPHA) return 0;
  return Math.max(
    Math.abs((rgba[i] ?? 0) - (rgba[j] ?? 0)),
    Math.abs((rgba[i + 1] ?? 0) - (rgba[j + 1] ?? 0)),
    Math.abs((rgba[i + 2] ?? 0) - (rgba[j + 2] ?? 0)),
  );
}

/**
 * Share of opaque pixels that change only a little from a neighbor.
 * Flat logos stay near 0. Smooth gradients stay high even when the file
 * has fewer than 120 color buckets.
 */
export function gradientRampShare(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  let ramp = 0;
  let samples = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      if ((rgba[i + 3] ?? 0) < MIN_ALPHA) continue;
      const delta = Math.max(
        neighborDelta(rgba, width, x, y, x + 1, y),
        neighborDelta(rgba, width, x, y, x, y + 1),
      );
      samples++;
      if (delta >= 1 && delta <= 18) ramp++;
    }
  }
  return samples === 0 ? 0 : ramp / samples;
}

function axisRampShare(
  rgba: Uint8Array,
  width: number,
  height: number,
  dx: number,
  dy: number,
): number {
  let ramp = 0;
  let samples = 0;
  for (let y = 0; y < height - dy; y++) {
    for (let x = 0; x < width - dx; x++) {
      const i = (y * width + x) * 4;
      if ((rgba[i + 3] ?? 0) < MIN_ALPHA) continue;
      const delta = neighborDelta(rgba, width, x, y, x + dx, y + dy);
      samples++;
      if (delta >= 1 && delta <= 18) ramp++;
    }
  }
  return samples === 0 ? 0 : ramp / samples;
}

/** A left-to-right or top-to-bottom blend, not a multi-region rainbow. */
export function looksLikeLinearColorRamp(
  rgba: Uint8Array,
  width: number,
  height: number,
): boolean {
  if (gradientRampShare(rgba, width, height) < 0.35) return false;
  const horizontal = axisRampShare(rgba, width, height, 1, 0);
  const vertical = axisRampShare(rgba, width, height, 0, 1);
  const major = Math.max(horizontal, vertical);
  const minor = Math.min(horizontal, vertical);
  return major >= 0.45 && major >= minor * 2.2;
}

export function looksLikePhotoOrGradient(
  rgba: Uint8Array,
  width: number,
  height: number,
): boolean {
  const unique = approxUniqueColors(rgba, width, height);
  if (unique > PHOTO_LIKE_COLOR_BUCKETS) return true;
  return unique >= 20 && gradientRampShare(rgba, width, height) >= 0.35;
}

export function logoNeedsSimplification(
  rgba: Uint8Array,
  width: number,
  height: number,
): boolean {
  return looksLikePhotoOrGradient(rgba, width, height);
}

function median9(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function chroma(c: Rgb): number {
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
}

function hue(c: Rgb): number {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const delta = max - min;
  if (delta === 0) return 0;
  let h = 0;
  if (max === c.r) h = ((c.g - c.b) / delta) % 6;
  else if (max === c.g) h = (c.b - c.r) / delta + 2;
  else h = (c.r - c.g) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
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
): Rgb[] {
  const pixels: Rgb[] = [];
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < MIN_ALPHA) continue;
    pixels.push({
      r: rgba[o] ?? 0,
      g: rgba[o + 1] ?? 0,
      b: rgba[o + 2] ?? 0,
    });
  }
  return pixels;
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

/**
 * A smooth ramp can survive 8-color clustering as look-alike bands.
 * Merge neighboring ramp colors until the upload is a few solid regions.
 */
function collapseRampPalette(palette: Rgb[]): Rgb[] {
  const merged = palette.map((color) => ({ ...color }));
  while (merged.length > GRADIENT_RAMP_MIN_COLORS) {
    let bestI = -1;
    let bestJ = -1;
    let bestD = Infinity;
    for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const distance = colorDistance(merged[i]!, merged[j]!);
        if (distance < bestD) {
          bestD = distance;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestI < 0 || bestD > GRADIENT_RAMP_MERGE_DISTANCE) break;
    const a = merged[bestI]!;
    const b = merged[bestJ]!;
    merged[bestI] = {
      r: Math.round((a.r + b.r) / 2),
      g: Math.round((a.g + b.g) / 2),
      b: Math.round((a.b + b.b) / 2),
    };
    merged.splice(bestJ, 1);
  }
  return merged;
}

function labelPixels(
  source: Uint8Array,
  width: number,
  height: number,
  palette: Rgb[],
): Int16Array {
  const labels = new Int16Array(width * height);
  labels.fill(-1);
  if (palette.length === 0) return labels;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((source[o + 3] ?? 0) < MIN_ALPHA) continue;
    labels[i] = nearestCenter(
      {
        r: source[o] ?? 0,
        g: source[o + 1] ?? 0,
        b: source[o + 2] ?? 0,
      },
      palette,
    );
  }
  return labels;
}

/**
 * A muddy cluster is a low-chroma average of many hues, such as the gray
 * middle of a rainbow. Real white, black, gray, and navy logo colors stay.
 */
function dropMuddyClusters(
  palette: Rgb[],
  labels: Int16Array,
  source: Uint8Array,
): { palette: Rgb[]; labels: Int16Array } {
  if (palette.length <= 1) return { palette, labels };
  const hueBuckets = palette.map(() => new Array<number>(12).fill(0));
  const counts = palette.map(() => 0);
  for (let i = 0; i < labels.length; i++) {
    const lab = labels[i] ?? -1;
    if (lab < 0) continue;
    const o = i * 4;
    const pixel = {
      r: source[o] ?? 0,
      g: source[o + 1] ?? 0,
      b: source[o + 2] ?? 0,
    };
    counts[lab] = (counts[lab] ?? 0) + 1;
    const bucket = Math.floor(hue(pixel) / 30) % 12;
    hueBuckets[lab]![bucket] = (hueBuckets[lab]![bucket] ?? 0) + 1;
  }

  const keep: number[] = [];
  for (let i = 0; i < palette.length; i++) {
    const count = counts[i] ?? 0;
    const occupied = hueBuckets[i]!.filter(
      (n) => n > count * 0.08,
    ).length;
    const muddy =
      chroma(palette[i]!) < MUDDY_CHROMA && occupied >= MUDDY_HUE_BUCKETS;
    if (!muddy) keep.push(i);
  }
  if (keep.length === 0 || keep.length === palette.length) {
    return { palette, labels };
  }

  const nextPalette = keep.map((index) => palette[index]!);
  const nextLabels = new Int16Array(labels);
  for (let i = 0; i < labels.length; i++) {
    if ((labels[i] ?? -1) < 0) continue;
    const o = i * 4;
    nextLabels[i] = nearestCenter(
      {
        r: source[o] ?? 0,
        g: source[o + 1] ?? 0,
        b: source[o + 2] ?? 0,
      },
      nextPalette,
    );
  }
  return { palette: nextPalette, labels: nextLabels };
}

/**
 * Smooth region borders by majority vote among nearby pixels whose source
 * colors are still close. Hard letter edges stay because they fail that test.
 */
function smoothRegionLabels(
  labels: Int16Array,
  source: Uint8Array,
  width: number,
  height: number,
): Int16Array {
  let current = labels;
  for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
    const next = new Int16Array(current);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const selfLabel = current[i] ?? -1;
        if (selfLabel < 0) continue;
        const o = i * 4;
        const self = {
          r: source[o] ?? 0,
          g: source[o + 1] ?? 0,
          b: source[o + 2] ?? 0,
        };
        const counts = new Map<number, number>();
        for (let dy = -SMOOTH_RADIUS; dy <= SMOOTH_RADIUS; dy++) {
          for (let dx = -SMOOTH_RADIUS; dx <= SMOOTH_RADIUS; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const n = ny * width + nx;
            const lab = current[n] ?? -1;
            if (lab < 0) continue;
            const no = n * 4;
            const other = {
              r: source[no] ?? 0,
              g: source[no + 1] ?? 0,
              b: source[no + 2] ?? 0,
            };
            if (colorDistance(self, other) > SMOOTH_SOURCE_DISTANCE) continue;
            counts.set(lab, (counts.get(lab) ?? 0) + 1);
          }
        }
        let best = selfLabel;
        let bestN = -1;
        for (const [lab, n] of counts) {
          if (n > bestN) {
            best = lab;
            bestN = n;
          }
        }
        next[i] = best;
      }
    }
    current = next;
  }
  return current;
}

function paintLabels(
  source: Uint8Array,
  width: number,
  height: number,
  labels: Int16Array,
  palette: Rgb[],
): Uint8Array {
  const out = new Uint8Array(source);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const lab = labels[i] ?? -1;
    if (lab < 0 || (source[o + 3] ?? 0) < MIN_ALPHA) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
      continue;
    }
    const center = palette[lab]!;
    out[o] = center.r;
    out[o + 1] = center.g;
    out[o + 2] = center.b;
    out[o + 3] = 255;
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
  if (!looksLikePhotoOrGradient(rgba, width, height)) {
    return {
      rgba,
      simplified: false,
      uniqueBefore,
      uniqueAfter: uniqueBefore,
    };
  }

  const denoised = denoiseLogoRgba(rgba, width, height);
  const pixels = collectOpaquePixels(denoised, width, height);
  const clustered = clusterPalette(pixels, FLATTEN_PALETTE_SIZE);
  const palette =
    looksLikeLinearColorRamp(rgba, width, height)
      ? collapseRampPalette(clustered)
      : clustered;
  const labeled = labelPixels(denoised, width, height, palette);
  const cleaned = dropMuddyClusters(palette, labeled, denoised);
  const smoothed = smoothRegionLabels(
    cleaned.labels,
    denoised,
    width,
    height,
  );
  const painted = paintLabels(
    denoised,
    width,
    height,
    smoothed,
    cleaned.palette,
  );
  const restored = restoreHighContrastInk(
    denoised,
    painted,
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
