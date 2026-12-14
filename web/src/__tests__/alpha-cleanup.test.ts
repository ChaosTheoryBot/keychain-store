import { describe, expect, it } from "vitest";
import {
  defringeAlphaHalos,
  prepareManufacturableArtwork,
} from "@/lib/image-pipeline/simplify";

describe("alpha cleanup", () => {
  it("drops soft light halos next to clear pixels", () => {
    const w = 8;
    const h = 8;
    const rgba = new Uint8Array(w * h * 4);
    // Center solid blue subject
    for (let y = 2; y < 6; y++) {
      for (let x = 2; x < 6; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 20;
        rgba[i + 1] = 80;
        rgba[i + 2] = 200;
        rgba[i + 3] = 255;
      }
    }
    // Soft white halo around subject
    for (let y = 1; y < 7; y++) {
      for (let x = 1; x < 7; x++) {
        const i = (y * w + x) * 4;
        if ((rgba[i + 3] ?? 0) > 0) continue;
        rgba[i] = 240;
        rgba[i + 1] = 240;
        rgba[i + 2] = 240;
        rgba[i + 3] = 120;
      }
    }
    const cleaned = defringeAlphaHalos(rgba, w, h);
    // Halo ring should be cleared
    expect(cleaned[(1 * w + 1) * 4 + 3]).toBe(0);
    // Solid subject stays
    expect(cleaned[(3 * w + 3) * 4 + 3]).toBe(255);
  });

  it("prepareManufacturableArtwork clears light corner backgrounds", () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      rgba[o] = 230;
      rgba[o + 1] = 230;
      rgba[o + 2] = 230;
      rgba[o + 3] = 255;
    }
    for (let y = 8; y < 24; y++) {
      for (let x = 8; x < 24; x++) {
        const o = (y * w + x) * 4;
        rgba[o] = 200;
        rgba[o + 1] = 40;
        rgba[o + 2] = 40;
        rgba[o + 3] = 255;
      }
    }
    const art = prepareManufacturableArtwork({ rgba, width: w, height: h });
    expect(art.backgroundRemoved).toBe(true);
    expect(art.rgba[3]).toBe(0); // corner transparent
    expect(art.rgba[(16 * w + 16) * 4 + 3]).toBe(255);
  });
});
