import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import {
  BODY_BEVEL_THICKNESS_FRAC,
  frontFaceZ,
} from "@/components/preview/keychain-mesh";

/**
 * Red disc + white lettering — reproduces the ExxonMobil-style failure mode
 * where the 3D preview showed a solid red extrusion with no white text.
 */
function paintExxonLikeBadge(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.42;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r * r) {
        rgba[i + 3] = 0;
        continue;
      }
      // Red body
      rgba[i] = 220;
      rgba[i + 1] = 38;
      rgba[i + 2] = 38;
      rgba[i + 3] = 255;
    }
  }
  // White "EXXONMOBIL"-like lettering band (must survive quantization)
  const paintWhite = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r * r) continue;
        const i = (y * w + x) * 4;
        rgba[i] = 245;
        rgba[i + 1] = 245;
        rgba[i + 2] = 240;
        rgba[i + 3] = 255;
      }
    }
  };
  paintWhite(Math.floor(w * 0.22), Math.floor(h * 0.42), Math.floor(w * 0.78), Math.floor(h * 0.52));
  paintWhite(Math.floor(w * 0.28), Math.floor(h * 0.55), Math.floor(w * 0.72), Math.floor(h * 0.62));
  return rgba;
}

describe("multicolor artwork in preview / conversion", () => {
  it("keeps white lettering as a distinct inventory color (≥2 regions)", () => {
    const w = 160;
    const h = 160;
    const rgba = paintExxonLikeBadge(w, h);
    const art = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      removeBackground: true,
    });

    expect(art.colors.length).toBeGreaterThanOrEqual(2);
    const hasLight = art.colors.some((c) => {
      const n = Number.parseInt(c.hex.slice(1), 16);
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      return (r + g + b) / 3 >= 200;
    });
    expect(hasLight).toBe(true);

    const out = PNG.sync.read(art.png);
    let whitePx = 0;
    let redPx = 0;
    for (let i = 0; i < out.width * out.height; i++) {
      const o = i * 4;
      if (out.data[o + 3]! < 32) continue;
      const r = out.data[o]!;
      const g = out.data[o + 1]!;
      const b = out.data[o + 2]!;
      const lum = (r + g + b) / 3;
      if (lum >= 200) whitePx++;
      if (r > 150 && g < 80 && b < 80) redPx++;
    }
    expect(redPx).toBeGreaterThan(500);
    expect(whitePx).toBeGreaterThan(80);
  });

  it("places artwork in front of the beveled body front face", () => {
    const t = 4 * 0.01; // 4 mm → scene units
    const front = frontFaceZ(t);
    const oldBuggyZ = t / 2 + 0.0015;
    // Regress the live Exxon bug: plane at t/2 sat inside the bevel.
    expect(front).toBeGreaterThan(oldBuggyZ);
    expect(BODY_BEVEL_THICKNESS_FRAC).toBeGreaterThan(0);
    expect(front).toBeCloseTo(t / 2 + t * BODY_BEVEL_THICKNESS_FRAC, 6);
  });
});
