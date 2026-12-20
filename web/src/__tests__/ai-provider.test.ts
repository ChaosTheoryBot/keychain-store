import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveImageGenerator } from "@/lib/ai/provider";
import { PNG } from "pngjs";
import { DevOnlyMockImageGenerator } from "@/lib/ai/dev-only-mock";
import { FILAMENT_INVENTORY } from "@/config/filament-inventory";

describe("image generator factory", () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllEnvs();
  });

  it("refuses mock in production without a key", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    const resolved = resolveImageGenerator();
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.reason).toBe("mock_blocked_in_production");
  });

  it("uses DEV_ONLY mock when allowed and no key", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    const resolved = resolveImageGenerator();
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.generator.id).toBe("dev_only_mock");
      expect(resolved.generator).toBeInstanceOf(DevOnlyMockImageGenerator);
    }
  });

  it("blocks mock construction in production class", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => new DevOnlyMockImageGenerator()).toThrow(/DEV_ONLY/);
  });

  it("paints mock generations with only owner-stocked colors", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const gen = new DevOnlyMockImageGenerator();
    const result = await gen.generate({
      prompt: "a green rocket",
      style: "Clean logo",
      requestId: "mock-colors",
      allowedColors: FILAMENT_INVENTORY.map((sku) => ({
        name: sku.name,
        hex: sku.hex,
      })),
    });
    const png = PNG.sync.read(Buffer.from(result.bytes));
    const allowed = new Set(
      FILAMENT_INVENTORY.map((sku) => sku.hex.toUpperCase()),
    );
    for (let i = 0; i < png.data.length; i += 4) {
      if ((png.data[i + 3] ?? 0) < 200) continue;
      const hex = `#${[png.data[i], png.data[i + 1], png.data[i + 2]]
        .map((v) => (v ?? 0).toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase()}`;
      expect(allowed.has(hex)).toBe(true);
    }
    expect(result.revisedPrompt).toMatch(/Use ONLY these store colors/i);
  });

  it("draws a corner mock plate from a wide logo instead of a square", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const source = new PNG({ width: 160, height: 40 });
    for (let i = 0; i < source.width * source.height; i++) {
      source.data[i * 4] = 27;
      source.data[i * 4 + 1] = 42;
      source.data[i * 4 + 2] = 74;
      source.data[i * 4 + 3] = 255;
    }
    const gen = new DevOnlyMockImageGenerator();
    const result = await gen.generate({
      prompt:
        "Plate shape: rectangle plate with sharp corners, sized to the uploaded logo's width, height, and proportions.",
      style: "Clean logo",
      requestId: "mock-corner-wide",
      sourceImage: {
        bytes: PNG.sync.write(source),
        mimeType: "image/png",
      },
      allowedColors: FILAMENT_INVENTORY.map((sku) => ({
        name: sku.name,
        hex: sku.hex,
      })),
    });
    const png = PNG.sync.read(Buffer.from(result.bytes));
    expect(png.width).toBeGreaterThan(png.height);

    let minX = png.width;
    let maxX = 0;
    let minY = png.height;
    let maxY = 0;
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        if ((png.data[(y * png.width + x) * 4 + 3] ?? 0) < 200) continue;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    const plateW = maxX - minX + 1;
    const plateH = maxY - minY + 1;
    expect(plateW).toBeGreaterThan(plateH);
    expect(plateW / plateH).toBeGreaterThan(1.3);
  });
});
