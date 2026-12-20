import { describe, expect, it } from "vitest";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import {
  analyzeLogoElements,
  recolorLogoElements,
  splitLogoWordsAndGraphic,
  uniqueDesignColors,
  wordRemapCanFitDesign,
} from "@/lib/studio/logo-colors";
import {
  nearestCandidateColor,
  pickHighestContrastColor,
} from "@/lib/studio/word-contrast";
import { snapHexToInventory } from "@/config/filament-inventory";

function baymontLikeLogo(): { rgba: Uint8Array; width: number; height: number } {
  const width = 40;
  const height = 40;
  const rgba = new Uint8Array(width * height * 4);
  const paint = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    rgb: [number, number, number],
  ) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const o = (y * width + x) * 4;
        rgba[o] = rgb[0];
        rgba[o + 1] = rgb[1];
        rgba[o + 2] = rgb[2];
        rgba[o + 3] = 255;
      }
    }
  };
  paint(10, 4, 30, 18, [35, 42, 74]);
  paint(14, 8, 26, 16, [234, 179, 8]);
  paint(8, 16, 32, 22, [37, 99, 235]);
  paint(6, 28, 16, 34, [0, 0, 0]);
  paint(18, 28, 28, 34, [0, 0, 0]);
  return { rgba, width, height };
}

describe("logo word contrast remap", () => {
  it("treats lettering under a graphic as words and keeps the graphic colors", () => {
    const logo = baymontLikeLogo();
    const analysis = analyzeLogoElements(logo.rgba, logo.width, logo.height);
    const split = splitLogoWordsAndGraphic(analysis, DEFAULT_FILAMENT_INVENTORY);
    expect(split.wordElementIds.length).toBeGreaterThan(0);
    expect(split.wordHexes).toContain("#1A1A1A");
    expect(split.graphicHexes).toEqual(
      expect.arrayContaining(["#1B2A4A", "#2563EB", "#EAB308"]),
    );
    expect(
      wordRemapCanFitDesign({
        backgroundHex: "#F5F5F0",
        graphicHexes: split.graphicHexes,
        logoWordHexes: split.wordHexes,
      }),
    ).toBe(true);
  });

  it("chooses navy for Baymont words on a white background", () => {
    const chosen = pickHighestContrastColor(
      ["#F5F5F0", "#1B2A4A", "#2563EB", "#EAB308"],
      "#F5F5F0",
    );
    expect(chosen).toBe("#1B2A4A");
    expect(
      nearestCandidateColor("#1B2A4A", ["#6B7280", "#2563EB", "#EAB308"]),
    ).toBe("#6B7280");
  });

  it("recolors logo words onto the chosen store color", () => {
    const logo = baymontLikeLogo();
    const analysis = analyzeLogoElements(logo.rgba, logo.width, logo.height);
    const split = splitLogoWordsAndGraphic(analysis, DEFAULT_FILAMENT_INVENTORY);
    const recolored = recolorLogoElements(
      logo.rgba,
      analysis.labels,
      split.wordElementIds,
      "#1B2A4A",
    );
    const next = analyzeLogoElements(recolored, logo.width, logo.height);
    const logoHexes = [
      ...new Set(
        next.elements.map((element) =>
          snapHexToInventory(element.hex, DEFAULT_FILAMENT_INVENTORY),
        ),
      ),
    ];
    const design = uniqueDesignColors({
      backgroundHex: "#F5F5F0",
      logoHexes,
    });
    expect(logoHexes).not.toContain("#1A1A1A");
    expect(design.length).toBeLessThanOrEqual(4);
  });
});
