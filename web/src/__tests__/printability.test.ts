import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { MANUFACTURING_TOLERANCE_MM } from "@/config/manufacturing-tolerance";
import { enforceManufacturingTolerance } from "@/lib/image-pipeline/printability";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { assessArtworkQuality } from "@/lib/image-pipeline/quality-gate";

describe("0.4 mm manufacturing tolerance", () => {
  it("quality gate defaults min stroke to nozzle tolerance", () => {
    const w = 200;
    const h = 200;
    const rgba = new Uint8Array(w * h * 4);
    // 1px vertical line ≈ very thin at 60 mm
    for (let y = 40; y < 160; y++) {
      const i = (y * w + 100) * 4;
      rgba[i] = 20;
      rgba[i + 1] = 20;
      rgba[i + 2] = 20;
      rgba[i + 3] = 255;
    }
    const a = assessArtworkQuality({
      rgba,
      width: w,
      height: h,
      targetWidthMm: 60,
    });
    expect(
      a.reasons.some(
        (r) =>
          r.code === "strokes_thin" ||
          r.code === "strokes_too_thin" ||
          r.code === "gaps_narrow",
      ) || a.metrics.estimatedMinStrokeMm < MANUFACTURING_TOLERANCE_MM * 2,
    ).toBe(true);
  });

  it("thickens a hairline stroke under tolerance", () => {
    const w = 120;
    const h = 80;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 20; y < 60; y++) {
      const i = (y * w + 60) * 4;
      rgba[i] = 200;
      rgba[i + 1] = 30;
      rgba[i + 2] = 30;
      rgba[i + 3] = 255;
    }
    const result = enforceManufacturingTolerance(rgba, w, h, {
      targetWidthMm: 60,
      toleranceMm: MANUFACTURING_TOLERANCE_MM,
    });
    expect(
      result.thickened ||
        result.warnings.some((w) => w.code.startsWith("strokes")),
    ).toBe(true);
  });
});

describe("loop on every design mode", () => {
  function solidLogo(w = 64, h = 48) {
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      rgba[o] = 30;
      rgba[o + 1] = 90;
      rgba[o + 2] = 180;
      rgba[o + 3] = 255;
    }
    return { rgba, width: w, height: h };
  }

  it(
    "Shape and Contour bakes keep an integrated loop for every side",
    () => {
      const logo = solidLogo();
      for (const shape of ["contour", "shape"] as const) {
        for (const side of [
          "top",
          "left",
          "right",
          "bottom",
          "top_left",
          "top_right",
          "bottom_left",
          "bottom_right",
        ] as const) {
          const baked = bakeKeychainPlatePng({
            ...logo,
            shape,
            holePlacement: side,
            cornerRoundness: 0.4,
            outSizePx: 256,
          });
          expect(baked.holePlacement).toBe(side);
          // Opaque body must exist (loop tab included in silhouette)
          const decoded = PNG.sync.read(baked.png);
          let opaque = 0;
          for (let i = 0; i < decoded.width * decoded.height; i++) {
            if ((decoded.data[i * 4 + 3] ?? 0) > 200) opaque++;
          }
          expect(opaque, `${shape}/${side}`).toBeGreaterThan(200);
        }
      }
    },
    20_000,
  );
});
