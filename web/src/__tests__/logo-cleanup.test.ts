import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { cleanUploadedLogo } from "@/lib/image-pipeline/clean-uploaded-logo";
import {
  logoNeedsSimplification,
  looksLikePhotoOrGradient,
} from "@/lib/image-pipeline/flatten-logo";
import { removeUploadedLogoBackground } from "@/lib/image-pipeline/background-mask";
import { removeTrademarkMarks } from "@/lib/image-pipeline/trademark-marks";
import { wrapManufacturablePrompt } from "@/lib/ai/prompt-wrap";
import { composeStudioInstructions } from "@/lib/studio/customer-flow";

function loadPng(rel: string): { rgba: Uint8Array; width: number; height: number } {
  const png = PNG.sync.read(readFileSync(join(__dirname, rel)));
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
  };
}

function blank(
  width: number,
  height: number,
  color: { r: number; g: number; b: number; a?: number },
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    rgba[o] = color.r;
    rgba[o + 1] = color.g;
    rgba[o + 2] = color.b;
    rgba[o + 3] = color.a ?? 255;
  }
  return rgba;
}

function paintRect(
  rgba: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: { r: number; g: number; b: number },
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * width + x) * 4;
      rgba[o] = color.r;
      rgba[o + 1] = color.g;
      rgba[o + 2] = color.b;
      rgba[o + 3] = 255;
    }
  }
}

function paintRing(
  rgba: Uint8Array,
  width: number,
  cx: number,
  cy: number,
  radius: number,
  color: { r: number; g: number; b: number },
) {
  const outer = radius * radius;
  const inner = Math.max(1, radius - 2) * Math.max(1, radius - 2);
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d > outer || d < inner) continue;
      const o = (y * width + x) * 4;
      rgba[o] = color.r;
      rgba[o + 1] = color.g;
      rgba[o + 2] = color.b;
      rgba[o + 3] = 255;
    }
  }
  // Tiny interior mark so the ring reads as ® / © rather than a plain O.
  paintRect(rgba, width, cx - 1, cy - 2, cx + 2, cy + 3, color);
}

function countOpaque(
  rgba: Uint8Array,
  match?: (r: number, g: number, b: number) => boolean,
): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 32) continue;
    if (!match || match(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0)) n++;
  }
  return n;
}

