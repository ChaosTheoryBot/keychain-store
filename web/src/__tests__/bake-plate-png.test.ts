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
  it("bakes contour plate with transparent hole for each loop side", () => {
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
  });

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
});
