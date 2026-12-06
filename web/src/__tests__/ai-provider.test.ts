import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveImageGenerator } from "@/lib/ai/provider";
import { DevOnlyMockImageGenerator } from "@/lib/ai/dev-only-mock";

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
});
