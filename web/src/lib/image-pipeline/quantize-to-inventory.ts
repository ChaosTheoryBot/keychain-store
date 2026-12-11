import { colorDistance, hexToRgb } from "@/lib/image-pipeline/color";
import type { FilamentColor, MappedColor, RgbaColor } from "@/lib/image-pipeline/types";

export type InventoryQuantizeResult = {
  rgba: Uint8Array;
  colors: MappedColor[];
  /** Approximate distinct color clusters before inventory snap. */
  uniqueBefore: number;
};

/**
 * Quantize opaque pixels onto the owner filament inventory.
 * 1) Map every opaque pixel to the nearest stocked hex.
 * 2) Keep the top `maxColors` inventory colors by pixel count (AMS budget).
 * 3) Remap leftover pixels onto the nearest kept color.
 */
export function quantizeToInventory(
  rgba: Uint8Array,
  width: number,
  height: number,
  inventory: FilamentColor[],
  maxColors: number,
): InventoryQuantizeResult {
  if (inventory.length === 0 || maxColors < 1) {
    return {
      rgba: new Uint8Array(rgba),
      colors: [],
      uniqueBefore: 0,
    };
  }

  const invRgb = inventory.map((f) => ({
    filament: f,
    rgb: hexToRgb(f.colorHex),
  }));

  const counts = new Map<string, number>();
  const unique = new Set<string>();
  const nearestId = new Array<string | null>(width * height).fill(null);

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 0;
    if (a < 32) continue;
    const px: RgbaColor = {
      r: rgba[o] ?? 0,
      g: rgba[o + 1] ?? 0,
      b: rgba[o + 2] ?? 0,
    };
    unique.add(`${px.r >> 3},${px.g >> 3},${px.b >> 3}`);
    let best = invRgb[0]!;
    let bestD = Infinity;
    for (const entry of invRgb) {
      const d = colorDistance(px, entry.rgb);
      if (d < bestD) {
        bestD = d;
        best = entry;
      }
    }
    nearestId[i] = best.filament.id;
    counts.set(best.filament.id, (counts.get(best.filament.id) ?? 0) + 1);
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.min(maxColors, inventory.length));
  const keptIds = new Set(ranked.map(([id]) => id));
  const kept = ranked
    .map(([id, count]) => {
      const filament = inventory.find((f) => f.id === id);
      if (!filament) return null;
      return {
        filament,
        rgb: hexToRgb(filament.colorHex),
        count,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const out = new Uint8Array(rgba);
  const finalCounts = new Map<string, number>();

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

    let id = nearestId[i];
    let chosen = id ? kept.find((k) => k.filament.id === id) : undefined;

    if (!chosen) {
      const px: RgbaColor = {
        r: out[o]!,
        g: out[o + 1]!,
        b: out[o + 2]!,
      };
      let best = kept[0]!;
      let bestD = Infinity;
      for (const entry of kept) {
        const d = colorDistance(px, entry.rgb);
        if (d < bestD) {
          bestD = d;
          best = entry;
        }
      }
      chosen = best;
      id = best.filament.id;
    }

    out[o] = chosen.rgb.r;
    out[o + 1] = chosen.rgb.g;
    out[o + 2] = chosen.rgb.b;
    out[o + 3] = 255;
    finalCounts.set(id!, (finalCounts.get(id!) ?? 0) + 1);
  }

  const colors: MappedColor[] = kept.map((k) => ({
    hex: k.filament.colorHex.toUpperCase(),
    filamentId: k.filament.id,
    filamentName: k.filament.colorName,
    pixelCount: finalCounts.get(k.filament.id) ?? 0,
  }));

  return {
    rgba: out,
    colors,
    uniqueBefore: unique.size,
  };
}
