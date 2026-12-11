import { colorDistance, hexToRgb } from "@/lib/image-pipeline/color";
import type { FilamentColor, MappedColor } from "@/lib/image-pipeline/types";

/**
 * Map quantized palette colors onto filament inventory (nearest hex).
 * Always snaps to the closest stocked color — owner inventory is closed.
 */
export function mapPaletteToFilaments(
  palette: { hex: string; count: number }[],
  inventory: FilamentColor[],
): MappedColor[] {
  const used = new Set<string>();
  const mapped: MappedColor[] = [];

  for (const swatch of palette) {
    const target = hexToRgb(swatch.hex);
    let best: FilamentColor | null = null;
    let bestD = Infinity;
    for (const filament of inventory) {
      const d = colorDistance(target, hexToRgb(filament.colorHex));
      if (d < bestD) {
        bestD = d;
        best = filament;
      }
    }
    if (!best) {
      mapped.push({
        hex: swatch.hex,
        filamentId: null,
        filamentName: null,
        pixelCount: swatch.count,
      });
      continue;
    }

    // Prefer unused inventory slots so AMS gets distinct filaments when possible.
    if (used.has(best.id)) {
      const alternates = inventory
        .filter((f) => !used.has(f.id))
        .sort(
          (a, b) =>
            colorDistance(target, hexToRgb(a.colorHex)) -
            colorDistance(target, hexToRgb(b.colorHex)),
        );
      if (alternates[0]) best = alternates[0];
    }

    used.add(best.id);
    mapped.push({
      hex: best.colorHex.toUpperCase(),
      filamentId: best.id,
      filamentName: best.colorName,
      pixelCount: swatch.count,
    });
  }

  // Collapse accidental duplicate filament ids (keep first, sum counts).
  const byId = new Map<string, MappedColor>();
  for (const m of mapped) {
    if (!m.filamentId) continue;
    const prev = byId.get(m.filamentId);
    if (prev) {
      prev.pixelCount += m.pixelCount;
    } else {
      byId.set(m.filamentId, { ...m });
    }
  }
  if (byId.size > 0 && byId.size < mapped.length) {
    return [...byId.values()];
  }
  return mapped;
}

/**
 * Remap quantized RGBA so each opaque pixel uses the mapped filament hex.
 */
export function applyFilamentMapping(
  rgba: Uint8Array,
  palette: { hex: string; r: number; g: number; b: number }[],
  mapped: MappedColor[],
): Uint8Array {
  const out = new Uint8Array(rgba);
  const replacements = palette.map((p, i) => {
    const m = mapped[i];
    if (!m?.filamentId) return { from: p, to: p };
    const rgb = hexToRgb(m.hex);
    return { from: p, to: { ...rgb, hex: m.hex } };
  });

  for (let i = 0; i < out.length; i += 4) {
    if ((out[i + 3] ?? 0) < 32) continue;
    const r = out[i]!;
    const g = out[i + 1]!;
    const b = out[i + 2]!;
    for (const rep of replacements) {
      if (rep.from.r === r && rep.from.g === g && rep.from.b === b) {
        out[i] = rep.to.r;
        out[i + 1] = rep.to.g;
        out[i + 2] = rep.to.b;
        break;
      }
    }
  }
  return out;
}
