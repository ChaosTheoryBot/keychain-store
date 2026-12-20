import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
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

  it("maps Baymont navy roof pieces to Navy instead of Gray", () => {
    const png = PNG.sync.read(
      readFileSync(
        join(__dirname, "fixtures/logos/baymont-input.png"),
      ),
    );
    const rgba = Uint8Array.from(png.data);
    const analysis = analyzeLogoElements(rgba, png.width, png.height);
    const snapped = analysis.elements.map((element) =>
      snapHexToInventory(element.hex, DEFAULT_FILAMENT_INVENTORY),
    );
    expect(snapped).toContain("#1B2A4A");
    expect(snapped).toContain("#2563EB");
    expect(snapped).not.toContain("#6B7280");
    const roof = analysis.elements.find((element) => element.hex === "#235994");
    const swoosh = analysis.elements.find((element) => element.hex === "#2EABDE");
    expect(roof).toBeTruthy();
    expect(swoosh).toBeTruthy();
    expect(snapHexToInventory(roof!.hex, DEFAULT_FILAMENT_INVENTORY)).toBe(
      "#1B2A4A",
    );
    expect(snapHexToInventory(swoosh!.hex, DEFAULT_FILAMENT_INVENTORY)).toBe(
      "#2563EB",
    );
    expect(
      DEFAULT_FILAMENT_INVENTORY.find(
        (filament) =>
          filament.colorHex ===
          snapHexToInventory(roof!.hex, DEFAULT_FILAMENT_INVENTORY),
      )?.colorName,
    ).toBe("Navy");
  });

  it("treats Baymont and Mortgage as two whole-word elements", () => {
    const png = PNG.sync.read(
      readFileSync(
        join(__dirname, "fixtures/logos/baymont-input.png"),
      ),
    );
    const rgba = Uint8Array.from(png.data);
    const analysis = analyzeLogoElements(rgba, png.width, png.height);
    const words = analysis.elements.filter((element) => element.hex === "#000000");
    expect(words).toHaveLength(2);

    const labelAt = (x: number, y: number) =>
      analysis.labels[y * png.width + x] ?? -1;
    const baymontIds = new Set<number>();
    const mortgageIds = new Set<number>();
    for (let y = 263; y <= 305; y++) {
      for (let x = 5; x <= 181; x++) {
        const id = labelAt(x, y);
        if (id >= 0 && words.some((word) => word.id === id)) baymontIds.add(id);
      }
      for (let x = 196; x <= 394; x++) {
        const id = labelAt(x, y);
        if (id >= 0 && words.some((word) => word.id === id)) mortgageIds.add(id);
      }
    }
    expect(baymontIds.size).toBe(1);
    expect(mortgageIds.size).toBe(1);
    expect([...baymontIds][0]).not.toBe([...mortgageIds][0]);

    const baymontId = [...baymontIds][0]!;
    const recolored = recolorLogoElement(
      rgba,
      analysis.labels,
      baymontId,
      "#7C3AED",
    );
    let baymontBlack = 0;
    let baymontPurple = 0;
    let mortgageBlack = 0;
    let mortgagePurple = 0;
    for (let y = 263; y <= 305; y++) {
      for (let x = 5; x <= 394; x++) {
        const o = (y * png.width + x) * 4;
        if ((rgba[o + 3] ?? 0) < 32) continue;
        const purple =
          recolored[o] === 0x7c &&
          recolored[o + 1] === 0x3a &&
          recolored[o + 2] === 0xed;
        const black =
          (recolored[o] ?? 0) < 20 &&
          (recolored[o + 1] ?? 0) < 20 &&
          (recolored[o + 2] ?? 0) < 20;
        if (x <= 181) {
          if (black) baymontBlack += 1;
          if (purple) baymontPurple += 1;
        } else if (x >= 196) {
          if (black) mortgageBlack += 1;
          if (purple) mortgagePurple += 1;
        }
      }
    }
    expect(baymontBlack).toBe(0);
    expect(baymontPurple).toBeGreaterThan(1000);
    expect(mortgagePurple).toBe(0);
    expect(mortgageBlack).toBeGreaterThan(1000);

    const swoosh = (190 * png.width + 160) * 4;
    expect(recolored[swoosh]).toBe(rgba[swoosh]);
    expect(recolored[swoosh + 1]).toBe(rgba[swoosh + 1]);
    expect(recolored[swoosh + 2]).toBe(rgba[swoosh + 2]);
  });

  it("keeps a broken letter stroke inside the same word", () => {
    const width = 36;
    const height = 16;
    const rgba = new Uint8Array(width * height * 4);
    const paint = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * width + x) * 4;
          rgba[o + 3] = 255;
        }
      }
    };
    paint(2, 4, 8, 12);
    paint(10, 1, 14, 4);
    paint(10, 6, 14, 12);
    paint(22, 4, 28, 12);
    paint(30, 4, 35, 12);
    const analysis = analyzeLogoElements(rgba, width, height);
    expect(analysis.elements).toHaveLength(2);
    const left = analysis.labels[8 * width + 4]!;
    const dot = analysis.labels[2 * width + 11]!;
    const stem = analysis.labels[8 * width + 11]!;
    const right = analysis.labels[8 * width + 24]!;
    expect(left).toBe(dot);
    expect(left).toBe(stem);
    expect(right).not.toBe(left);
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
