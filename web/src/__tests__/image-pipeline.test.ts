import { describe, expect, it } from "vitest";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { quantizeRgba } from "@/lib/image-pipeline/quantize";
import { mapPaletteToFilaments } from "@/lib/image-pipeline/filament-map";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";

function solidRgba(
  w: number,
  h: number,
  color: [number, number, number, number],
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = color[0];
    out[i * 4 + 1] = color[1];
    out[i * 4 + 2] = color[2];
    out[i * 4 + 3] = color[3];
  }
  return out;
}

describe("image pipeline", () => {
  it("quantizes to max colors", () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = (i * 7) % 255;
      rgba[i * 4 + 1] = (i * 13) % 255;
      rgba[i * 4 + 2] = (i * 3) % 255;
      rgba[i * 4 + 3] = 255;
    }
    const result = quantizeRgba(rgba, w, h, 4);
    expect(result.palette.length).toBeLessThanOrEqual(4);
    expect(result.uniqueBefore).toBeGreaterThan(4);
  });

  it("maps palette to filament inventory", () => {
    const mapped = mapPaletteToFilaments(
      [{ hex: "#C41E1E", count: 100 }],
      DEFAULT_FILAMENT_INVENTORY,
    );
    expect(mapped[0]?.filamentName).toBe("Red");
    expect(mapped[0]?.filamentId).toBe("fil-red");
  });

  it("keeps a required logo yellow when gray edges would otherwise take its slot", () => {
    const w = 80;
    const h = 80;
    const rgba = new Uint8Array(w * h * 4);
    const paint = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      rgb: [number, number, number],
    ) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * w + x) * 4;
          rgba[o] = rgb[0];
          rgba[o + 1] = rgb[1];
          rgba[o + 2] = rgb[2];
          rgba[o + 3] = 255;
        }
      }
    };
    paint(0, 0, 80, 80, [27, 42, 74]);
    paint(16, 16, 64, 64, [245, 245, 240]);
    paint(28, 22, 52, 40, [27, 42, 74]);
    paint(22, 40, 58, 50, [37, 99, 235]);
    paint(34, 26, 38, 30, [234, 179, 8]);
    paint(42, 26, 46, 30, [234, 179, 8]);
    paint(34, 32, 38, 36, [234, 179, 8]);
    paint(42, 32, 46, 36, [234, 179, 8]);
    paint(16, 16, 64, 18, [107, 114, 128]);

    const dropped = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      maxColors: 4,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      removeBackground: false,
    });
    expect(dropped.colors.some((color) => color.hex === "#EAB308")).toBe(false);

    const kept = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      maxColors: 4,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      removeBackground: false,
      requiredColors: ["#1B2A4A", "#F5F5F0", "#2563EB", "#EAB308"],
    });
    expect(kept.colors.some((color) => color.hex === "#EAB308")).toBe(true);
    expect(kept.colors.length).toBeLessThanOrEqual(4);
  });

  it("quantizes artwork onto nearest owner inventory colors (max 4)", () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const band = i % 6;
      const colors = [
        [220, 38, 38],
        [37, 99, 235],
        [234, 179, 8],
        [124, 58, 237],
        [27, 42, 74],
        [107, 114, 128],
      ];
      const c = colors[band]!;
      rgba[i * 4] = c[0]!;
      rgba[i * 4 + 1] = c[1]!;
      rgba[i * 4 + 2] = c[2]!;
      rgba[i * 4 + 3] = 255;
    }
    const art = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      maxColors: 4,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      removeBackground: false,
    });
    expect(art.colors.length).toBeLessThanOrEqual(4);
    for (const c of art.colors) {
      expect(c.filamentId).toBeTruthy();
      expect(
        DEFAULT_FILAMENT_INVENTORY.some((f) => f.colorHex.toUpperCase() === c.hex),
      ).toBe(true);
    }
  });

  it("produces manufacturable artwork with warnings when needed", () => {
    const w = 48;
    const h = 48;
    // Checkerboard = fine detail
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const on = (x + y) % 2 === 0;
        rgba[i] = on ? 255 : 0;
        rgba[i + 1] = on ? 255 : 0;
        rgba[i + 2] = on ? 255 : 0;
        rgba[i + 3] = 255;
      }
    }
    // Leave a white border for bg removal seed
    for (let x = 0; x < w; x++) {
      rgba[x * 4 + 3] = 255;
      rgba[x * 4] = 250;
      rgba[x * 4 + 1] = 250;
      rgba[x * 4 + 2] = 250;
    }

    const art = prepareManufacturableArtwork({
      rgba,
      width: w,
      height: h,
      maxColors: 4,
      inventory: DEFAULT_FILAMENT_INVENTORY,
    });

    expect(art.png.byteLength).toBeGreaterThan(0);
    expect(art.colors.length).toBeLessThanOrEqual(4);
    expect(art.backgroundRemoved).toBe(true);
    expect(art.maxColors).toBe(4);
  });

  it("handles transparent-heavy images", () => {
    const rgba = solidRgba(16, 16, [0, 0, 0, 0]);
    const art = prepareManufacturableArtwork({
      rgba,
      width: 16,
      height: 16,
      maxColors: 3,
    });
    expect(art.colors.length).toBe(0);
  });
});
