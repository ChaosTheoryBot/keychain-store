import { describe, expect, it } from "vitest";
import {
  extractDominantColors,
  remapImageDataToSwatches,
} from "@/lib/preview/recolor-artwork";

describe("interim preview color remap", () => {
  it("extracts dominant opaque colors", () => {
    const rgba = new Uint8ClampedArray(16);
    rgba.set([200, 0, 0, 255], 0);
    rgba.set([200, 0, 0, 255], 4);
    rgba.set([0, 0, 200, 255], 8);
    rgba.set([0, 0, 0, 0], 12);
    const colors = extractDominantColors(rgba, 4);
    expect(colors.length).toBeGreaterThanOrEqual(2);
    expect(colors[0]!.count).toBeGreaterThanOrEqual(colors[1]!.count);
  });

  it("remaps pixels onto customer swatches", () => {
    const width = 2;
    const height = 2;
    const data = {
      width,
      height,
      data: new Uint8ClampedArray([
        200, 0, 0, 255, 0, 0, 200, 255, 200, 0, 0, 255, 0, 0, 0, 0,
      ]),
    } as ImageData;
    const out = remapImageDataToSwatches(data, [
      { hex: "#F5F5F0" },
      { hex: "#1A1A1A" },
    ]);
    const hexes = new Set<string>();
    for (let i = 0; i < out.data.length; i += 4) {
      if (out.data[i + 3]! < 40) continue;
      const h = `#${[out.data[i], out.data[i + 1], out.data[i + 2]]
        .map((x) => x!.toString(16).padStart(2, "0"))
        .join("")}`.toUpperCase();
      hexes.add(h);
    }
    expect([...hexes].every((h) => h === "#F5F5F0" || h === "#1A1A1A")).toBe(
      true,
    );
  });
});
