/**
 * Detect logo colors and connected elements for the customer studio.
 * Browser and server both use this RGBA path.
 */

import { colorDistance, hexToRgb, rgbToHex } from "@/lib/image-pipeline/color";
import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

export type LogoColorElement = {
  id: number;
  hex: string;
  pixelCount: number;
};

export type LogoColorAnalysis = {
  width: number;
  height: number;
  detectedCount: number;
  elements: LogoColorElement[];
  /** Element id per pixel, or -1 for transparent / ignored background. */
  labels: Int32Array;
};

const MIN_ALPHA = 32;
const MIN_ELEMENT_PIXELS = 8;
const MERGE_DISTANCE = 28;

function isOpaque(rgba: Uint8Array, index: number): boolean {
  return (rgba[index * 4 + 3] ?? 0) >= MIN_ALPHA;
}

function pixelHex(rgba: Uint8Array, index: number): string {
  const o = index * 4;
  return rgbToHex(rgba[o] ?? 0, rgba[o + 1] ?? 0, rgba[o + 2] ?? 0);
}

/** Count distinct logo colors, merging near-duplicates and tiny noise. */
export function detectLogoColors(
  rgba: Uint8Array,
  width: number,
  height: number,
): { hex: string; count: number }[] {
  const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
  const total = width * height;
  for (let i = 0; i < total; i++) {
    if (!isOpaque(rgba, i)) continue;
    const o = i * 4;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  }

  const merged: { r: number; g: number; b: number; count: number }[] = [];
  for (const bucket of buckets.values()) {
    const color = {
      r: bucket.r / bucket.count,
      g: bucket.g / bucket.count,
      b: bucket.b / bucket.count,
    };
    const existing = merged.find(
      (entry) => colorDistance(entry, color) <= MERGE_DISTANCE,
    );
    if (existing) {
      const next = existing.count + bucket.count;
      existing.r = (existing.r * existing.count + color.r * bucket.count) / next;
      existing.g = (existing.g * existing.count + color.g * bucket.count) / next;
      existing.b = (existing.b * existing.count + color.b * bucket.count) / next;
      existing.count = next;
    } else {
      merged.push({ ...color, count: bucket.count });
    }
  }

  const minCount = Math.max(MIN_ELEMENT_PIXELS, Math.floor(total * 0.004));
  return merged
    .filter((entry) => entry.count >= minCount)
    .sort((a, b) => b.count - a.count)
    .map((entry) => ({
      hex: rgbToHex(entry.r, entry.g, entry.b),
      count: entry.count,
    }));
}

