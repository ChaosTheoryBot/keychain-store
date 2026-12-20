import { describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { runStudioGeneration } from "@/lib/studio/generate-service";
import { OpenAIImageGenerator } from "@/lib/ai/openai-provider";
import { __resetMemoryUsageForTests } from "@/lib/studio/rate-limit";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";

const MARKER = { r: 12, g: 200, b: 77 };

function markerLogoPng(size = 320): Uint8Array {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const margin = Math.floor(size * 0.18);
      const inSubject =
        x >= margin && x < size - margin && y >= margin && y < size - margin;
      png.data[i] = inSubject ? MARKER.r : 255;
      png.data[i + 1] = inSubject ? MARKER.g : 255;
      png.data[i + 2] = inSubject ? MARKER.b : 255;
      png.data[i + 3] = 255;
    }
  }
  // Checker so quality gate does not reject as blurry.
  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const i = (y * size + x) * 4;
      if ((png.data[i + 3] ?? 0) === 255 && x > 60 && x < size - 60) {
        png.data[i] = MARKER.r;
        png.data[i + 1] = MARKER.g;
        png.data[i + 2] = MARKER.b;
      }
    }
  }
  return new Uint8Array(PNG.sync.write(png));
}

function decodePng(bytes: Uint8Array) {
  const png = PNG.sync.read(Buffer.from(bytes));
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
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

describe("uploaded logo pixel preservation", () => {
  it("keeps original RGB when preserveOriginalPixels is set", () => {
    const src = decodePng(markerLogoPng());
    const prepared = prepareManufacturableArtwork({
      rgba: src.rgba,
      width: src.width,
      height: src.height,
      preserveOriginalPixels: true,
      inventory: [
        {
          id: "fil-red",
          colorName: "Red",
          colorHex: "#DC2626",
        },
      ],
    });
    expect(hasExactColor(prepared.rgba, MARKER)).toBe(true);
    expect(prepared.warnings.some((w) => w.code === "logo_preserved")).toBe(
      true,
    );
  });

  it("plain-logo generate preview keeps the uploaded marker color", async () => {
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");
    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000001",
      prompt: "Plain logo upload — no AI restyle",
      style: "Clean logo",
      sourceBytes: markerLogoPng(),
      sourceMime: "image/png",
      sourceFilename: "logo.png",
      plainLogo: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.previewUrl).toMatch(/^data:image\/png;base64,/);
    const b64 = result.previewUrl!.split(",")[1]!;
    const preview = decodePng(Uint8Array.from(Buffer.from(b64, "base64")));
    expect(hasExactColor(preview.rgba, MARKER)).toBe(true);
    vi.unstubAllEnvs();
  });

  it("AI design with an upload still returns an AI generation", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");
    __resetMemoryUsageForTests();
    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000002",
      prompt: "keep this uploaded mark",
      style: "Clean logo",
      sourceBytes: markerLogoPng(),
      sourceMime: "image/png",
      sourceFilename: "logo.png",
      plainLogo: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.provider).toBe("dev_only_mock");
    const b64 = result.previewUrl!.split(",")[1]!;
    const preview = decodePng(Uint8Array.from(Buffer.from(b64, "base64")));
    expect(hasExactColor(preview.rgba, MARKER)).toBe(false);
    const allowed = new Set(
      DEFAULT_FILAMENT_INVENTORY.map((c) => c.colorHex.toUpperCase()),
    );
    for (const color of result.colors) {
      expect(allowed.has(color.hex.toUpperCase())).toBe(true);
    }
    vi.unstubAllEnvs();
  });

  it("contour bake copies the marker color instead of inventing a new fill", () => {
    const src = decodePng(markerLogoPng(96));
    const baked = bakeKeychainPlatePng({
      rgba: src.rgba,
      width: src.width,
      height: src.height,
      shape: "contour",
      holePlacement: "left",
      preserveOriginalPixels: true,
      backingColor: { r: 0, g: 0, b: 0 },
      outSizePx: 256,
    });
    const plate = decodePng(baked.png);
    expect(hasExactColor(plate.rgba, MARKER)).toBe(true);
  });

  it("image generator no longer blocks edits before calling the model", async () => {
    const gen = new OpenAIImageGenerator("sk-test-key-for-fingerprint-eeee");
    await expect(
      gen.generate({
        prompt: "restyle this",
        style: "Clean logo",
        requestId: "edit-allowed",
        sourceImage: { bytes: markerLogoPng(32), mimeType: "image/png" },
      }),
    ).rejects.not.toThrow(/not redrawn/i);
  });
});
