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

    const sample = (rgba: Uint8Array, x: number, y: number) => {
      const o = (y * logo.width + x) * 4;
      return {
        r: rgba[o] ?? 0,
        g: rgba[o + 1] ?? 0,
        b: rgba[o + 2] ?? 0,
        a: rgba[o + 3] ?? 0,
      };
    };
    const dist = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

    const qx = Math.floor(logo.width * 0.25);
    const qy = Math.floor(logo.height * 0.25);
    const tx = Math.floor(logo.width * 0.75);
    const ty = Math.floor(logo.height * 0.75);
    const origTl = sample(logo.rgba, qx, qy);
    const origTr = sample(logo.rgba, tx, qy);
    const origBl = sample(logo.rgba, qx, ty);
    const origBr = sample(logo.rgba, tx, ty);
    const flatTl = sample(result.rgba, qx, qy);
    const flatTr = sample(result.rgba, tx, qy);
    const flatBl = sample(result.rgba, qx, ty);
    const flatBr = sample(result.rgba, tx, ty);

    // Circle silhouette and transparent corners stay.
    expect(sample(result.rgba, 8, 8).a).toBeLessThan(32);
    expect(sample(result.rgba, logo.width - 9, 8).a).toBeLessThan(32);
    expect(sample(result.rgba, 8, logo.height - 9).a).toBeLessThan(32);
    expect(flatTl.a).toBeGreaterThanOrEqual(32);
    expect(flatTr.a).toBeGreaterThanOrEqual(32);
    expect(flatBl.a).toBeGreaterThanOrEqual(32);
    expect(flatBr.a).toBeGreaterThanOrEqual(32);

    // Original rainbow layout stays: blue-left, pink-right, green-bottom.
    // Vertical channel bands would make top-left and bottom-left the same.
    expect(flatTl.b).toBeGreaterThan(flatTl.r);
    expect(flatTr.r).toBeGreaterThan(flatTl.r + 20);
    expect(flatBl.g).toBeGreaterThan(flatTl.g + 20);
    expect(flatBr.r + flatBr.g).toBeGreaterThan(flatTl.r + flatTl.g);
    expect(dist(flatTl, flatBl)).toBeGreaterThan(40);
    expect(dist(flatTl, flatTr)).toBeGreaterThan(40);
    expect(dist(flatTl, origTl)).toBeLessThan(80);
    expect(dist(flatTr, origTr)).toBeLessThan(80);
    expect(dist(flatBl, origBl)).toBeLessThan(80);
    expect(dist(flatBr, origBr)).toBeLessThan(80);

    const chroma = (c: { r: number; g: number; b: number }) =>
      Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
    const center = sample(
      result.rgba,
      Math.floor(logo.width / 2),
      Math.floor(logo.height / 2),
    );
    // The middle of the rainbow must stay a solid original region color,
    // not a muddy gray average of the surrounding hues.
    expect(chroma(center)).toBeGreaterThan(40);
    expect(dist(center, { r: 130, g: 131, b: 119 })).toBeGreaterThan(40);

    let mixed = 0;
    let muddy = 0;
    for (let y = 1; y < logo.height - 1; y++) {
      for (let x = 1; x < logo.width - 1; x++) {
        const here = sample(result.rgba, x, y);
        if (here.a < 32) continue;
        if (chroma(here) < 28) muddy++;
        const neighbors = new Set<string>();
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const next = sample(result.rgba, x + dx, y + dy);
          if (next.a < 32) continue;
          neighbors.add(`${next.r},${next.g},${next.b}`);
        }
        if (neighbors.size >= 3) mixed++;
      }
    }
    expect(muddy).toBe(0);
    expect(mixed).toBeLessThan(40);

    const analysis = analyzeLogoElements(
      result.rgba,
      logo.width,
      logo.height,
    );
    expect(analysis.detectedCount).toBeGreaterThan(4);
    expect(analysis.elements.length).toBeGreaterThan(4);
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
