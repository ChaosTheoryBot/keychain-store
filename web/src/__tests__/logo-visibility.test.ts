import { describe, expect, it } from "vitest";
import {
  contrastBackdropForLogo,
  flattenLogoOntoContrast,
} from "@/lib/studio/logo-visibility";

function logoWithBlackWord(): { rgba: Uint8Array; width: number; height: number } {
  const width = 20;
  const height = 16;
  const rgba = new Uint8Array(width * height * 4);
  // Blue graphic near the top, black lettering below, transparent elsewhere.
  for (let y = 2; y < 7; y++) {
    for (let x = 6; x < 14; x++) {
      const o = (y * width + x) * 4;
      rgba[o] = 35;
      rgba[o + 1] = 90;
      rgba[o + 2] = 180;
      rgba[o + 3] = 255;
    }
  }
  for (let y = 10; y < 13; y++) {
    for (let x = 3; x < 17; x++) {
      const o = (y * width + x) * 4;
      rgba[o + 3] = 255;
    }
  }
  return { rgba, width, height };
}

describe("logo visibility for generation", () => {
  it("puts black lettering on a light plate so the words stay visible", () => {
    const logo = logoWithBlackWord();
    expect(contrastBackdropForLogo(logo.rgba, logo.width, logo.height)).toEqual({
      r: 245,
      g: 245,
      b: 240,
    });
    const flat = flattenLogoOntoContrast(logo.rgba, logo.width, logo.height);
    const letter = (11 * logo.width + 4) * 4;
    const clear = 0;
    expect(flat[letter]).toBe(0);
    expect(flat[letter + 3]).toBe(255);
    expect(flat[clear]).toBe(245);
    expect(flat[clear + 3]).toBe(255);
  });

  it("keeps transparent light lettering readable after a flatten drops dark specks", () => {
    const width = 40;
    const height = 20;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 4; y < 16; y++) {
      for (let x = 4; x < 36; x++) {
        const o = (y * width + x) * 4;
        rgba[o] = 0;
        rgba[o + 1] = 92;
        rgba[o + 2] = 174;
        rgba[o + 3] = 255;
      }
    }
    // Light fringe on the bar, letter holes stay transparent.
    rgba[(4 * width + 4) * 4] = 255;
    rgba[(4 * width + 4) * 4 + 1] = 250;
    rgba[(4 * width + 4) * 4 + 2] = 230;
    for (let y = 8; y < 12; y++) {
      for (let x = 16; x < 24; x++) {
        rgba[(y * width + x) * 4 + 3] = 0;
      }
    }
    expect(contrastBackdropForLogo(rgba, width, height)).toEqual({
      r: 245,
      g: 245,
      b: 240,
    });
  });
});
