import { describe, expect, it } from "vitest";
import {
  demoNeutralSilhouette,
  extractSilhouetteFromRgba,
} from "@/lib/preview/silhouette";

function paintCircle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  r: number,
) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r) {
        const i = (y * width + x) * 4;
        rgba[i] = 198;
        rgba[i + 1] = 40;
        rgba[i + 2] = 40;
        rgba[i + 3] = 255;
      }
    }
  }
}

describe("silhouette preview extraction", () => {
  it("extracts a subject outline from opaque artwork (not a plaque)", () => {
    const w = 128;
    const h = 128;
    const rgba = new Uint8ClampedArray(w * h * 4);
    paintCircle(rgba, w, h, 64, 70, 40);
    // stem bump
    paintCircle(rgba, w, h, 64, 28, 10);

    const path = extractSilhouetteFromRgba(rgba, w, h, 60, 60, 5, 1.6, 3);
    expect(path).not.toBeNull();
    expect(path!.exterior.length).toBeGreaterThan(8);
    expect(path!.widthMm).toBeGreaterThan(20);
    expect(path!.heightMm).toBeGreaterThan(20);
    // Hole sits near the top; 5 mm diameter
    expect(path!.hole.y).toBeGreaterThan(0);
    expect(path!.hole.radiusMm).toBe(2.5);
  });

  it("provides a neutral demo silhouette for empty studio state with attached ring", () => {
    const demo = demoNeutralSilhouette(60);
    expect(demo.exterior.length).toBeGreaterThan(10);
    expect(demo.hole.radiusMm).toBe(2.5);
    expect(demo.widthMm).toBeGreaterThan(30);
    expect(demo.heightMm).toBeGreaterThan(30);
    // Hole sits on the plate (not floating far above like the old 0.88*half bug)
    expect(Math.abs(demo.hole.y)).toBeLessThan(demo.heightMm / 2 + 1);
  });
});
