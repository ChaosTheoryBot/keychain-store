import { describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import {
  DESIGN_ANALYSIS_SCHEMA_VERSION,
  designAnalysisCacheKey,
  deterministicDesignDefaults,
  logoContentHash,
  toStoredDesignAnalysis,
} from "@/lib/studio/design-analysis";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/studio/editor-settings";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";

const FIXTURES = join(__dirname, "fixtures/logos");
const MARKER = { r: 12, g: 200, b: 77 };

function loadPng(name: string) {
  const buf = readFileSync(join(FIXTURES, name));
  const png = PNG.sync.read(buf);
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
  };
}

function markerLogo(size = 96) {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const margin = Math.floor(size * 0.18);
      const inSubject =
        x >= margin && x < size - margin && y >= margin && y < size - margin;
      png.data[i] = inSubject ? MARKER.r : 0;
      png.data[i + 1] = inSubject ? MARKER.g : 0;
      png.data[i + 2] = inSubject ? MARKER.b : 0;
      png.data[i + 3] = inSubject ? 255 : 0;
    }
  }
  return {
    rgba: Uint8Array.from(png.data),
    width: size,
    height: size,
  };
}

function hasExactColor(
  rgba: Uint8Array,
  color: { r: number; g: number; b: number },
): boolean {
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 200) continue;
    if (rgba[i] === color.r && rgba[i + 1] === color.g && rgba[i + 2] === color.b) {
      return true;
    }
  }
  return false;
}

function mockAnalysis(logo: { rgba: Uint8Array; width: number; height: number }) {
  const defaults = deterministicDesignDefaults({
    rgba: logo.rgba,
    width: logo.width,
    height: logo.height,
  });
  return {
    decisions: defaults.decisions,
    raw: defaults.json,
    usedVision: true,
    model: "mock-vision",
    estimatedCostCents: 1,
    latencyMs: 3,
    cacheHit: false,
    contentHash: logoContentHash(logo.rgba, logo.width, logo.height),
  };
}

describe("customer editor regeneration", () => {
  it("defaults to natural contour", () => {
    expect(DEFAULT_EDITOR_SETTINGS.shapeStyle).toBe("natural_contour");
  });

  it("caches analysis by content hash and schema version", () => {
    const logo = markerLogo();
    const hash = logoContentHash(logo.rgba, logo.width, logo.height);
    expect(designAnalysisCacheKey(hash)).toBe(
      `${hash}:v${DESIGN_ANALYSIS_SCHEMA_VERSION}`,
    );
    expect(DESIGN_ANALYSIS_SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("regenerates slider settings without another vision call", async () => {
    const logo = loadPng("baymont-input.png");
    const analyze = vi.fn(async () => mockAnalysis(logo));

    const first = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      outSizePx: 256,
      analyze,
    });
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(first.analysis).toBeTruthy();

    const second = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "left",
      outSizePx: 256,
      analyze,
      cachedAnalysis: toStoredDesignAnalysis(first.analysis!),
      editorSettings: {
        sizeMm: 60,
        contourThicknessMm: 2.2,
        smoothness: 0.8,
        backingColor: "#FFFFFF",
        loopPosition: "left",
        loopDiameterMm: 6,
        bridgeThicknessMm: 3,
        shapeStyle: "natural_contour",
      },
    });

    expect(analyze).toHaveBeenCalledTimes(1);
    expect(second.analysis?.cacheHit).toBe(true);
    expect(second.totalCostCents).toBe(0);
    expect(second.editorSettings?.sizeMm).toBe(60);
    expect(second.editorSettings?.contourThicknessMm).toBe(2.2);
    expect(second.holePlacement).toBe("left");
    expect(second.png.byteLength).toBeGreaterThan(100);
  }, 60_000);

  it("does not reuse cached analysis when the image hash changes", async () => {
    const logo = loadPng("baymont-input.png");
    const other = markerLogo(64);
    const analyze = vi.fn(async (opts: { rgba: Uint8Array; width: number; height: number }) =>
      mockAnalysis(opts),
    );

    const first = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      outSizePx: 192,
      analyze,
    });

    await runAiContourPipeline({
      logoRgba: other.rgba,
      logoWidth: other.width,
      logoHeight: other.height,
      outSizePx: 192,
      analyze,
      cachedAnalysis: toStoredDesignAnalysis(first.analysis!),
      editorSettings: { sizeMm: 50, shapeStyle: "natural_contour" },
    });

    expect(analyze).toHaveBeenCalledTimes(2);
  }, 60_000);

  it("keeps uploaded logo pixels after slider-equivalent regeneration", async () => {
    const logo = markerLogo(96);
    const analyze = vi.fn(async () => mockAnalysis(logo));

    const first = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      preserveOriginalPixels: true,
      outSizePx: 256,
      analyze,
    });
    const firstPlate = PNG.sync.read(first.png);
    expect(hasExactColor(Uint8Array.from(firstPlate.data), MARKER)).toBe(true);

    const second = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      preserveOriginalPixels: true,
      outSizePx: 256,
      analyze,
      cachedAnalysis: toStoredDesignAnalysis(first.analysis!),
      editorSettings: {
        sizeMm: 55,
        contourThicknessMm: 2.5,
        smoothness: 0.7,
        backingColor: "#112233",
        loopPosition: "right",
        loopDiameterMm: 6,
        bridgeThicknessMm: 3.5,
        shapeStyle: "simplified_contour",
      },
    });

    expect(analyze).toHaveBeenCalledTimes(1);
    const secondPlate = PNG.sync.read(second.png);
    expect(hasExactColor(Uint8Array.from(secondPlate.data), MARKER)).toBe(true);
  }, 60_000);

  it("shape-style bake still copies original marker pixels", () => {
    const logo = markerLogo(96);
    const baked = bakeKeychainPlatePng({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      shape: "shape",
      cornerRoundness: 1,
      holePlacement: "left",
      preserveOriginalPixels: true,
      backingColor: { r: 0, g: 0, b: 0 },
      maxBodyMm: 60,
      marginMm: 2,
      holeDiameterMm: 6,
      outSizePx: 256,
    });
    const plate = PNG.sync.read(baked.png);
    expect(hasExactColor(Uint8Array.from(plate.data), MARKER)).toBe(true);
  });
});
