import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import { assessArtworkQuality } from "@/lib/image-pipeline/quality-gate";
import {
  logoNeedsSimplification,
  simplifyUploadedLogoIfNeeded,
} from "@/lib/image-pipeline/flatten-logo";
import { analyzeLogoElements, detectLogoColors } from "@/lib/studio/logo-colors";
import { snapHexToInventory } from "@/config/filament-inventory";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { runStudioGeneration } from "@/lib/studio/generate-service";
import { __resetMemoryUsageForTests } from "@/lib/studio/rate-limit";

function loadPng(rel: string): { rgba: Uint8Array; width: number; height: number } {
  const png = PNG.sync.read(readFileSync(join(__dirname, rel)));
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
  };
}

function pngBytes(rel: string): Uint8Array {
  return new Uint8Array(readFileSync(join(__dirname, rel)));
}

function countOpaque(
  rgba: Uint8Array,
  match: (r: number, g: number, b: number) => boolean,
): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 32) continue;
    if (match(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0)) n++;
  }
  return n;
}

function withJpegNoise(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if ((out[o + 3] ?? 0) < 32) continue;
      const n = ((x * 13 + y * 7) % 64) - 8;
      const m = ((x * 5 + y * 11) % 48) - 6;
      out[o] = Math.max(0, Math.min(255, (out[o] ?? 0) + n));
      out[o + 1] = Math.max(0, Math.min(255, (out[o + 1] ?? 0) + m));
      out[o + 2] = Math.max(0, Math.min(255, (out[o + 2] ?? 0) + n - m));
    }
  }
  return out;
}

