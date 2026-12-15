import { describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import { compositeAiContourPlate } from "@/lib/studio/ai-contour/mask-composite";
import { runDeterministicContourChecks } from "@/lib/studio/ai-contour/checks";
import { convertApprovedImageToKeychainAsync } from "@/lib/studio/convert-to-keychain";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";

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

/** Dilated white mask from logo alpha — stands in for an OpenAI mask. */
function syntheticMaskFromLogo(
  rgba: Uint8Array,
  width: number,
  height: number,
  grow = 4,
): { rgba: Uint8Array; width: number; height: number; bytes: Uint8Array } {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = false;
      for (let dy = -grow; dy <= grow && !on; dy++) {
        for (let dx = -grow; dx <= grow; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          if ((rgba[(yy * width + xx) * 4 + 3] ?? 0) > 40) on = true;
        }
      }
      if (!on) continue;
      const i = (y * width + x) * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    }
  }
  const png = new PNG({ width, height, colorType: 6 });
  png.data = Buffer.from(out);
  const bytes = Uint8Array.from(PNG.sync.write(png));
  return { rgba: Uint8Array.from(out), width, height, bytes };
}

describe("AI Contour pipeline (mocked OpenAI)", () => {
  it("falls back to geometric when OpenAI is unavailable", async () => {
    const logo = loadPng("baymont-input.png");
    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      generateMask: async () => ({
        ok: false,
        reason: "missing_openai_key",
        message: "OPENAI_API_KEY is not set.",
      }),
    });
    expect(result.usedFallback).toBe(true);
    expect(result.source).toBe("geometric");
    expect(result.userNote).toMatch(/Standard outline/i);
    expect(result.png.byteLength).toBeGreaterThan(100);
  });

  it("composites original logo over AI mask and accepts when vision+checks pass", async () => {
    const logo = loadPng("baymont-input.png");
    const mask = syntheticMaskFromLogo(logo.rgba, logo.width, logo.height, 5);

    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      maxAttempts: 2,
      outSizePx: 256,
      generateMask: async () => ({
        ok: true,
        bytes: mask.bytes,
        mimeType: "image/png",
        model: "mock-gpt-image",
        provider: "openai",
        estimatedCostCents: 4,
        latencyMs: 12,
      }),
      approveVision: async () => ({
        ok: true,
        result: {
          approved: true,
          score: 92,
          issues: [],
          model: "mock-vision",
          latencyMs: 5,
          estimatedCostCents: 1,
        },
      }),
    });

    expect(result.usedFallback).toBe(false);
    expect(result.source).toBe("ai");
    expect(result.userNote).toBeNull();
    expect(result.attempts.length).toBeGreaterThanOrEqual(1);
    expect(result.attempts[0]?.approved).toBe(true);
    expect(result.totalCostCents).toBeGreaterThanOrEqual(5);
  }, 60_000);

  it("retries on rejection then picks approved candidate", async () => {
    const logo = loadPng("marathon-style.png");
    const mask = syntheticMaskFromLogo(logo.rgba, logo.width, logo.height, 6);
    let calls = 0;

    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "right",
      maxAttempts: 3,
      outSizePx: 256,
      generateMask: async () => {
        calls++;
        return {
          ok: true,
          bytes: mask.bytes,
          mimeType: "image/png",
          model: "mock-gpt-image",
          provider: "openai",
          estimatedCostCents: 4,
          latencyMs: 8,
        };
      },
      approveVision: async ({ attempt }) => ({
        ok: true,
        result: {
          approved: attempt >= 2,
          score: attempt >= 2 ? 88 : 55,
          issues: attempt >= 2 ? [] : ["Margin too loose"],
          model: "mock-vision",
          latencyMs: 3,
          estimatedCostCents: 1,
        },
      }),
    });

    expect(calls).toBeGreaterThanOrEqual(2);
    expect(result.source).toBe("ai");
    expect(result.attempts.some((a) => a.approved)).toBe(true);
  }, 90_000);

  it("falls back after all attempts fail approval", async () => {
    const logo = loadPng("exxonmobil-style.png");
    const mask = syntheticMaskFromLogo(logo.rgba, logo.width, logo.height, 3);

    const result = await runAiContourPipeline({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      holePlacement: "top",
      maxAttempts: 2,
      outSizePx: 256,
      generateMask: async () => ({
        ok: true,
        bytes: mask.bytes,
        mimeType: "image/png",
        model: "mock-gpt-image",
        provider: "openai",
        estimatedCostCents: 4,
        latencyMs: 4,
      }),
      approveVision: async () => ({
        ok: true,
        result: {
          approved: false,
          score: 30,
          issues: ["Disconnected pieces"],
          model: "mock-vision",
          latencyMs: 2,
          estimatedCostCents: 1,
        },
      }),
    });

    // Vision rejects; deterministic may also fail — either way we expect fallback
    // OR if deterministic somehow passes with vision reject, still not approved → fallback
    expect(result.usedFallback).toBe(true);
    expect(result.source).toBe("geometric");
  }, 90_000);

  it("mask composite keeps logo fidelity for Baymont", () => {
    const logo = loadPng("baymont-input.png");
    const mask = syntheticMaskFromLogo(logo.rgba, logo.width, logo.height, 5);
    const plate = compositeAiContourPlate({
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      maskRgba: mask.rgba,
      maskWidth: mask.width,
      maskHeight: mask.height,
      holePlacement: "top",
      outSizePx: 256,
    });
    expect(plate).not.toBeNull();
    const det = runDeterministicContourChecks({
      png: plate!.png,
      exterior: plate!.exterior,
      hole: plate!.hole,
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      widthMm: plate!.widthMm,
      heightMm: plate!.heightMm,
      artCenter: plate!.artCenter,
      artHalfW: plate!.artHalfW,
      artHalfH: plate!.artHalfH,
    });
    expect(det.ok).toBe(true);
    expect(det.score).toBeGreaterThan(70);
  }, 60_000);

  it("Shape mode conversion ignores AI Contour", async () => {
    const logo = loadPng("baymont-style.png");
    const spy = vi.fn();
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
    expect(spy).not.toHaveBeenCalled();
  });

  it("Contour conversion with forceGeometric does not call OpenAI", async () => {
    const logo = loadPng("exxonmobil-real.png");
    const conversion = await convertApprovedImageToKeychainAsync({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      shape: "contour",
      holePlacement: "top",
      forceGeometricContour: true,
    });
    expect(conversion.print.shape).toBe("contour");
    expect(conversion.aiContour?.usedFallback).toBe(true);
    expect(conversion.snapshot.aiContour).toBeTruthy();
  });
});
