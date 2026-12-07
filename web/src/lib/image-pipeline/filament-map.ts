import { colorDistance, hexToRgb } from "@/lib/image-pipeline/color";
import type { FilamentColor, MappedColor } from "@/lib/image-pipeline/types";

const MAX_MATCH_DISTANCE = 80;

/**
 * Map quantized palette colors onto filament inventory (nearest hex).
 */
export function mapPaletteToFilaments(
  palette: { hex: string; count: number }[],
  inventory: FilamentColor[],
): MappedColor[] {
  return palette.map((swatch) => {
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

    if (!best || bestD > MAX_MATCH_DISTANCE) {
      return {
        hex: swatch.hex,
        filamentId: null,
        filamentName: null,
        pixelCount: swatch.count,
      };
    }

    return {
      hex: best.colorHex.toUpperCase(),
      filamentId: best.id,
      filamentName: best.colorName,
      pixelCount: swatch.count,
    };
  });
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
