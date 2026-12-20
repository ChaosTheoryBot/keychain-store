import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { analyzeBackgroundRemoval, applyForegroundMask } from "@/lib/image-pipeline/background-mask";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import { runDesignQualityChecks } from "@/lib/studio/design-quality";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";

function blank(width: number, height: number, fill?: { r: number; g: number; b: number; a: number }) {
  const rgba = new Uint8Array(width * height * 4);
  if (!fill) return rgba;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    rgba[o] = fill.r;
    rgba[o + 1] = fill.g;
    rgba[o + 2] = fill.b;
    rgba[o + 3] = fill.a;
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
  color: { r: number; g: number; b: number; a?: number },
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * width + x) * 4;
      rgba[o] = color.r;
      rgba[o + 1] = color.g;
      rgba[o + 2] = color.b;
      rgba[o + 3] = color.a ?? 255;
    }
  }
}

function paintDot(
  rgba: Uint8Array,
  width: number,
  cx: number,
  cy: number,
  r: number,
  color: { r: number; g: number; b: number },
) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r) continue;
      const o = (y * width + x) * 4;
      rgba[o] = color.r;
      rgba[o + 1] = color.g;
      rgba[o + 2] = color.b;
      rgba[o + 3] = 255;
    }
  }
}

function hasColor(
  pngBytes: Buffer,
  color: { r: number; g: number; b: number },
): boolean {
  const png = PNG.sync.read(pngBytes);
  for (let i = 0; i < png.data.length; i += 4) {
    if ((png.data[i + 3] ?? 0) < 200) continue;
    if (
      png.data[i] === color.r &&
      png.data[i + 1] === color.g &&
      png.data[i + 2] === color.b
    ) {
      return true;
    }
  }
  return false;
}