describe("uploaded logo cleanup", () => {
  it("detects a mild gradient that stays under the old 120-bucket cutoff", () => {
    const width = 320;
    const height = 200;
    const rgba = blank(width, height, { r: 0, g: 0, b: 0, a: 0 });
    for (let y = 20; y < 180; y++) {
      for (let x = 20; x < 300; x++) {
        const t = (x - 20) / 279;
        const o = (y * width + x) * 4;
        rgba[o] = Math.round(30 + t * 180);
        rgba[o + 1] = Math.round(40 + t * 20);
        rgba[o + 2] = Math.round(180 - t * 140);
        rgba[o + 3] = 255;
      }
    }
    expect(looksLikePhotoOrGradient(rgba, width, height)).toBe(true);
    expect(logoNeedsSimplification(rgba, width, height)).toBe(true);
    const cleaned = cleanUploadedLogo(rgba, width, height);
    expect(cleaned.simplified).toBe(true);
    expect(cleaned.uniqueAfter).toBeLessThan(cleaned.uniqueBefore);
    expect(cleaned.uniqueAfter).toBeLessThanOrEqual(4);
    const sample = (x: number, y: number) => {
      const o = (y * width + x) * 4;
      return {
        r: cleaned.rgba[o] ?? 0,
        g: cleaned.rgba[o + 1] ?? 0,
        b: cleaned.rgba[o + 2] ?? 0,
      };
    };
    const left = sample(40, 100);
    const mid = sample(160, 100);
    const right = sample(280, 100);
    const dist = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
    expect(dist(left, right)).toBeGreaterThan(40);
    let solid = 0;
    let checked = 0;
    for (let y = 30; y < 170; y++) {
      for (let x = 30; x < 290; x++) {
        const here = sample(x, y);
        const next = sample(x + 1, y);
        checked++;
        if (dist(here, next) === 0) solid++;
      }
    }
    expect(solid / checked).toBeGreaterThan(0.96);
    expect(mid.r + mid.g + mid.b).toBeGreaterThan(0);
  });

  it("leaves a flat logo unsimplified", () => {
    const logo = loadPng("fixtures/logos/baymont-input.png");
    expect(looksLikePhotoOrGradient(logo.rgba, logo.width, logo.height)).toBe(
      false,
    );
  });

  it("removes a light logo background and keeps the graphic", () => {
    const logo = loadPng("fixtures/logos/exxonmobil-real.png");
    const beforeCorners = logo.rgba[3] ?? 0;
    expect(beforeCorners).toBeGreaterThan(200);
    const cleaned = cleanUploadedLogo(logo.rgba, logo.width, logo.height);
    expect(cleaned.backgroundRemoved).toBe(true);
    expect(cleaned.rgba[3]).toBe(0);
    const red = countOpaque(
      cleaned.rgba,
      (r, g, b) => r > 150 && g < 80 && b < 90,
    );
    expect(red).toBeGreaterThan(200);
  });

  it("clears a dark uploaded background through the full cleanup path", () => {
    const logo = loadPng("fixtures/logos/regression/07-white-on-dark.png");
    const cleaned = cleanUploadedLogo(logo.rgba, logo.width, logo.height);
    expect(cleaned.backgroundRemoved).toBe(true);
    expect(cleaned.rgba[3]).toBe(0);
    const white = countOpaque(
      cleaned.rgba,
      (r, g, b) => r > 220 && g > 220 && b > 220,
    );
    expect(white).toBeGreaterThan(200);
  });

  it("removes a dark logo background around white lettering", () => {
    const logo = loadPng("fixtures/logos/regression/07-white-on-dark.png");
    const result = removeUploadedLogoBackground(
      logo.rgba,
      logo.width,
      logo.height,
    );
    expect(result.ambiguous).toBe(false);
    expect(result.rgba[3]).toBe(0);
    const white = countOpaque(
      result.rgba,
      (r, g, b) => r > 220 && g > 220 && b > 220,
    );
    expect(white).toBeGreaterThan(200);
  });

  it("deletes a drawn registered mark and keeps the word", () => {
    const width = 240;
    const height = 80;
    const rgba = blank(width, height, { r: 0, g: 0, b: 0, a: 0 });
    const ink = { r: 20, g: 20, b: 20 };
    paintRect(rgba, width, 20, 24, 70, 64, ink);
    paintRect(rgba, width, 82, 24, 132, 64, ink);
    paintRect(rgba, width, 144, 24, 194, 64, ink);
    paintRing(rgba, width, 214, 22, 8, ink);
    const beforeMark = countOpaque(rgba);
    const result = removeTrademarkMarks(rgba, width, height);
    expect(result.removed).toBe(true);
    expect(countOpaque(result.rgba)).toBeLessThan(beforeMark);
    expect(countOpaque(result.rgba)).toBeGreaterThan(beforeMark * 0.7);
    const wordStillThere = countOpaque(result.rgba);
    expect(wordStillThere).toBeGreaterThan(2000);
    // Ring pixels should be gone.
    const ring = (14 * width + 214) * 4;
    expect(result.rgba[ring + 3]).toBe(0);
  });

  it("does not delete Baymont window panes as trademark marks", () => {
    const logo = loadPng("fixtures/logos/baymont-input.png");
    const result = removeTrademarkMarks(logo.rgba, logo.width, logo.height);
    expect(result.removed).toBe(false);
    const yellow = countOpaque(
      result.rgba,
      (r, g, b) => r > 180 && g > 160 && b < 80,
    );
    expect(yellow).toBeGreaterThan(20);
  });

  it("asks the AI to drop upload backgrounds and trademark marks", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "keep this logo",
      style: "Clean logo",
      hasSourceImage: true,
    });
    expect(wrapped).toMatch(/Remove the uploaded logo background/i);
    expect(wrapped).toMatch(/trademark/i);
    const instructions = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "contour",
      backgroundName: "Black",
      backgroundHex: "#1A1A1A",
    });
    expect(instructions).toMatch(/Remove any remaining background/i);
    expect(instructions).toMatch(/trademark/i);
  });
});

describe("customer download lock", () => {
  it("keeps download controls on admin pages and off customer pages", () => {
    const designs = readFileSync(
      join(__dirname, "../components/account/designs-client.tsx"),
      "utf8",
    );
    const studio = readFileSync(
      join(__dirname, "../components/studio/studio-client.tsx"),
      "utf8",
    );
    const configure = readFileSync(
      join(__dirname, "../components/configure/configure-client.tsx"),
      "utf8",
    );
    const cart = readFileSync(
      join(__dirname, "../components/cart/cart-client.tsx"),
      "utf8",
    );
    const admin = readFileSync(
      join(__dirname, "../components/admin/order-detail-client.tsx"),
      "utf8",
    );
    for (const source of [designs, studio, configure, cart]) {
      expect(source).not.toMatch(/Download image/);
      expect(source).not.toMatch(/<a[^>]+download/i);
      expect(source).toMatch(/ProtectedArtwork/);
    }
    expect(admin).toMatch(/Download design image/);
    expect(admin).toMatch(/Download artwork/);
    const preview = readFileSync(
      join(__dirname, "../components/studio/logo-color-preview.tsx"),
      "utf8",
    );
    expect(preview).toMatch(/linear-gradient\(45deg, #3a3a3a 25%/);
    expect(studio).not.toMatch(/flattenLogoOntoContrast\(\s*logoRgba/);
  });
});