export function analyzeLogoElements(
  rgba: Uint8Array,
  width: number,
  height: number,
): LogoColorAnalysis {
  const palette = detectLogoColors(rgba, width, height);
  const labels = new Int32Array(width * height);
  labels.fill(-1);
  if (palette.length === 0) {
    return { width, height, detectedCount: 0, elements: [], labels };
  }

  const centers = palette.map((entry) => hexToRgb(entry.hex));
  const assigned = new Int16Array(width * height);
  assigned.fill(-1);
  for (let i = 0; i < width * height; i++) {
    if (!isOpaque(rgba, i)) continue;
    const o = i * 4;
    const px = { r: rgba[o] ?? 0, g: rgba[o + 1] ?? 0, b: rgba[o + 2] ?? 0 };
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const d = colorDistance(px, centers[c]!);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    assigned[i] = best;
  }

  const elements: LogoColorElement[] = [];
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];

  for (let start = 0; start < width * height; start++) {
    if (seen[start] || assigned[start]! < 0) continue;
    const colorIndex = assigned[start]!;
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    const pixels: number[] = [];
    while (stack.length) {
      const i = stack.pop()!;
      pixels.push(i);
      const x = i % width;
      const y = (i / width) | 0;
      const neighbors = [
        x > 0 ? i - 1 : -1,
        x + 1 < width ? i + 1 : -1,
        y > 0 ? i - width : -1,
        y + 1 < height ? i + width : -1,
      ];
      for (const n of neighbors) {
        if (n < 0 || seen[n] || assigned[n] !== colorIndex) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    if (pixels.length < MIN_ELEMENT_PIXELS) continue;
    const id = elements.length;
    for (const i of pixels) labels[i] = id;
    elements.push({
      id,
      hex: palette[colorIndex]!.hex,
      pixelCount: pixels.length,
    });
  }

  return {
    width,
    height,
    detectedCount: palette.length,
    elements,
    labels,
  };
}

export type LogoWordSplit = {
  wordElementIds: number[];
  graphicElementIds: number[];
  wordHexes: string[];
  graphicHexes: string[];
};

function elementBounds(
  labels: Int32Array,
  width: number,
  elementId: number,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = width;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== elementId) continue;
    const x = i % width;
    const y = (i / width) | 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Split a logo into the main graphic and separate word/letter elements.
 * Lettering usually sits outside the graphic's box, as with a wordmark under an icon.
 */
export function splitLogoWordsAndGraphic(
  analysis: LogoColorAnalysis,
  inventory: readonly FilamentPaletteEntry[],
): LogoWordSplit {
  const largest = analysis.elements.reduce<(typeof analysis.elements)[number] | null>(
    (best, element) =>
      !best || element.pixelCount > best.pixelCount ? element : best,
    null,
  );
  if (!largest || analysis.elements.length < 2) {
    return {
      wordElementIds: [],
      graphicElementIds: analysis.elements.map((element) => element.id),
      wordHexes: [],
      graphicHexes: [
        ...new Set(
          analysis.elements.map((element) =>
            snapHexToInventory(element.hex, inventory),
          ),
        ),
      ],
    };
  }

  const seed = elementBounds(analysis.labels, analysis.width, largest.id);
  if (!seed) {
    return {
      wordElementIds: [],
      graphicElementIds: [largest.id],
      wordHexes: [],
      graphicHexes: [snapHexToInventory(largest.hex, inventory)],
    };
  }
  let minX = seed.minX;
  let minY = seed.minY;
  let maxX = seed.maxX;
  let maxY = seed.maxY;
  const padX = Math.max(2, analysis.width * 0.03);
  const padY = Math.max(2, analysis.height * 0.03);

  const graphicIds = new Set<number>([largest.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const element of analysis.elements) {
      if (graphicIds.has(element.id)) continue;
      const bounds = elementBounds(analysis.labels, analysis.width, element.id);
      if (!bounds) continue;
      const overlaps =
        bounds.minX <= maxX + padX &&
        bounds.maxX >= minX - padX &&
        bounds.minY <= maxY + padY &&
        bounds.maxY >= minY - padY;
      if (!overlaps) continue;
      graphicIds.add(element.id);
      grew = true;
      minX = Math.min(minX, bounds.minX);
      minY = Math.min(minY, bounds.minY);
      maxX = Math.max(maxX, bounds.maxX);
      maxY = Math.max(maxY, bounds.maxY);
    }
  }

  const wordElementIds: number[] = [];
  const graphicElementIds: number[] = [];
  const wordHexes = new Set<string>();
  const graphicHexes = new Set<string>();
  for (const element of analysis.elements) {
    const hex = snapHexToInventory(element.hex, inventory);
    if (!graphicIds.has(element.id)) {
      wordElementIds.push(element.id);
      wordHexes.add(hex);
    } else {
      graphicElementIds.push(element.id);
      graphicHexes.add(hex);
    }
  }

  if (wordElementIds.length === 0) {
    return {
      wordElementIds: [],
      graphicElementIds,
      wordHexes: [],
      graphicHexes: [...graphicHexes],
    };
  }

  return {
    wordElementIds,
    graphicElementIds,
    wordHexes: [...wordHexes],
    graphicHexes: [...graphicHexes],
  };
}

export function recolorLogoElements(
  rgba: Uint8Array,
  labels: Int32Array,
  elementIds: readonly number[],
  hex: string,
): Uint8Array {
  let next = rgba;
  for (const id of elementIds) {
    next = recolorLogoElement(next, labels, id, hex);
  }
  return next;
}

export function wordRemapCanFitDesign(input: {
  backgroundHex: string;
  wordHex?: string | null;
  borderHex?: string | null;
  graphicHexes: readonly string[];
  logoWordHexes: readonly string[];
}): boolean {
  if (input.logoWordHexes.length === 0) return false;
  const withoutLogoWords = uniqueDesignColors({
    backgroundHex: input.backgroundHex,
    wordHex: input.wordHex,
    borderHex: input.borderHex,
    logoHexes: input.graphicHexes,
  });
  return withoutLogoWords.length <= AMS_MAX_FILAMENT_COLORS;
}

export function recolorLogoElement(
  rgba: Uint8Array,
  labels: Int32Array,
  elementId: number,
  hex: string,
): Uint8Array {
  const next = new Uint8Array(rgba);
  const rgb = hexToRgb(hex);
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== elementId) continue;
    const o = i * 4;
    next[o] = rgb.r;
    next[o + 1] = rgb.g;
    next[o + 2] = rgb.b;
    next[o + 3] = 255;
  }
  return next;
}

export function snapLogoElementsToStore(
  elements: LogoColorElement[],
  inventory: readonly FilamentPaletteEntry[],
): LogoColorElement[] {
  return elements.map((element) => ({
    ...element,
    hex: snapHexToInventory(element.hex, inventory),
  }));
}

export function uniqueDesignColors(input: {
  backgroundHex: string;
  wordHex?: string | null;
  borderHex?: string | null;
  logoHexes: readonly string[];
}): string[] {
  const colors = new Set<string>();
  const add = (hex?: string | null) => {
    const value = hex?.trim().toUpperCase();
    if (value) colors.add(value);
  };
  add(input.backgroundHex);
  add(input.wordHex);
  add(input.borderHex);
  for (const hex of input.logoHexes) add(hex);
  return [...colors];
}

export function designExceedsColorLimit(
  colors: readonly string[],
  max = AMS_MAX_FILAMENT_COLORS,
): boolean {
  return colors.length > max;
}

export function storeColorName(
  hex: string,
  inventory: readonly FilamentPaletteEntry[],
): string {
  const key = hex.trim().toUpperCase();
  const match = inventory.find((entry) => {
    const candidate = (entry.hex ?? entry.colorHex ?? "").trim().toUpperCase();
    return candidate === key;
  });
  return (match?.name ?? match?.colorName ?? key).trim() || key;
}
