import type { RgbaColor } from "@/lib/image-pipeline/types";
import { colorDistance, rgbToHex } from "@/lib/image-pipeline/color";

export type QuantizeResult = {
  rgba: Uint8Array;
  palette: { hex: string; r: number; g: number; b: number; count: number }[];
  uniqueBefore: number;
};

/**
 * Median-cut style palette reduction to `maxColors` opaque colors.
 * Transparent / near-transparent pixels stay transparent (background removed).
 */
export function quantizeRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  maxColors: number,
): QuantizeResult {
  const pixels: RgbaColor[] = [];
  const unique = new Set<string>();

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 0;
    if (a < 32) continue;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    pixels.push({ r, g, b });
    unique.add(`${r >> 3},${g >> 3},${b >> 3}`);
  }

  if (pixels.length === 0) {
    return {
      rgba: new Uint8Array(rgba),
      palette: [],
      uniqueBefore: 0,
    };
  }

  const centers = medianCut(pixels, Math.max(1, maxColors));
  const counts = new Array(centers.length).fill(0) as number[];
  const out = new Uint8Array(rgba);

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = out[o + 3] ?? 0;
    if (a < 32) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
      continue;
    }
    const px = { r: out[o]!, g: out[o + 1]!, b: out[o + 2]! };
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const d = colorDistance(px, centers[c]!);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    const center = centers[best]!;
    out[o] = center.r;
    out[o + 1] = center.g;
    out[o + 2] = center.b;
    out[o + 3] = 255;
    counts[best] = (counts[best] ?? 0) + 1;
  }

  const palette = centers.map((c, i) => ({
    hex: rgbToHex(c.r, c.g, c.b),
    r: c.r,
    g: c.g,
    b: c.b,
    count: counts[i] ?? 0,
  }));

  return { rgba: out, palette, uniqueBefore: unique.size };
}

function medianCut(pixels: RgbaColor[], maxColors: number): RgbaColor[] {
  type Bucket = RgbaColor[];
  let buckets: Bucket[] = [pixels];

  while (buckets.length < maxColors) {
    let splitIdx = -1;
    let splitRange = -1;
    let splitChannel: "r" | "g" | "b" = "r";

    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i]!;
      if (b.length < 2) continue;
      const range = channelRanges(b);
      const channel =
        range.r >= range.g && range.r >= range.b
          ? "r"
          : range.g >= range.b
            ? "g"
            : "b";
      const span = range[channel];
      if (span > splitRange) {
        splitRange = span;
        splitIdx = i;
        splitChannel = channel;
      }
    }

    if (splitIdx < 0) break;
    const bucket = buckets[splitIdx]!;
    bucket.sort((a, b) => a[splitChannel] - b[splitChannel]);
    const mid = Math.floor(bucket.length / 2);
    const left = bucket.slice(0, mid);
    const right = bucket.slice(mid);
    buckets = [
      ...buckets.slice(0, splitIdx),
      left,
      right,
      ...buckets.slice(splitIdx + 1),
    ];
  }

  return buckets.map(averageColor);
}

function channelRanges(bucket: RgbaColor[]): { r: number; g: number; b: number } {
  let minR = 255,
    maxR = 0,
    minG = 255,
    maxG = 0,
    minB = 255,
    maxB = 0;
  for (const p of bucket) {
    minR = Math.min(minR, p.r);
    maxR = Math.max(maxR, p.r);
    minG = Math.min(minG, p.g);
    maxG = Math.max(maxG, p.g);
    minB = Math.min(minB, p.b);
    maxB = Math.max(maxB, p.b);
  }
  return { r: maxR - minR, g: maxG - minG, b: maxB - minB };
}

function averageColor(bucket: RgbaColor[]): RgbaColor {
  let r = 0,
    g = 0,
    b = 0;
  for (const p of bucket) {
    r += p.r;
    g += p.g;
    b += p.b;
  }
  const n = bucket.length || 1;
  return {
    r: Math.round(r / n),
    g: Math.round(g / n),
    b: Math.round(b / n),
  };
}
