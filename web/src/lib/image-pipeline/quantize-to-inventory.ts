import { colorDistance, hexToRgb, luminance } from "@/lib/image-pipeline/color";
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
 * 2) Keep ≤ maxColors inventory colors — prefer majority fills AND
 *    high-contrast minorities (thin white text / banners) so they are
 *    not collapsed into the body color.
 * 3) Remap leftover pixels onto the nearest kept color.
 */
export function quantizeToInventory(
  rgba: Uint8Array,
  width: number,
  height: number,
  inventory: FilamentColor[],
  maxColors: number,
  requiredHexes: readonly string[] = [],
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
    lum: luminance(hexToRgb(f.colorHex)),
  }));

  const counts = new Map<string, number>();
  const unique = new Set<string>();
  const nearestId = new Array<string | null>(width * height).fill(null);
  let opaqueTotal = 0;

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 0;
    if (a < 32) continue;
    opaqueTotal++;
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

  const minKeep = Math.max(12, Math.floor(opaqueTotal * 0.0015));
  const requiredIds = new Set(
    requiredHexes
      .map((hex) => hex.trim().toUpperCase())
      .map(
        (hex) =>
          inventory.find((filament) => filament.colorHex.toUpperCase() === hex)
            ?.id,
      )
      .filter((id): id is string => Boolean(id)),
  );
  const scored = [...counts.entries()]
    .filter(([id, c]) => c >= minKeep || (requiredIds.has(id) && c > 0))
    .map(([id, count]) => {
      const entry = invRgb.find((e) => e.filament.id === id);
      const lum = entry?.lum ?? 128;
      // Boost very light / very dark minorities (text, outlines).
      const extremity = lum >= 200 || lum <= 45 ? 2.5 : 1;
      return { id, count, score: count * extremity, lum };
    })
    .sort((a, b) => b.score - a.score || b.count - a.count);

  // Keep logo and design colors that fit the 4-color budget, even when a
  // small accent such as Baymont yellow has fewer pixels than edge gray.
  const picked: string[] = [];
  const requiredPresent = scored
    .filter((row) => requiredIds.has(row.id))
    .sort((a, b) => b.count - a.count || b.score - a.score);
  for (const row of requiredPresent) {
    if (picked.length >= maxColors) break;
    picked.push(row.id);
  }
  for (const row of scored) {
    if (picked.length >= maxColors) break;
    if (!picked.includes(row.id)) picked.push(row.id);
  }
  if (picked.length < maxColors) {
    const light = scored.find((s) => s.lum >= 200 && !picked.includes(s.id));
    if (light) picked.push(light.id);
  }
  if (picked.length < maxColors) {
    const dark = scored.find((s) => s.lum <= 45 && !picked.includes(s.id));
    if (dark) picked.push(dark.id);
  }
  // Fill remaining by score
  for (const row of scored) {
    if (picked.length >= maxColors) break;
    if (!picked.includes(row.id)) picked.push(row.id);
  }

  // Guarantee a high-luminance minority (white lettering) is not dropped when
  // majority fills already occupied maxColors (Exxon-style red badge + white text).
  const lightCandidate = scored.find((s) => s.lum >= 200);
  if (
    lightCandidate &&
    !picked.includes(lightCandidate.id) &&
    maxColors >= 2
  ) {
    // Replace the lowest-scoring non-extreme slot if needed.
    if (picked.length >= maxColors) {
      let replaceAt = -1;
      let worst = Infinity;
      for (let i = picked.length - 1; i >= 0; i--) {
        const row = scored.find((s) => s.id === picked[i]);
        if (!row) continue;
        if (row.lum >= 200 || row.lum <= 45) continue;
        if (requiredIds.has(row.id)) continue;
        if (row.score < worst) {
          worst = row.score;
          replaceAt = i;
        }
      }
      if (replaceAt >= 0) picked[replaceAt] = lightCandidate.id;
      else picked[picked.length - 1] = lightCandidate.id;
    } else {
      picked.push(lightCandidate.id);
    }
  }

  const kept = picked
    .slice(0, maxColors)
    .map((id) => {
      const filament = inventory.find((f) => f.id === id);
      if (!filament) return null;
      return {
        filament,
        rgb: hexToRgb(filament.colorHex),
        count: counts.get(id) ?? 0,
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
