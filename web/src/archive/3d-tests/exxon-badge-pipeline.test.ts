import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { convertApprovedImageToKeychain } from "@/lib/studio/convert-to-keychain";

const FIXTURE = join(__dirname, "fixtures/exxon-style-badge-synth.png");

function loadPng(path: string) {
  const png = PNG.sync.read(readFileSync(path));
  return {
    rgba: new Uint8Array(png.data),
    width: png.width,
    height: png.height,
  };
}

describe("Exxon-style badge pipeline regression", () => {
  it("removes light-gray background and yields a filled subject mask", () => {
    const { rgba, width, height } = loadPng(FIXTURE);
    const { mask, rgba: cleared, opaqueCount } = buildFilledSubjectMask(
      rgba,
      width,
      height,
    );
    expect(opaqueCount).toBeGreaterThan(1000);
    // Corners should be transparent after bg removal
    expect(cleared[3]).toBe(0);
    expect(cleared[((height - 1) * width + (width - 1)) * 4 + 3]).toBe(0);
    // Subject present near center
    const mid = ((height / 2) | 0) * width + ((width / 2) | 0);
    expect(mask[mid]).toBe(1);
  });

  it("extracts a clear circular silhouette (not a rectangle fallback)", () => {
    const { rgba, width, height } = loadPng(FIXTURE);
    const path = extractSilhouetteFromRgba(rgba, width, height, 60, 60, 5, 3, 3);
    expect(path).not.toBeNull();
    expect(path!.exterior.length).toBeGreaterThan(12);
    // Roughly circular: aspect of bounds near 1
    expect(path!.widthMm / path!.heightMm).toBeGreaterThan(0.75);
    expect(path!.widthMm / path!.heightMm).toBeLessThan(1.35);
  });

  it("quantizes to ≤4 inventory colors and keeps a light (white) region", () => {
    const { rgba, width, height } = loadPng(FIXTURE);
    const art = prepareManufacturableArtwork({
      rgba,
      width,
      height,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      removeBackground: true,
    });
    expect(art.colors.length).toBeGreaterThanOrEqual(2);
    expect(art.colors.length).toBeLessThanOrEqual(AMS_MAX_FILAMENT_COLORS);
    const names = art.colors.map((c) => c.filamentName?.toLowerCase() ?? "");
    // Red body + navy border + white text/banner expected
    expect(names.some((n) => n.includes("red") || n.includes("white"))).toBe(
      true,
    );
    const hasLight = art.colors.some((c) => {
      const n = Number.parseInt(c.hex.slice(1), 16);
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      return (r + g + b) / 3 >= 200;
    });
    expect(hasLight).toBe(true);
  });

  it("convertApprovedImageToKeychain succeeds with silhouette-ready snapshot", () => {
    const { rgba, width, height } = loadPng(FIXTURE);
    const result = convertApprovedImageToKeychain({
      rgba,
      width,
      height,
      maxColors: 4,
      inventory: DEFAULT_FILAMENT_INVENTORY,
    });
    expect(result.colors.length).toBeLessThanOrEqual(4);
    expect(result.png.byteLength).toBeGreaterThan(100);
    const out = PNG.sync.read(result.png);
    const path = extractSilhouetteFromRgba(
      new Uint8Array(out.data),
      out.width,
      out.height,
      60,
      60,
      5,
      3,
      3,
    );
    expect(path).not.toBeNull();
  });
});

