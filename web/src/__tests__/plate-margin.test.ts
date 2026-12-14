import { describe, expect, it } from "vitest";
import { MANUFACTURING_TOLERANCE_MM } from "@/config/manufacturing-tolerance";
import {
  buildShapePlate,
  clampPlateMarginMm,
  cornerRadiusFromRoundness,
  sizeArtMmForPlate,
  sizeShapeBodyFromArt,
} from "@/lib/preview/plate-geometry";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";

describe("plate margin sizing", () => {
  it("clamps margin to at least 0.4 mm", () => {
    expect(clampPlateMarginMm(0)).toBe(MANUFACTURING_TOLERANCE_MM);
    expect(clampPlateMarginMm(0.2)).toBe(MANUFACTURING_TOLERANCE_MM);
    expect(clampPlateMarginMm(3)).toBe(3);
  });

  it("sizes a square plate with even border at roundness 0", () => {
    const body = sizeShapeBodyFromArt(40, 40, 3, 0);
    expect(body.widthMm).toBeCloseTo(46, 5);
    expect(body.heightMm).toBeCloseTo(46, 5);
    expect(body.marginMm).toBe(3);
  });

  it("sizes a rectangle with even border at roundness 0", () => {
    const body = sizeShapeBodyFromArt(50, 30, 3, 0);
    expect(body.widthMm).toBeCloseTo(56, 5);
    expect(body.heightMm).toBeCloseTo(36, 5);
  });

  it("uses diagonal + 2×margin for full circle/oval", () => {
    const square = sizeShapeBodyFromArt(40, 40, 3, 1);
    const diag = Math.hypot(40, 40);
    expect(square.widthMm).toBeCloseTo(diag + 6, 5);
    expect(square.heightMm).toBeCloseTo(diag + 6, 5);

    const rect = sizeShapeBodyFromArt(50, 30, 3, 1);
    const d = Math.hypot(50, 30);
    const span = d + 6;
    expect(rect.widthMm).toBeCloseTo(span, 4);
    expect(rect.heightMm).toBeCloseTo(span * (30 / 50), 4);
  });

  it("keeps margin consistent across roundness (art + margin fits)", () => {
    const artW = 42;
    const artH = 28;
    const m = 3;
    for (const r of [0, 0.25, 0.5, 0.75, 1]) {
      const body = sizeShapeBodyFromArt(artW, artH, m, r);
      const radius = cornerRadiusFromRoundness(body.widthMm, body.heightMm, r);
      // Rect end: even border. Oval end: long side = diagonal + 2m (may be
      // shorter than art+2m on the short axis — corners still clear radially).
      if (r === 0) {
        expect(body.widthMm).toBeCloseTo(artW + 2 * m, 5);
        expect(body.heightMm).toBeCloseTo(artH + 2 * m, 5);
      }
      if (r === 1) {
        expect(radius).toBeGreaterThan(0);
        expect(Math.min(body.widthMm, body.heightMm) / 2).toBeCloseTo(radius, 5);
        expect(Math.max(body.widthMm, body.heightMm)).toBeCloseTo(
          Math.hypot(artW, artH) + 2 * m,
          5,
        );
      }
      const plate = buildShapePlate({
        widthMm: body.widthMm,
        heightMm: body.heightMm,
        roundness: r,
        loopSide: "top",
        artHalfW: artW / 2,
        artHalfH: artH / 2,
        marginMm: m,
      });
      expect(plate.artSafeHalfW).toBeCloseTo(artW / 2, 5);
      expect(plate.artSafeHalfH).toBeCloseTo(artH / 2, 5);
      expect(plate.artCornerClipWarning).toBe(false);
      expect(body.marginMm).toBe(m);
    }
  });

  it("fits art into max plate footprint including margin", () => {
    const sized = sizeArtMmForPlate(100, 50, {
      maxBodyMm: 60,
      marginMm: 3,
      roundness: 1,
      mode: "shape",
    });
    const body = sizeShapeBodyFromArt(
      sized.artWidthMm,
      sized.artHeightMm,
      sized.marginMm,
      1,
    );
    expect(Math.max(body.widthMm, body.heightMm)).toBeLessThanOrEqual(60.01);
  });

  it("bakes shape and contour with margin metadata", () => {
    const w = 64;
    const h = 40;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      rgba[o] = 20;
      rgba[o + 1] = 90;
      rgba[o + 2] = 180;
      rgba[o + 3] = 255;
    }
    for (const shape of ["shape", "contour"] as const) {
      const baked = bakeKeychainPlatePng({
        rgba,
        width: w,
        height: h,
        shape,
        cornerRoundness: shape === "shape" ? 1 : 0.35,
        holePlacement: "top",
        outSizePx: 256,
      });
      expect(baked.marginMm).toBeGreaterThanOrEqual(MANUFACTURING_TOLERANCE_MM);
      expect(baked.png.byteLength).toBeGreaterThan(100);
    }
  });
});
