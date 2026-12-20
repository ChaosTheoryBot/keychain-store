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
import { FILAMENT_INVENTORY } from "@/config/filament-inventory";
import { wrapManufacturablePrompt } from "@/lib/ai/prompt-wrap";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "@/lib/ai/types";

const DEV_ONLY_LABEL = "DEV_ONLY_MOCK";

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mockPalette(
  style: string,
  allowedColors?: { name: string; hex: string }[],
): [number, number, number][] {
  const source =
    allowedColors && allowedColors.length > 0
      ? allowedColors
      : FILAMENT_INVENTORY.map((sku) => ({ name: sku.name, hex: sku.hex }));
  const rgb = source.map((entry) => hexToRgb(entry.hex));
  if (style === "Silhouette") return [rgb[0] ?? [26, 26, 26]];
  if (style === "Minimal line" || style === "Clean logo") {
    return rgb.slice(0, 2);
  }
  return rgb.slice(0, 4);
}

function cornerPlateRequested(prompt: string): boolean {
  return /sharp corners/i.test(prompt) && !/square plate/i.test(prompt);
}

function decodeSourcePng(
  sourceImage?: ImageGenerationRequest["sourceImage"],
): { width: number; height: number; data: Buffer } | null {
  if (!sourceImage?.bytes?.length) return null;
  try {
    const png = PNG.sync.read(Buffer.from(sourceImage.bytes));
    if (png.width > 0 && png.height > 0) {
      return { width: png.width, height: png.height, data: png.data };
    }
  } catch {
    return null;
  }
  return null;
}

function buildPlaceholderPng(
  style: string,
  allowedColors?: { name: string; hex: string }[],
): Uint8Array {
  const size = 128;
  const png = new PNG({ width: size, height: size });
  // Simple geometric keychain-like shape using only owner-stocked colors.
  const palette = mockPalette(style, allowedColors);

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
      const color = palette[band] ?? [26, 26, 26];
      png.data[i] = color[0] ?? 0;
      png.data[i + 1] = color[1] ?? 0;
      png.data[i + 2] = color[2] ?? 0;
      png.data[i + 3] = 255;
    }
  }

  return new Uint8Array(PNG.sync.write(png));
}

function buildCornerPlatePng(
  style: string,
  allowedColors: { name: string; hex: string }[] | undefined,
  source: { width: number; height: number; data: Buffer } | null,
): Uint8Array {
  const palette = mockPalette(style, allowedColors);
  const plate = palette[0] ?? [26, 26, 26];
  const srcW = source?.width ?? 96;
  const srcH = source?.height ?? 96;
  const long = 220;
  const artW = srcW >= srcH ? long : Math.max(48, Math.round(long * (srcW / srcH)));
  const artH = srcH >= srcW ? long : Math.max(48, Math.round(long * (srcH / srcW)));
  const margin = 16;
  const loop = 28;
  const width = artW + margin * 2;
  const height = artH + margin * 2 + loop;
  const png = new PNG({ width, height });
  const holeCx = width / 2;
  const holeCy = 14;
  const holeR = 6;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (width * y + x) << 2;
      const inPlate = y >= loop && x >= 0 && x < width;
      const inLoop =
        x >= width / 2 - 14 &&
        x < width / 2 + 14 &&
        y >= 4 &&
        y < loop + 8;
      const inHole =
        (x - holeCx) * (x - holeCx) + (y - holeCy) * (y - holeCy) < holeR * holeR;
      if ((!inPlate && !inLoop) || inHole) {
        png.data[i] = 0;
        png.data[i + 1] = 0;
        png.data[i + 2] = 0;
        png.data[i + 3] = 0;
        continue;
      }

      let color = plate;
      if (
        source &&
        x >= margin &&
        x < margin + artW &&
        y >= loop + margin &&
        y < loop + margin + artH
      ) {
        const sx = Math.min(
          source.width - 1,
          Math.max(0, Math.floor(((x - margin) / artW) * source.width)),
        );
        const sy = Math.min(
          source.height - 1,
          Math.max(0, Math.floor(((y - loop - margin) / artH) * source.height)),
        );
        const si = (source.width * sy + sx) << 2;
        if ((source.data[si + 3] ?? 0) > 40) {
          color = [
            source.data[si] ?? plate[0],
            source.data[si + 1] ?? plate[1],
            source.data[si + 2] ?? plate[2],
          ];
        }
      }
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

    const { wrapped } = wrapManufacturablePrompt({
      prompt: request.prompt,
      style: request.style,
      hasSourceImage: Boolean(request.sourceImage),
      maxColors: request.maxColors,
      allowedColors: request.allowedColors,
    });
    const source = decodeSourcePng(request.sourceImage);
    const bytes = cornerPlateRequested(request.prompt)
      ? buildCornerPlatePng(request.style, request.allowedColors, source)
      : buildPlaceholderPng(request.style, request.allowedColors);
    return {
      bytes,
      mimeType: "image/png",
      model: `${DEV_ONLY_LABEL}/placeholder-v1`,
      provider: "dev_only_mock",
      revisedPrompt: `[${DEV_ONLY_LABEL}] ${wrapped}`,
      estimatedCostCents: 0,
    };
  }
}
