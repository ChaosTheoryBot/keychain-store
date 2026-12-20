import { describe, expect, it } from "vitest";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import {
  analyzeLogoElements,
  designExceedsColorLimit,
  detectLogoColors,
  recolorLogoElement,
  uniqueDesignColors,
} from "@/lib/studio/logo-colors";
import { snapHexToInventory } from "@/config/filament-inventory";

function solidBlock(
  width: number,
  height: number,
  colors: [number, number, number][],
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const band = Math.floor(width / colors.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = colors[Math.min(colors.length - 1, Math.floor(x / band))]!;
      const o = (y * width + x) * 4;
      rgba[o] = color[0];
      rgba[o + 1] = color[1];
      rgba[o + 2] = color[2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

describe("logo color detection", () => {
  it("counts distinct logo colors and ignores tiny noise", () => {
    const width = 40;
    const height = 20;
    const rgba = solidBlock(width, height, [
      [220, 20, 20],
      [20, 40, 220],
      [20, 180, 40],
    ]);
    rgba[0] = 255;
    rgba[1] = 0;
    rgba[2] = 255;
    expect(detectLogoColors(rgba, width, height)).toHaveLength(3);
  });

  it("lets a customer recolor one element and then stay within 4 store colors", () => {
    const width = 50;
    const height = 10;
    const rgba = solidBlock(width, height, [
      [220, 30, 30],
      [30, 30, 220],
      [30, 180, 40],
      [230, 200, 20],
      [120, 40, 180],
    ]);
    const analysis = analyzeLogoElements(rgba, width, height);
    expect(analysis.detectedCount).toBeGreaterThan(4);
    expect(analysis.elements.length).toBeGreaterThan(4);

    const target = analysis.elements[4]!;
    const recolored = recolorLogoElement(
      rgba,
      analysis.labels,
      target.id,
      "#DC2626",
    );
    const next = analyzeLogoElements(recolored, width, height);
    const logoHexes = [
      ...new Set(
        next.elements.map((element) =>
          snapHexToInventory(element.hex, DEFAULT_FILAMENT_INVENTORY),
        ),
      ),
    ];
    const design = uniqueDesignColors({
      backgroundHex: logoHexes[0] ?? "#1A1A1A",
      logoHexes,
    });
    expect(next.detectedCount).toBeLessThanOrEqual(4);
    expect(logoHexes.length).toBeLessThanOrEqual(4);
    expect(designExceedsColorLimit(design)).toBe(false);
  });

  it("blocks a design that uses more than 4 store colors", () => {
    expect(
      designExceedsColorLimit([
        "#1A1A1A",
        "#F5F5F0",
        "#DC2626",
        "#2563EB",
        "#EAB308",
      ]),
    ).toBe(true);
    expect(
      designExceedsColorLimit(["#1A1A1A", "#F5F5F0", "#DC2626", "#2563EB"]),
    ).toBe(false);
  });
});
