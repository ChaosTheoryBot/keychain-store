import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { PRINT_DEFAULTS } from "@/config/print-defaults";

function blank(
  width: number,
  height: number,
  fill?: { r: number; g: number; b: number; a: number },
) {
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

function paintCircle(
  rgba: Uint8Array,
  width: number,
  cx: number,
  cy: number,
  r: number,
  color: { r: number; g: number; b: number },
) {
  const r2 = r * r;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r2) continue;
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

async function runCase(
  rgba: Uint8Array,
  width: number,
  height: number,
  holePlacement: "top" | "left" = "top",
) {
  return runAiContourPipeline({
    logoRgba: rgba,
    logoWidth: width,
    logoHeight: height,
    holePlacement,
    forceGeometric: true,
    preserveOriginalPixels: true,
    outSizePx: 256,
    editorSettings: {
      sizeMm: PRINT_DEFAULTS.widthMm,
      shapeStyle: "natural_contour",
      backingColor: "#111111",
    },
  });
}

describe("configured overall size includes the loop", () => {
  it("keeps baked overall width and height within the configured size", () => {
    const w = 80;
    const h = 80;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    paintRect(rgba, w, 12, 12, 68, 68, { r: 20, g: 80, b: 160 });
    const baked = bakeKeychainPlatePng({
      rgba,
      width: w,
      height: h,
      shape: "contour",
      holePlacement: "top",
      preserveOriginalPixels: true,
      maxBodyMm: 75,
      outSizePx: 256,
    });
    expect(Math.max(baked.widthMm, baked.heightMm)).toBeLessThanOrEqual(75.75);
    expect(Math.max(baked.widthMm, baked.heightMm)).toBeGreaterThanOrEqual(73.5);
    expect(hasColor(baked.png, { r: 20, g: 80, b: 160 })).toBe(true);
  });

  it("fits a left-loop plate to the configured overall size", () => {
    const w = 120;
    const h = 48;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    paintRect(rgba, w, 8, 8, 112, 40, { r: 18, g: 42, b: 92 });
    const baked = bakeKeychainPlatePng({
      rgba,
      width: w,
      height: h,
      shape: "contour",
      holePlacement: "left",
      preserveOriginalPixels: true,
      maxBodyMm: 75,
      outSizePx: 256,
    });
    expect(Math.max(baked.widthMm, baked.heightMm)).toBeLessThanOrEqual(75.75);
    expect(Math.max(baked.widthMm, baked.heightMm)).toBeGreaterThanOrEqual(73.5);
  });
});

describe("required synthetic logo cases", () => {
  it("keeps a circular logo circular and preserves its pixels", async () => {
    const size = 96;
    const rgba = blank(size, size, { r: 0, g: 0, b: 0, a: 0 });
    const teal = { r: 16, g: 148, b: 136 };
    paintCircle(rgba, size, 48, 48, 32, teal);

    const result = await runCase(rgba, size, size, "top");
    expect(hasColor(result.png, teal)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo appears stretched.",
    );
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo pixels were recolored.",
    );
    expect(Math.max(result.widthMm, result.heightMm)).toBeLessThanOrEqual(75.75);
  }, 60_000);

  it("keeps a tall vertical logo tall and preserves its pixels", async () => {
    const w = 48;
    const h = 140;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const purple = { r: 92, g: 40, b: 148 };
    paintRect(rgba, w, 10, 8, 38, 132, purple);

    const result = await runCase(rgba, w, h, "top");
    expect(hasColor(result.png, purple)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.heightMm).toBeGreaterThan(result.widthMm);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo appears stretched.",
    );
    expect(Math.max(result.widthMm, result.heightMm)).toBeLessThanOrEqual(75.75);
  }, 60_000);

  it("preserves every color in a multicolor logo", async () => {
    const w = 120;
    const h = 48;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const red = { r: 196, g: 32, b: 40 };
    const gold = { r: 212, g: 164, b: 36 };
    const navy = { r: 18, g: 42, b: 92 };
    paintRect(rgba, w, 8, 8, 40, 40, red);
    paintRect(rgba, w, 44, 8, 76, 40, gold);
    paintRect(rgba, w, 80, 8, 112, 40, navy);

    const result = await runCase(rgba, w, h, "left");
    expect(hasColor(result.png, red)).toBe(true);
    expect(hasColor(result.png, gold)).toBe(true);
    expect(hasColor(result.png, navy)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo pixels were recolored.",
    );
  }, 60_000);

  it("keeps internal negative space from erasing the surrounding mark", async () => {
    const size = 96;
    const rgba = blank(size, size, { r: 0, g: 0, b: 0, a: 0 });
    const green = { r: 12, g: 140, b: 72 };
    paintCircle(rgba, size, 48, 48, 34, green);
    // Punch an internal hole so the mark is a ring, not a filled disk.
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if ((x - 48) * (x - 48) + (y - 48) * (y - 48) <= 16 * 16) {
          const o = (y * size + x) * 4;
          rgba[o + 3] = 0;
        }
      }
    }

    const result = await runCase(rgba, size, size, "top");
    expect(hasColor(result.png, green)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original foreground elements disappeared.",
    );
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo pixels were recolored.",
    );
    expect(hasColor(result.png, { r: 0x11, g: 0x11, b: 0x11 })).toBe(true);
  }, 60_000);

  it("keeps thin logo details instead of dropping them", async () => {
    const w = 160;
    const h = 80;
    const rgba = blank(w, h, { r: 0, g: 0, b: 0, a: 0 });
    const ink = { r: 24, g: 24, b: 28 };
    paintRect(rgba, w, 16, 16, 144, 64, ink);
    // Hairline gap / thin detail: a 1 px white stroke inside the mark.
    const white = { r: 255, g: 255, b: 255 };
    paintRect(rgba, w, 78, 20, 80, 60, white);

    const result = await runCase(rgba, w, h, "left");
    expect(hasColor(result.png, ink)).toBe(true);
    expect(hasColor(result.png, white)).toBe(true);
    expect(opaqueComponents(result.png)).toBe(1);
    expect(result.quality?.issues ?? []).not.toContain(
      "Original foreground elements disappeared.",
    );
    expect(result.quality?.issues ?? []).not.toContain(
      "Original logo pixels were recolored.",
    );
  }, 60_000);
});
