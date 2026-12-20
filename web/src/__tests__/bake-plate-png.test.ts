import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";

function solidLogo(w = 64, h = 48, hex = [30, 80, 160] as const) {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgba[o] = hex[0];
    rgba[o + 1] = hex[1];
    rgba[o + 2] = hex[2];
    rgba[o + 3] = 255;
  }
  return { rgba, width: w, height: h };
}

describe("bakeKeychainPlatePng", () => {
  it(
    "bakes contour plate with transparent hole for each loop side",
    () => {
      const logo = solidLogo();
      for (const side of ["top", "left", "right", "bottom"] as const) {
        const baked = bakeKeychainPlatePng({
          ...logo,
          shape: "contour",
          holePlacement: side,
          outSizePx: 256,
        });
        expect(baked.holePlacement).toBe(side);
        expect(baked.png.byteLength).toBeGreaterThan(100);
        const decoded = PNG.sync.read(baked.png);
        let opaque = 0;
        let clear = 0;
        for (let i = 0; i < decoded.width * decoded.height; i++) {
          const a = decoded.data[i * 4 + 3] ?? 0;
          if (a > 200) opaque++;
          else clear++;
        }
        expect(opaque, `opaque/${side}`).toBeGreaterThan(100);
        expect(clear, `clear/${side}`).toBeGreaterThan(100);
      }
    },
    20_000,
  );

  it("bakes shape mode with roundness", () => {
    const logo = solidLogo(80, 40);
    const baked = bakeKeychainPlatePng({
      ...logo,
      shape: "shape",
      cornerRoundness: 0.8,
      holePlacement: "left",
      outSizePx: 256,
    });
    expect(baked.shape).toBe("shape");
    expect(baked.cornerRoundness).toBe(0.8);
    expect(baked.holePlacement).toBe("left");
  });

  it("keeps outside and loop hole fully transparent (PNG alpha)", () => {
    const logo = solidLogo(64, 64);
    const baked = bakeKeychainPlatePng({
      ...logo,
      shape: "shape",
      cornerRoundness: 0,
      holePlacement: "top",
      outSizePx: 320,
    });
    const decoded = PNG.sync.read(baked.png);
    // Corners of the raster are outside the plate → alpha 0
    const cornerA = decoded.data[3] ?? 255;
    expect(cornerA).toBe(0);
    // Must have both opaque plate/logo pixels and clear cutout pixels
    let opaque = 0;
    let clear = 0;
    for (let i = 0; i < decoded.width * decoded.height; i++) {
      const a = decoded.data[i * 4 + 3] ?? 0;
      if (a > 200) opaque++;
      else clear++;
    }
    expect(opaque).toBeGreaterThan(500);
    expect(clear).toBeGreaterThan(500);
    // Sample near top-center of image — should hit transparent hole or outside
    const midX = Math.floor(decoded.width / 2);
    let holeClear = false;
    for (let y = 0; y < Math.floor(decoded.height * 0.35); y++) {
      const a = decoded.data[(y * decoded.width + midX) * 4 + 3] ?? 255;
      if (a < 16) {
        holeClear = true;
        break;
      }
    }
    expect(holeClear).toBe(true);
  });

  it("sizes a sharp corner plate from a non-square logo", () => {
    const logo = solidLogo(120, 40);
    const baked = bakeKeychainPlatePng({
      ...logo,
      shape: "shape",
      cornerRoundness: 0,
      holePlacement: "top",
      outSizePx: 256,
    });
    expect(baked.widthMm).toBeGreaterThan(baked.heightMm);
    expect(baked.widthMm / baked.heightMm).toBeGreaterThan(1.4);
    const decoded = PNG.sync.read(baked.png);
    expect(decoded.width).toBeGreaterThan(decoded.height);
    const rounded = bakeKeychainPlatePng({
      ...logo,
      shape: "shape",
      cornerRoundness: 0.45,
      holePlacement: "top",
      outSizePx: 256,
    });
    expect(rounded.widthMm).toBeGreaterThan(rounded.heightMm);
    const contour = bakeKeychainPlatePng({
      ...logo,
      shape: "contour",
      holePlacement: "top",
      outSizePx: 256,
    });
    expect(contour.widthMm).toBeGreaterThan(contour.heightMm);
  });

  it("paints a chosen border color on the plate margin", () => {
    const logo = solidLogo(64, 64, [26, 26, 26]);
    const baked = bakeKeychainPlatePng({
      ...logo,
      shape: "shape",
      cornerRoundness: 0,
      holePlacement: "bottom",
      outSizePx: 256,
      backingColor: { r: 26, g: 26, b: 26 },
      borderColor: { r: 220, g: 38, b: 38 },
    });
    const decoded = PNG.sync.read(baked.png);
    let redRim = 0;
    for (let i = 0; i < decoded.width * decoded.height; i++) {
      const o = i * 4;
      if ((decoded.data[o + 3] ?? 0) < 200) continue;
      if (
        decoded.data[o] === 220 &&
        decoded.data[o + 1] === 38 &&
        decoded.data[o + 2] === 38
      ) {
        redRim += 1;
      }
    }
    expect(redRim).toBeGreaterThan(20);
  });
});
