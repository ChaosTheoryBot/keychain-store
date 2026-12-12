/**
 * DEV_ONLY mock image generator.
 *
 * SAFETY:
 * - Labeled clearly in every response (`provider: "dev_only_mock"`).
 * - Factory refuses to construct this when NODE_ENV === "production".
 * - Requires ALLOW_DEV_ONLY_MOCKS=true AND no OPENAI_API_KEY.
 * - Must never silently stand in for production OpenAI calls.
 */

import { PNG } from "pngjs";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "@/lib/ai/types";

const DEV_ONLY_LABEL = "DEV_ONLY_MOCK";

function buildPlaceholderPng(style: string): Uint8Array {
  const size = 128;
  const png = new PNG({ width: size, height: size });
  // Simple geometric keychain-like shape with limited colors for the pipeline.
  const palette =
    style === "Silhouette"
      ? [[26, 26, 26]]
      : style === "Minimal line" || style === "Clean logo"
        ? [
            [245, 245, 240],
            [15, 118, 110],
          ]
        : [
            [245, 245, 240],
            [15, 118, 110],
            [185, 28, 28],
            [29, 78, 216],
          ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (size * y + x) << 2;
      const cx = x - size / 2;
      const cy = y - size / 2;
      const inBody = Math.abs(cx) < 48 && Math.abs(cy) < 48;
      const inHole = cx * cx + (cy + 36) * (cy + 36) < 36;
      if (!inBody || inHole) {
        png.data[i] = 0;
        png.data[i + 1] = 0;
        png.data[i + 2] = 0;
        png.data[i + 3] = 0;
        continue;
      }
      const band = Math.floor(((x + y) / size) * palette.length) % palette.length;
      const color = palette[band] ?? [15, 118, 110];
      png.data[i] = color[0] ?? 0;
      png.data[i + 1] = color[1] ?? 0;
      png.data[i + 2] = color[2] ?? 0;
      png.data[i + 3] = 255;
    }
  }

  return new Uint8Array(PNG.sync.write(png));
}

export class DevOnlyMockImageGenerator implements ImageGenerator {
  readonly id = "dev_only_mock" as const;

  constructor() {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `${DEV_ONLY_LABEL}: refused to construct mock image generator in production.`,
      );
    }
  }

  async generate(
    request: ImageGenerationRequest,
  ): Promise<ImageGenerationResult> {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `${DEV_ONLY_LABEL}: mock generate() blocked in production.`,
      );
    }

    const bytes = buildPlaceholderPng(request.style);
    return {
      bytes,
      mimeType: "image/png",
      model: `${DEV_ONLY_LABEL}/placeholder-v1`,
      provider: "dev_only_mock",
      revisedPrompt: `[${DEV_ONLY_LABEL}] ${request.style}: ${request.prompt}`,
      estimatedCostCents: 0,
    };
  }
}
