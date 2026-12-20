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
});