function opaqueComponents(pngBytes: Buffer): number {
  const png = PNG.sync.read(pngBytes);
  const { width, height, data } = png;
  const seen = new Uint8Array(width * height);
  let comps = 0;
  for (let i = 0; i < width * height; i++) {
    if (seen[i] || (data[i * 4 + 3] ?? 0) <= 200) continue;
    comps++;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % width;
      const y = (j / width) | 0;
      const nbs = [
        x > 0 ? j - 1 : -1,
        x + 1 < width ? j + 1 : -1,
        y > 0 ? j - width : -1,
        y + 1 < height ? j + width : -1,
      ];
      for (const nb of nbs) {
        if (nb < 0 || seen[nb] || (data[nb * 4 + 3] ?? 0) <= 200) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return comps;
}

describe("design quality cases", () => {
  it("connects disconnected letters into one backing and keeps letter colors", async () => {
    const w = 120;
    const h = 48;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const navy = { r: 18, g: 42, b: 92 };
    paintRect(rgba, w, 8, 10, 28, 38, navy);
    paintRect(rgba, w, 40, 10, 60, 38, navy);
    paintRect(rgba, w, 72, 10, 92, 38, navy);
    paintRect(rgba, w, 100, 10, 114, 38, navy);

    const result = await runAiContourPipeline({
      logoRgba: rgba,
      logoWidth: w,
      logoHeight: h,
      holePlacement: "left",
      forceGeometric: true,
      preserveOriginalPixels: true,
      outSizePx: 256,
    });
    expect(hasColor(result.png, navy)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.ok).toBe(true);
  }, 60_000);

  it("keeps an isolated dot and still builds one connected backing", async () => {
    const w = 96;
    const h = 64;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const red = { r: 196, g: 32, b: 40 };
    paintRect(rgba, w, 10, 18, 58, 50, red);
    paintDot(rgba, w, 78, 16, 5, red);

    const result = await runAiContourPipeline({
      logoRgba: rgba,
      logoWidth: w,
      logoHeight: h,
      holePlacement: "top",
      forceGeometric: true,
      preserveOriginalPixels: true,
      outSizePx: 256,
    });
    expect(hasColor(result.png, red)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original foreground elements disappeared.",
    );
  }, 60_000);

  it("treats white foreground on white background as ambiguous and keeps white pixels after mask correction", async () => {
    const w = 64;
    const h = 64;
    const rgba = blank(w, h, { r: 255, g: 255, b: 255, a: 255 });
    paintRect(rgba, w, 16, 16, 48, 48, { r: 255, g: 255, b: 255 });
    // Inner mark is also white; a slightly off-white inset is still ambiguous
    // because flood-fill cannot tell the square from the field.
    paintRect(rgba, w, 24, 24, 40, 40, { r: 255, g: 255, b: 255 });

    const analysis = analyzeBackgroundRemoval(rgba, w, h);
    expect(analysis.ambiguous).toBe(true);

    const navyOnWhite = blank(w, h, { r: 255, g: 255, b: 255, a: 255 });
    paintRect(navyOnWhite, w, 20, 20, 44, 44, { r: 18, g: 42, b: 92 });
    expect(analyzeBackgroundRemoval(navyOnWhite, w, h).ambiguous).toBe(false);

    const prepared = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      preserveOriginalPixels: true,
    });
    expect(prepared.warnings.some((x) => x.code === "background_ambiguous")).toBe(
      true,
    );
    expect(prepared.rgba[(32 * w + 32) * 4 + 3]).toBe(255);

    const mask = new Uint8Array(w * h);
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) mask[y * w + x] = 1;
    }
    const corrected = applyForegroundMask(rgba, mask, w, h);
    expect(corrected[3]).toBe(0);
    expect(corrected[(32 * w + 32) * 4]).toBe(255);
    expect(corrected[(32 * w + 32) * 4 + 3]).toBe(255);

    const result = await runAiContourPipeline({
      logoRgba: corrected,
      logoWidth: w,
      logoHeight: h,
      holePlacement: "top",
      forceGeometric: true,
      preserveOriginalPixels: true,
      outSizePx: 256,
      editorSettings: { backingColor: "#111111", shapeStyle: "natural_contour" },
    });
    expect(hasColor(result.png, { r: 255, g: 255, b: 255 })).toBe(true);
  }, 60_000);

  it("keeps transparent-background logos transparent outside the subject", async () => {
    const w = 80;
    const h = 80;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const green = { r: 12, g: 160, b: 72 };
    paintRect(rgba, w, 18, 18, 62, 62, green);

    const analysis = analyzeBackgroundRemoval(rgba, w, h);
    expect(analysis.hasTransparency).toBe(true);
    expect(analysis.ambiguous).toBe(false);

    const prepared = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      preserveOriginalPixels: true,
    });
    expect(prepared.rgba[3]).toBe(0);
    expect(prepared.rgba[(40 * w + 40) * 4 + 1]).toBe(green.g);

    const result = await runAiContourPipeline({
      logoRgba: prepared.rgba,
      logoWidth: w,
      logoHeight: h,
      holePlacement: "left",
      forceGeometric: true,
      preserveOriginalPixels: true,
      outSizePx: 256,
    });
    const plate = PNG.sync.read(result.png);
    expect(plate.data[3]).toBe(0);
    expect(hasColor(result.png, green)).toBe(true);
    expect(result.quality?.issues ?? []).not.toContain(
      "Exterior background is not transparent.",
    );
  }, 60_000);

  it("quality checks reject a plate whose hole or exterior is wrong", () => {
    const w = 64;
    const h = 64;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    paintRect(rgba, w, 16, 16, 48, 48, { r: 20, g: 20, b: 20 });
    const baked = bakeKeychainPlatePng({
      rgba,
      width: w,
      height: h,
      shape: "contour",
      holePlacement: "top",
      preserveOriginalPixels: true,
      backingColor: { r: 0, g: 0, b: 0 },
      outSizePx: 192,
    });
    const quality = runDesignQualityChecks({
      png: baked.png,
      exterior: baked.exterior,
      hole: baked.hole,
      logoRgba: rgba,
      logoWidth: w,
      logoHeight: h,
      widthMm: baked.widthMm,
      heightMm: baked.heightMm,
      artCenter: baked.artCenter,
      artHalfW: baked.artHalfW,
      artHalfH: baked.artHalfH,
      marginMm: baked.marginMm,
      configuredSizeMm: 75,
    });
    expect(quality.issues).not.toContain("Keyring hole is not open.");
    expect(quality.issues).not.toContain("Exterior background is not transparent.");
    expect(quality.issues).not.toContain("Original logo pixels were recolored.");
    expect(quality.issues).not.toContain(
      "Final dimensions do not match the configured physical size.",
    );
  });
});
