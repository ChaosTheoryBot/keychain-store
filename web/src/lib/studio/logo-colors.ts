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

  return mergeLogoWordElements({
    width,
    height,
    detectedCount: palette.length,
    elements,
    labels,
  });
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

type ElementBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

function boundsHeight(bounds: ElementBounds): number {
  return bounds.maxY - bounds.minY + 1;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  }
  return sorted[mid] ?? 0;
}

function sameTextLine(a: ElementBounds, b: ElementBounds): boolean {
  const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + 1;
  const minHeight = Math.min(boundsHeight(a), boundsHeight(b));
  if (overlapY >= Math.max(1, minHeight * 0.35)) return true;

  // Dots, accents, and broken strokes sit just above or below a letter.
  const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + 1;
  const gapY = Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY) - 1;
  const maxHeight = Math.max(boundsHeight(a), boundsHeight(b));
  const smallerWidth = Math.min(a.maxX - a.minX + 1, b.maxX - b.minX + 1);
  return (
    overlapX >= Math.max(1, smallerWidth * 0.4) &&
    gapY >= 0 &&
    gapY <= Math.max(2, minHeight * 0.35) &&
    minHeight <= maxHeight * 0.55
  );
}

function horizontalGap(left: ElementBounds, right: ElementBounds): number {
  if (left.maxX < right.minX) return right.minX - left.maxX - 1;
  if (right.maxX < left.minX) return left.minX - right.maxX - 1;
  return 0;
}

function wordBreakGap(gaps: number[], lineHeight: number): number {
  const typical =
    gaps.length >= 3
      ? median([...gaps].sort((a, b) => a - b).slice(0, -1))
      : lineHeight * 0.12;
  return Math.max(typical * 2.2, lineHeight * 0.32, 6);
}

/**
 * Join lettering into whole words. Baymont and Mortgage stay separate elements,
 * and a click on any letter or stroke recolors that whole word.
 */
export function mergeLogoWordElements(
  analysis: LogoColorAnalysis,
): LogoColorAnalysis {
  if (analysis.elements.length < 2) return analysis;
  const split = splitLogoWordsAndGraphic(analysis, [{ hex: "#1A1A1A" }]);
  const letterSized = (id: number): boolean => {
    const box = elementBounds(analysis.labels, analysis.width, id);
    if (!box) return false;
    const height = boundsHeight(box);
    const width = box.maxX - box.minX + 1;
    return height <= analysis.height * 0.55 && width <= analysis.width * 0.45;
  };
  const splitWordBounds = split.wordElementIds
    .map((id) => elementBounds(analysis.labels, analysis.width, id))
    .filter((box): box is ElementBounds => box != null);
  const letterSizedIds = analysis.elements
    .filter((element) => letterSized(element.id))
    .map((element) => element.id);
  // Pie-slice graphic regions can look letter-sized by bounding box. If those
  // boxes overlap, they are one graphic, not separate words.
  if (split.wordElementIds.length < 2 && letterSizedIds.length >= 2) {
    let overlappingPairs = 0;
    let pairs = 0;
    for (let i = 0; i < letterSizedIds.length; i++) {
      const a = elementBounds(
        analysis.labels,
        analysis.width,
        letterSizedIds[i]!,
      );
      if (!a) continue;
      for (let j = i + 1; j < letterSizedIds.length; j++) {
        const b = elementBounds(
          analysis.labels,
          analysis.width,
          letterSizedIds[j]!,
        );
        if (!b) continue;
        pairs++;
        const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + 1;
        const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + 1;
        if (overlapX > 0 && overlapY > 0) overlappingPairs++;
      }
    }
    if (pairs > 0 && overlappingPairs / pairs > 0.4) return analysis;
  }
  const letterIds =
    split.wordElementIds.length >= 2
      ? [
          ...split.wordElementIds,
          ...analysis.elements
            .filter((element) => {
              if (split.wordElementIds.includes(element.id)) return false;
              if (!letterSized(element.id)) return false;
              const box = elementBounds(
                analysis.labels,
                analysis.width,
                element.id,
              );
              return (
                box != null &&
                splitWordBounds.some((wordBox) => sameTextLine(box, wordBox))
              );
            })
            .map((element) => element.id),
        ]
      : letterSizedIds;
  if (letterIds.length < 2) return analysis;

  const wordIds = new Set(letterIds);
  const bounds = new Map<number, ElementBounds>();
  for (const id of letterIds) {
    const box = elementBounds(analysis.labels, analysis.width, id);
    if (box) bounds.set(id, box);
  }
  const ids = letterIds.filter((id) => bounds.has(id));
  if (ids.length < 2) return analysis;

  const parent = new Map<number, number>(ids.map((id) => [id, id]));
  const find = (id: number): number => {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    return current;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = bounds.get(ids[i]!)!;
      const b = bounds.get(ids[j]!)!;
      if (sameTextLine(a, b)) union(ids[i]!, ids[j]!);
    }
  }

  const lines = new Map<number, number[]>();
  for (const id of ids) {
    const root = find(id);
    const line = lines.get(root) ?? [];
    line.push(id);
    lines.set(root, line);
  }

  const groups: number[][] = [];
  for (const line of lines.values()) {
    const ordered = [...line].sort(
      (a, b) => bounds.get(a)!.minX - bounds.get(b)!.minX,
    );
    const gaps: number[] = [];
    for (let i = 1; i < ordered.length; i++) {
      gaps.push(
        horizontalGap(bounds.get(ordered[i - 1]!)!, bounds.get(ordered[i]!)!),
      );
    }
    const lineHeight = median(ordered.map((id) => boundsHeight(bounds.get(id)!)));
    const breakGap = wordBreakGap(gaps, lineHeight);
    let current = [ordered[0]!];
    for (let i = 1; i < ordered.length; i++) {
      if ((gaps[i - 1] ?? 0) > breakGap) {
        groups.push(current);
        current = [ordered[i]!];
      } else {
        current.push(ordered[i]!);
      }
    }
    groups.push(current);
  }

  const remap = new Map<number, number>();
  const elements: LogoColorElement[] = [];
  const claimed = new Set<number>();
  for (const group of groups) {
    const id = elements.length;
    let pixelCount = 0;
    const hex = analysis.elements.find((element) => element.id === group[0])!.hex;
    for (const oldId of group) {
      claimed.add(oldId);
      remap.set(oldId, id);
      pixelCount +=
        analysis.elements.find((element) => element.id === oldId)?.pixelCount ??
        0;
    }
    elements.push({ id, hex, pixelCount });
  }
  for (const element of analysis.elements) {
    if (wordIds.has(element.id) && claimed.has(element.id)) continue;
    const id = elements.length;
    remap.set(element.id, id);
    elements.push({ ...element, id });
  }

  const labels = new Int32Array(analysis.labels.length);
  labels.fill(-1);
  for (let i = 0; i < analysis.labels.length; i++) {
    const oldId = analysis.labels[i] ?? -1;
    if (oldId < 0) continue;
    labels[i] = remap.get(oldId) ?? -1;
  }

  return {
    ...analysis,
    elements,
    labels,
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