describe("photo and gradient logo simplification", () => {
  it("leaves a normal flat logo unchanged", () => {
    const logo = loadPng("fixtures/logos/baymont-input.png");
    expect(logoNeedsSimplification(logo.rgba, logo.width, logo.height)).toBe(
      false,
    );
    const result = simplifyUploadedLogoIfNeeded(
      logo.rgba,
      logo.width,
      logo.height,
    );
    expect(result.simplified).toBe(false);
    expect(result.rgba).toBe(logo.rgba);
  });

  it("simplifies the gradient fixture that the quality gate rejects", () => {
    const logo = loadPng("fixtures/logos/regression/04-gradient-photo.png");
    const before = assessArtworkQuality({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      targetWidthMm: 40,
    });
    expect(before.outcome).toBe("reject");
    expect(before.reasons.some((r) => r.code === "photo_like")).toBe(true);

    const result = simplifyUploadedLogoIfNeeded(
      logo.rgba,
      logo.width,
      logo.height,
    );
    expect(result.simplified).toBe(true);
    expect(result.uniqueAfter).toBeLessThanOrEqual(16);
    const after = assessArtworkQuality({
      rgba: result.rgba,
      width: logo.width,
      height: logo.height,
      targetWidthMm: 40,
    });
    expect(after.reasons.some((r) => r.code === "photo_like")).toBe(false);
    expect(after.outcome).not.toBe("reject");
  });

  it("keeps JPEG logo words and the colored bar after simplification", () => {
    const logo = loadPng("fixtures/logos/regression/05-lowres-jpeg.png");
    expect(logoNeedsSimplification(logo.rgba, logo.width, logo.height)).toBe(
      true,
    );
    const result = simplifyUploadedLogoIfNeeded(
      logo.rgba,
      logo.width,
      logo.height,
    );
    expect(result.simplified).toBe(true);
    const blue = countOpaque(
      result.rgba,
      (r, g, b) => b > r + 20 && b > g,
    );
    let letterHoles = 0;
    for (let y = 70; y < 130; y++) {
      for (let x = 70; x < 330; x++) {
        const o = (y * logo.width + x) * 4;
        if ((result.rgba[o + 3] ?? 0) < 32) letterHoles++;
      }
    }
    expect(blue).toBeGreaterThan(200);
    expect(letterHoles).toBeGreaterThan(200);
    const after = assessArtworkQuality({
      rgba: result.rgba,
      width: logo.width,
      height: logo.height,
      targetWidthMm: 40,
    });
    expect(after.reasons.some((r) => r.code === "photo_like")).toBe(false);
  });

  it("keeps graphic and words on a noisy photo-like badge", () => {
    const width = 320;
    const height = 320;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        rgba[o] = 245;
        rgba[o + 1] = 245;
        rgba[o + 2] = 240;
        rgba[o + 3] = 255;
        const dx = x - 160;
        const dy = y - 130;
        if (dx * dx + dy * dy < 70 * 70) {
          rgba[o] = 200;
          rgba[o + 1] = 30;
          rgba[o + 2] = 30;
        }
        // Word band under the graphic
        if (y >= 230 && y <= 258 && x >= 70 && x <= 250) {
          rgba[o] = 12;
          rgba[o + 1] = 12;
          rgba[o + 2] = 12;
        }
      }
    }
    const noisy = withJpegNoise(rgba, width, height);
    expect(logoNeedsSimplification(noisy, width, height)).toBe(true);
    const result = simplifyUploadedLogoIfNeeded(noisy, width, height);
    expect(result.simplified).toBe(true);
    const red = countOpaque(
      result.rgba,
      (r, g, b) => r > 140 && g < 90 && b < 90,
    );
    const ink = countOpaque(
      result.rgba,
      (r, g, b) => r < 70 && g < 70 && b < 70,
    );
    expect(red).toBeGreaterThan(2000);
    expect(ink).toBeGreaterThan(400);
  });

  it("keeps navy distinct from gray after simplification", () => {
    const width = 320;
    const height = 320;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        rgba[o + 3] = 255;
        if (x < 160) {
          rgba[o] = 27;
          rgba[o + 1] = 42;
          rgba[o + 2] = 74;
        } else {
          rgba[o] = 107;
          rgba[o + 1] = 114;
          rgba[o + 2] = 128;
        }
      }
    }
    const noisy = withJpegNoise(rgba, width, height);
    const result = simplifyUploadedLogoIfNeeded(noisy, width, height);
    expect(result.simplified).toBe(true);
    const colors = detectLogoColors(result.rgba, width, height);
    const snapped = [
      ...new Set(
        colors.map((color) =>
          snapHexToInventory(color.hex, DEFAULT_FILAMENT_INVENTORY),
        ),
      ),
    ];
    expect(snapped).toContain("#1B2A4A");
    expect(snapped).toContain("#6B7280");
  });

  it("lets generation continue after a photo/gradient upload", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");
    __resetMemoryUsageForTests();
    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000099",
      prompt: "keep this uploaded mark",
      style: "Clean logo",
      sourceBytes: pngBytes("fixtures/logos/regression/04-gradient-photo.png"),
      sourceMime: "image/png",
      sourceFilename: "gradient.png",
      plainLogo: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect(result.message).not.toMatch(/photo or gradient/i);
      return;
    }
    expect(result.warnings.some((w) => w.code === "logo_simplified")).toBe(true);
    vi.unstubAllEnvs();
  });

  it("lets a simplified photo badge continue instead of rejecting contrast", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");
    __resetMemoryUsageForTests();
    const photo = readFileSync(
      join(__dirname, "../../public/dev-fixtures/exxon-badge-photo.png"),
    );
    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000098",
      prompt: "keep this uploaded mark",
      style: "Clean logo",
      sourceBytes: new Uint8Array(photo),
      sourceMime: "image/png",
      sourceFilename: "badge.png",
      plainLogo: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect(result.message).not.toMatch(/photo or gradient/i);
      expect(result.message).not.toMatch(/contrast enough/i);
    }
    vi.unstubAllEnvs();
  });

  it("still analyzes simplified logos as clickable elements", () => {
    const logo = loadPng("fixtures/logos/regression/05-lowres-jpeg.png");
    const result = simplifyUploadedLogoIfNeeded(
      logo.rgba,
      logo.width,
      logo.height,
    );
    const analysis = analyzeLogoElements(
      result.rgba,
      logo.width,
      logo.height,
    );
    expect(analysis.elements.length).toBeGreaterThan(0);
  });
});
