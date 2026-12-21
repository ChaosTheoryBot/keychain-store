import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  buildShapePlate,
  holeIsIntegrated,
  isValidSimpleExterior,
  type LoopSide,
} from "@/lib/preview/plate-geometry";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";

const FIXTURES = join(__dirname, "fixtures/logos");
const REGRESSION = join(FIXTURES, "regression");

function loadPng(path: string): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const png = PNG.sync.read(readFileSync(path));
  return {
    rgba: new Uint8ClampedArray(png.data),
    width: png.width,
    height: png.height,
  };
}

function extractContour(path: string) {
  const { rgba, width, height } = loadPng(path);
  const aspect = width / Math.max(height, 1);
  let tw = 50;
  let th = 50;
  if (aspect >= 1) th = 50 / aspect;
  else tw = 50 * aspect;
  return extractSilhouetteFromRgba(rgba, width, height, tw, th, 5, 3, 3, "top");
}

const REGRESSION_LOGOS = readdirSync(REGRESSION)
  .filter((n) => n.endsWith(".png"))
  .sort();

describe("Contour multipart / valid outline", () => {
  it("asserts one valid simple exterior polygon (synthetic multipart)", () => {
    const w = 160;
    const h = 120;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const paint = (cx: number, cy: number, r: number) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (Math.hypot(x - cx, y - cy) <= r) {
            const i = (y * w + x) * 4;
            rgba[i] = 20;
            rgba[i + 1] = 60;
            rgba[i + 2] = 140;
            rgba[i + 3] = 255;
          }
        }
      }
    };
    // Three disconnected blobs + a "letter" gap island
    paint(40, 60, 18);
    paint(95, 45, 14);
    paint(130, 80, 16);

    const path = extractSilhouetteFromRgba(rgba, w, h, 50, 38, 5, 3, 3, "top");
    expect(path).not.toBeNull();
    expect(isValidSimpleExterior(path!.exterior)).toBe(true);
    const check = holeIsIntegrated(path!, 2.0);
    expect(check.holeInside).toBe(true);
    expect(check.ok).toBe(true);
    // Must surround all parts — plate should be wider than a single blob
    expect(path!.widthMm).toBeGreaterThan(35);
  });

  it(
    "Baymont Mortgage input yields one valid Contour plate (no radial fan)",
    () => {
      const path = extractContour(join(FIXTURES, "baymont-input.png"));
      expect(path).not.toBeNull();
      expect(isValidSimpleExterior(path!.exterior), "valid simple polygon").toBe(
        true,
      );
      const check = holeIsIntegrated(path!, 2.0);
      expect(check.holeInside).toBe(true);
      // Fan garbage had huge vertex count with tiny filled area ratio
      expect(path!.exterior.length).toBeGreaterThan(20);
      expect(path!.exterior.length).toBeLessThan(4000);
      expect(path!.widthMm).toBeGreaterThan(20);
      expect(path!.heightMm).toBeGreaterThan(15);
    },
    20_000,
  );

  it("ExxonMobil real logo Contour is one valid polygon with integrated loop", () => {
    const path = extractContour(join(FIXTURES, "exxonmobil-real.png"));
    expect(path).not.toBeNull();
    expect(isValidSimpleExterior(path!.exterior)).toBe(true);
    expect(holeIsIntegrated(path!, 2.0).holeInside).toBe(true);
  });

  it.each(REGRESSION_LOGOS)(
    "regression logo Contour is one valid polygon: %s",
    (name) => {
      const path = extractContour(join(REGRESSION, name));
      expect(path, name).not.toBeNull();
      expect(isValidSimpleExterior(path!.exterior), name).toBe(true);
      expect(holeIsIntegrated(path!, 1.8).holeInside, name).toBe(true);
    },
    20_000,
  );

  it(
    "style fixtures (Baymont / Exxon / Marathon) Contour stay valid",
    () => {
      for (const name of [
        "baymont-style.png",
        "exxonmobil-style.png",
        "marathon-style.png",
      ]) {
        const path = extractContour(join(FIXTURES, name));
        expect(path, name).not.toBeNull();
        expect(isValidSimpleExterior(path!.exterior), name).toBe(true);
        expect(holeIsIntegrated(path!, 1.8).holeInside, name).toBe(true);
      }
    },
    30_000,
  );

  it("Shape mode stays unaffected (roundness + loop sides)", () => {
    const sides: LoopSide[] = [
      "top",
      "left",
      "right",
      "bottom",
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
    ];
    for (const roundness of [0, 0.35, 1]) {
      for (const loopSide of sides) {
        const plate = buildShapePlate({
          widthMm: 48,
          heightMm: 36,
          roundness,
          loopSide,
          holeDiameterMm: 5,
          wallMm: 3,
          marginMm: 3,
        });
        expect(isValidSimpleExterior(plate.exterior)).toBe(true);
        expect(holeIsIntegrated(plate, 2.0).holeInside).toBe(true);
        expect(plate.shapeMode).toBe("shape");
      }
    }
  });
});
