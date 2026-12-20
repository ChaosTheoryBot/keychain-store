import { describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import { convertApprovedImageToKeychainAsync } from "@/lib/studio/convert-to-keychain";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { deterministicDesignDefaults } from "@/lib/studio/design-analysis";

const FIXTURES = join(__dirname, "fixtures/logos");

function loadPng(name: string) {
  const buf = readFileSync(join(FIXTURES, name));
  const png = PNG.sync.read(buf);
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
    buf,
  };
}

describe("deterministic Contour pipeline", () => {
  it("builds a plate without image generation when vision is skipped", async () => {
    const logo = loadPng("baymont-input.png");
    const generateMask = vi.fn();
    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      forceGeometric: true,
      outSizePx: 256,
      generateMask,
    });
    expect(generateMask).not.toHaveBeenCalled();
    expect(result.source).toBe("deterministic");
    expect(result.png.byteLength).toBeGreaterThan(100);
    expect(result.analysis?.usedVision).toBe(false);
  }, 60_000);

  it("uses mocked vision JSON and still composites deterministically", async () => {
    const logo = loadPng("baymont-input.png");
    const defaults = deterministicDesignDefaults({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      loopOverride: "top",
    });
    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      outSizePx: 256,
      analyze: async () => ({
        decisions: defaults.decisions,
        raw: defaults.json,
        usedVision: true,
        model: "mock-vision",
        estimatedCostCents: 1,
        latencyMs: 4,
        cacheHit: false,
        contentHash: "test",
      }),
    });
    expect(result.source).toBe("deterministic");
    expect(result.usedFallback).toBe(false);
    expect(result.totalCostCents).toBe(1);
    expect(result.userNote).toBeNull();
  }, 60_000);

  it("does not redraw logo colors on the contour plate", async () => {
    const logo = loadPng("exxonmobil-real.png");
    const marker = { r: 0, g: 0, b: 0, found: false };
    for (let i = 0; i < logo.rgba.length; i += 4) {
      if ((logo.rgba[i + 3] ?? 0) < 200) continue;
      marker.r = logo.rgba[i] ?? 0;
      marker.g = logo.rgba[i + 1] ?? 0;
      marker.b = logo.rgba[i + 2] ?? 0;
      marker.found = true;
      break;
    }
    expect(marker.found).toBe(true);

    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "left",
      forceGeometric: true,
      preserveOriginalPixels: true,
      outSizePx: 320,
    });
    const plate = PNG.sync.read(result.png);
    let hit = false;
    for (let i = 0; i < plate.data.length; i += 4) {
      if ((plate.data[i + 3] ?? 0) < 200) continue;
      if (
        plate.data[i] === marker.r &&
        plate.data[i + 1] === marker.g &&
        plate.data[i + 2] === marker.b
      ) {
        hit = true;
        break;
      }
    }
    expect(hit).toBe(true);
  }, 60_000);

  it("Shape mode conversion ignores Contour analysis", async () => {
    const logo = loadPng("baymont-style.png");
    const conversion = await convertApprovedImageToKeychainAsync({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      shape: "shape",
      cornerRoundness: 0.5,
      holePlacement: "left",
      forceGeometricContour: true,
    });
    expect(conversion.print.shape).toBe("shape");
    expect(conversion.aiContour).toBeFalsy();
  });

  it("Contour conversion stays deterministic", async () => {
    const logo = loadPng("exxonmobil-real.png");
    const conversion = await convertApprovedImageToKeychainAsync({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      shape: "contour",
      holePlacement: "left",
      forceGeometricContour: true,
      preserveOriginalPixels: true,
    });
    expect(conversion.print.shape).toBe("contour");
    expect(conversion.aiContour?.source).toBe("deterministic");
    expect(conversion.snapshot.aiContour).toBeTruthy();
  });
});
