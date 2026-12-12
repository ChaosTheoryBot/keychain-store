/**
 * Interim live color remap for the 3D preview.
 * Maps opaque pixels from an original palette onto customer-chosen filament
 * hexes without regenerating artwork. Geometry API remesh comes later.
 */

import { colorDistance, hexToRgb } from "@/lib/image-pipeline/color";

export type RemapSwatch = { hex: string };

function quantizeKey(r: number, g: number, b: number): number {
  // 5-bit/channel — stable against mild JPEG noise
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

/**
 * Extract dominant opaque colors (up to maxColors) by frequency.
 */
export function extractDominantColors(
  rgba: Uint8ClampedArray | Uint8Array,
  maxColors = 4,
): { hex: string; r: number; g: number; b: number; count: number }[] {
  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 40) continue;
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const key = quantizeKey(r, g, b);
    const prev = buckets.get(key);
    if (prev) {
      prev.count++;
      prev.r += r;
      prev.g += g;
      prev.b += b;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  }
  const ranked = [...buckets.values()]
    .map((v) => ({
      r: Math.round(v.r / v.count),
      g: Math.round(v.g / v.count),
      b: Math.round(v.b / v.count),
      count: v.count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(1, maxColors));

  return ranked.map((c) => ({
    ...c,
    hex: `#${[c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, "0")).join("")}`.toUpperCase(),
  }));
}

/**
 * Remap ImageData colors: original dominant palette → customer swatches by index
 * (nearest original color to each pixel → corresponding swatch).
 * Slot 0 is typically base/body; remaining slots are artwork regions.
 */
type ImageDataLike = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

export function remapImageDataToSwatches(
  source: ImageDataLike,
  swatches: RemapSwatch[],
): ImageDataLike {
  if (!swatches.length) return source;
  const targets = swatches.map((s) => hexToRgb(s.hex));
  const palette = extractDominantColors(source.data, targets.length);
  if (!palette.length) return source;

  // Map each original palette entry to the closest unused target first (greedy),
  // then fall back to nearest target for leftover pixels.
  const assignment = new Map<string, { r: number; g: number; b: number }>();
  const used = new Set<number>();
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i]!;
    let bestJ = 0;
    let bestD = Infinity;
    for (let j = 0; j < targets.length; j++) {
      if (used.has(j) && targets.length >= palette.length) continue;
      const t = targets[j]!;
      const d = colorDistance(p, t);
      if (d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    used.add(bestJ);
    assignment.set(palette[i]!.hex, targets[bestJ]!);
  }

  const outData = new Uint8ClampedArray(source.data);
  for (let i = 0; i < outData.length; i += 4) {
    if ((outData[i + 3] ?? 0) < 40) continue;
    const r = outData[i]!;
    const g = outData[i + 1]!;
    const b = outData[i + 2]!;
    // Nearest original palette entry
    let best = palette[0]!;
    let bestD = Infinity;
    for (const p of palette) {
      const d = colorDistance({ r, g, b }, p);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    const to = assignment.get(best.hex) ?? targets[0]!;
    outData[i] = to.r;
    outData[i + 1] = to.g;
    outData[i + 2] = to.b;
  }
  return { width: source.width, height: source.height, data: outData };
}

/** Browser helper: load URL → remapped object URL for the current swatches. */
export async function buildRemappedArtworkObjectUrl(
  artworkUrl: string,
  swatches: RemapSwatch[],
): Promise<{ objectUrl: string; revoke: () => void } | null> {
  if (!artworkUrl || !swatches.length) return null;
  try {
    const res = await fetch(artworkUrl, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const remapped = remapImageDataToSwatches(src, swatches);
    const pixels = new Uint8ClampedArray(remapped.data);
    ctx.putImageData(
      new ImageData(pixels, remapped.width, remapped.height),
      0,
      0,
    );
    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!outBlob) return null;
    const objectUrl = URL.createObjectURL(outBlob);
    return { objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
  } catch {
    return null;
  }
}
