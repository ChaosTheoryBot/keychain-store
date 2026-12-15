/**
 * Regression: plain-logo (non-AI) designs must create without OpenAI and
 * resolve a confirmable asset id — never a nil UUID placeholder.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfirmAssetId } from "@/lib/studio/confirm-asset";
import { runStudioGeneration } from "@/lib/studio/generate-service";
import { gateGeneration } from "@/lib/studio/usage";
import {
  __resetMemoryUsageForTests,
  recordMemoryUsage,
} from "@/lib/studio/rate-limit";
import { PNG } from "pngjs";

/** High-contrast logo that clears the studio quality gate (≥280px short side). */
function solidLogoPng(size = 320): Uint8Array {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const margin = Math.floor(size * 0.12);
      const inSubject =
        x >= margin && x < size - margin && y >= margin && y < size - margin;
      // Checker edges so Laplacian variance is non-zero (not "blurry").
      const checker = ((x >> 3) + (y >> 3)) % 2 === 0;
      png.data[i] = inSubject ? (checker ? 220 : 180) : 0;
      png.data[i + 1] = inSubject ? (checker ? 40 : 20) : 0;
      png.data[i + 2] = inSubject ? (checker ? 40 : 20) : 0;
      png.data[i + 3] = inSubject ? 255 : 0;
    }
  }
  return new Uint8Array(PNG.sync.write(png));
}

describe("resolveConfirmAssetId", () => {
  it("prefers the generation result asset id", () => {
    expect(
      resolveConfirmAssetId({
        resultAssetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        latestAssetId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
    ).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  });

  it("falls back to latest / approved ids and rejects the nil UUID", () => {
    expect(
      resolveConfirmAssetId({
        resultAssetId: null,
        latestAssetId: "00000000-0000-0000-0000-000000000000",
        approvedAssetId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).toBe("cccccccc-cccc-4ccc-8ccc-cccccccccccc");

    expect(
      resolveConfirmAssetId({
        resultAssetId: null,
        latestAssetId: null,
        approvedAssetId: null,
      }),
    ).toBeNull();
  });
});

describe("plain logo generation (no OpenAI)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    __resetMemoryUsageForTests();
  });

  it("creates a manufacturable design from an upload without an API key", async () => {
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");

    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000001",
      prompt: "Plain logo upload — no AI restyle",
      style: "Clean logo",
      sourceBytes: solidLogoPng(),
      sourceMime: "image/png",
      sourceFilename: "logo.png",
      plainLogo: true,
      maxColors: 4,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.designId).toBeTruthy();
    expect(result.previewUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.provider).toBe("dev_only_mock");
    // Without Supabase storage there is no persisted asset id — confirm must
    // not invent a nil UUID (see resolveConfirmAssetId tests).
    expect(result.assetId).toBeNull();
    expect(
      resolveConfirmAssetId({ resultAssetId: result.assetId }),
    ).toBeNull();
  });

  it("rejects plain logo without an upload", async () => {
    const result = await runStudioGeneration(null, {
      userId: "user-1",
      prompt: "unused",
      style: "Clean logo",
      plainLogo: true,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("logo_required");
  });

  it("does not block plain logos after the AI daily generation cap", async () => {
    const userId = "user-plain";
    const t0 = Date.now() - 60_000;
    for (let i = 0; i < 10; i++) recordMemoryUsage(userId, 4, t0 + i);

    const aiGate = await gateGeneration(null, userId, {
      isAuthenticated: true,
      role: "customer",
      generationsPerDay: 10,
    });
    expect(aiGate.ok).toBe(false);

    const plainGate = await gateGeneration(null, userId, {
      isAuthenticated: true,
      role: "customer",
      generationsPerDay: 10,
      plainLogo: true,
    });
    expect(plainGate.ok).toBe(true);
  });

  it("still runs a real logo fixture through the plain-logo pipeline", async () => {
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    vi.stubEnv("OPENAI_API_KEY", "");
    const fixture = join(
      process.cwd(),
      "src/__tests__/fixtures/logos/exxonmobil-real.png",
    );
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(fixture));
    } catch {
      // Fixture optional in sparse checkouts — synthetic logo covers the path.
      bytes = solidLogoPng();
    }

    const result = await runStudioGeneration(null, {
      userId: "00000000-0000-4000-8000-000000000001",
      prompt: "Plain logo upload — no AI restyle",
      style: "Clean logo",
      sourceBytes: bytes,
      sourceMime: "image/png",
      sourceFilename: "logo.png",
      plainLogo: true,
      maxColors: 4,
    });
    expect(result.ok).toBe(true);
  });
});
