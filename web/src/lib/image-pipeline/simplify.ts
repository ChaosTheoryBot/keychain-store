import { encodePng } from "@/lib/uploads/decode";
import { quantizeRgba } from "@/lib/image-pipeline/quantize";
import { quantizeToInventory } from "@/lib/image-pipeline/quantize-to-inventory";
import { enforceManufacturingTolerance } from "@/lib/image-pipeline/printability";
import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";
import {
  analyzeBackgroundRemoval,
  applyForegroundMask,
} from "@/lib/image-pipeline/background-mask";
import { luminance } from "@/lib/image-pipeline/color";
import type {
  FilamentColor,
  ManufacturableArtwork,
  PipelineWarning,
} from "@/lib/image-pipeline/types";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import { resolveMaxColors } from "@/config/studio";

export type SimplifyInput = {
  rgba: Uint8Array;
  width: number;
  height: number;
  maxColors?: number;
  inventory?: FilamentColor[];
  /** Corner flood-fill threshold for background removal (0–255 distance). */
  bgTolerance?: number;
  /**
   * When true (default), flood-fill light corner backgrounds to transparent.
   * Automatic conversion after image approval uses the safe default.
   */
  removeBackground?: boolean;
  /** Print width (mm) for 0.4 mm feature/gap scaling. */
  targetWidthMm?: number;
  /**
   * Uploaded logos: keep original foreground RGB. Only clear exterior
   * background. Do not quantize, thicken, or drop isolated pixels.
   */
  preserveOriginalPixels?: boolean;
  /** Customer-corrected foreground mask (1 = keep). Skips automatic cutout. */
  foregroundMask?: Uint8Array | null;
};

/**
 * Intermediate validation + simplification stage.
 * NEVER send raw AI images straight to 3D conversion — always run this first.
 *
 * Workers-compatible pure-TS path. Authoritative Pillow/OpenCV pipeline lives in
 * `manufacturing/src/keychain_image_prep` for the Python worker.
 */
export function prepareManufacturableArtwork(
  input: SimplifyInput,
): ManufacturableArtwork {
  const maxColors = resolveMaxColors(input.maxColors);
  const warnings: PipelineWarning[] = [];
  const shouldRemoveBg = input.removeBackground !== false;
  const preserve = Boolean(input.preserveOriginalPixels);

  let withBg: Uint8Array;
  let backgroundRemoved = false;
  if (input.foregroundMask && input.foregroundMask.length === input.width * input.height) {
    withBg = applyForegroundMask(
      input.rgba,
      input.foregroundMask,
      input.width,
      input.height,
    );
    backgroundRemoved = true;
  } else if (!shouldRemoveBg) {
    withBg = new Uint8Array(input.rgba);
  } else if (preserve) {
    const analysis = analyzeBackgroundRemoval(
      input.rgba,
      input.width,
      input.height,
      input.bgTolerance ?? 36,
    );
    if (analysis.ambiguous) {
      withBg = new Uint8Array(input.rgba);
      warnings.push({
        code: "background_ambiguous",
        message:
          analysis.reasons[0] ??
          "Background removal is uncertain. Review and correct the foreground mask before ordering.",
      });
    } else {
      withBg = analysis.rgba;
      backgroundRemoved = !analysis.hasTransparency || analysis.opaqueAfter < analysis.opaqueBefore;
      if (analysis.hasTransparency) backgroundRemoved = false;
    }
  } else {
    const masked = buildFilledSubjectMask(
      input.rgba,
      input.width,
      input.height,
      input.bgTolerance ?? 36,
    );
    withBg = masked.rgba;
    backgroundRemoved = true;
  }

  if (preserve) {
    return preserveUploadedArtwork({
      rgba: withBg,
      width: input.width,
      height: input.height,
      maxColors,
      warnings,
      backgroundRemoved,
    });
  }

  const cleaned = defringeAlphaHalos(
    cleanupEdges(withBg, input.width, input.height),
    input.width,
    input.height,
  );
  const printable = enforceManufacturingTolerance(
    cleaned,
    input.width,
    input.height,
    {
      targetWidthMm: input.targetWidthMm ?? PRINT_DEFAULTS.widthMm,
    },
  );
  warnings.push(...printable.warnings);
  const printableRgba = printable.rgba;

  const edgeRatio = estimateFineDetailRatio(
    printableRgba,
    input.width,
    input.height,
  );
  if (edgeRatio > 0.18) {
    warnings.push({
      code: "fine_detail",
      message:
        "Artwork has fine detail that may not reproduce cleanly at 0.4 mm nozzle size. Prefer bolder shapes.",
      detail: { edgeRatio },
    });
  }

  const inventory = input.inventory ?? [];
  let colors: ManufacturableArtwork["colors"];
  let finalRgba: Uint8Array;
  let uniqueBefore = 0;

  if (inventory.length > 0) {
    // Snap every opaque pixel to nearest owner stock, then keep ≤ maxColors.
    const snapped = quantizeToInventory(
      printableRgba,
      input.width,
      input.height,
      inventory,
      maxColors,
    );
    colors = snapped.colors;
    finalRgba = snapped.rgba;
    uniqueBefore = snapped.uniqueBefore;
  } else {
    const quantized = quantizeRgba(
      printableRgba,
      input.width,
      input.height,
      maxColors,
    );
    uniqueBefore = quantized.uniqueBefore;
    colors = quantized.palette.map((p) => ({
      hex: p.hex,
      filamentId: null as string | null,
      filamentName: null as string | null,
      pixelCount: p.count,
    }));
    finalRgba = quantized.rgba;
  }

  if (uniqueBefore > maxColors) {
    warnings.push({
      code: "too_many_colors",
      message: `Image had ~${uniqueBefore} color clusters; reduced to max ${maxColors} colors for printability.`,
      detail: { count: uniqueBefore, max: maxColors },
    });
  }

  if (colors.length >= 2) {
    const lums = colors.map((c) => {
      const n = Number.parseInt(c.hex.slice(1), 16);
      return luminance({
        r: (n >> 16) & 255,
        g: (n >> 8) & 255,
        b: n & 255,
      });
    });
    const spread = Math.max(...lums) - Math.min(...lums);
    if (spread < 40) {
      warnings.push({
        code: "low_contrast",
        message: "Mapped colors have low contrast; raised layers may be hard to see.",
      });
    }
  }

  const png = encodePng(finalRgba, input.width, input.height);

  return {
    width: input.width,
    height: input.height,
    rgba: finalRgba,
    png,
    colors,
    maxColors,
    warnings,
    backgroundRemoved: shouldRemoveBg,
  };
}

function uniqueOpaqueColors(
  rgba: Uint8Array,
): { hex: string; pixelCount: number }[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 32) continue;
    const hex = `#${[rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")}`.toUpperCase();
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex, pixelCount]) => ({ hex, pixelCount }));
}

function preserveUploadedArtwork(input: {
  rgba: Uint8Array;
  width: number;
  height: number;
  maxColors: number;
  warnings: PipelineWarning[];
  backgroundRemoved: boolean;
}): ManufacturableArtwork {
  const warnings = [...input.warnings];
  warnings.push({
    code: "logo_preserved",
    message:
      "Uploaded logo pixels were kept. Colors were not remapped and thin details were not rewritten.",
  });

  const unique = uniqueOpaqueColors(input.rgba);
  if (unique.length > input.maxColors) {
    warnings.push({
      code: "too_many_colors",
      message: `This logo uses ${unique.length} colors. The preview keeps the original pixels; printing may need a later color plan.`,
      detail: { count: unique.length, max: input.maxColors },
    });
  }

  const edgeRatio = estimateFineDetailRatio(
    input.rgba,
    input.width,
    input.height,
  );
  if (edgeRatio > 0.18) {
    warnings.push({
      code: "fine_detail",
      message:
        "Artwork has fine detail that may not reproduce cleanly at 0.4 mm nozzle size. Prefer bolder shapes.",
      detail: { edgeRatio },
    });
  }

  const colors = unique.slice(0, Math.max(unique.length, 1)).map((c) => ({
    hex: c.hex,
    filamentId: null as string | null,
    filamentName: null as string | null,
    pixelCount: c.pixelCount,
  }));

  return {
    width: input.width,
    height: input.height,
    rgba: input.rgba,
    png: encodePng(input.rgba, input.width, input.height),
    colors,
    maxColors: input.maxColors,
    warnings,
    backgroundRemoved: input.backgroundRemoved,
  };
}

function isBackdrop(r: number, g: number, b: number): boolean {
  // Avoid wiping solid-color subjects whose corners match the fill color.
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  return min >= 220 || (max - min < 18 && min >= 200);
}

/** Flood-fill from corners to mark background transparent. */
export function removeCornerBackground(
  rgba: Uint8Array,
  width: number,
  height: number,
  tolerance: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  const visited = new Uint8Array(width * height);
  const seeds = [
    0,
    width - 1,
    (height - 1) * width,
    (height - 1) * width + (width - 1),
  ];

  const sample = (idx: number) => ({
    r: out[idx * 4]!,
    g: out[idx * 4 + 1]!,
    b: out[idx * 4 + 2]!,
  });

  for (const seed of seeds) {
    const target = sample(seed);
    if (!isBackdrop(target.r, target.g, target.b)) continue;
    const stack = [seed];
    while (stack.length) {
      const i = stack.pop()!;
      if (visited[i]) continue;
      visited[i] = 1;
      const c = sample(i);
      const dr = c.r - target.r;
      const dg = c.g - target.g;
      const db = c.b - target.b;
      if (Math.sqrt(dr * dr + dg * dg + db * db) > tolerance) continue;
      out[i * 4 + 3] = 0;
      const x = i % width;
      const y = Math.floor(i / width);
      if (x > 0) stack.push(i - 1);
      if (x < width - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - width);
      if (y < height - 1) stack.push(i + width);
    }
  }

  return out;
}

/**
 * Hard-cut soft alpha fringes / light halos left by AI or flood-fill so
 * saved PNGs have crisp transparent backgrounds (no milky edges).
 */
export function defringeAlphaHalos(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = out[i + 3] ?? 0;
      if (a === 0) continue;
      if (a < 96) {
        out[i + 3] = 0;
        continue;
      }
      const r = out[i] ?? 0;
      const g = out[i + 1] ?? 0;
      const b = out[i + 2] ?? 0;
      const min = Math.min(r, g, b);
      let clearNeighbors = 0;
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          clearNeighbors++;
          continue;
        }
        if ((out[((ny * width + nx) * 4) + 3] ?? 0) < 32) clearNeighbors++;
      }
      // Light fringe against clear pixels → drop (kills gray/white halos).
      if (clearNeighbors >= 1 && min >= 200 && a < 240) {
        out[i + 3] = 0;
        continue;
      }
      // Snap remaining soft subject edges to solid (print-friendly).
      if (a < 255) out[i + 3] = 255;
    }
  }
  return out;
}

/** Morphological-ish edge cleanup: drop isolated opaque speckles. */
export function cleanupEdges(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if ((out[i * 4 + 3] ?? 0) < 32) continue;
      let opaqueNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const n = (y + dy) * width + (x + dx);
          if ((out[n * 4 + 3] ?? 0) >= 32) opaqueNeighbors++;
        }
      }
      if (opaqueNeighbors <= 1) {
        out[i * 4 + 3] = 0;
      }
    }
  }
  return out;
}

/** Fraction of opaque pixels that differ from a neighbor (proxy for fine detail). */
export function estimateFineDetailRatio(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  let opaque = 0;
  let edges = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      const a = rgba[i * 4 + 3] ?? 0;
      if (a < 32) continue;
      opaque++;
      const right = ((y * width + (x + 1)) * 4) | 0;
      const down = (((y + 1) * width + x) * 4) | 0;
      const dr =
        Math.abs(rgba[i * 4]! - rgba[right]!) +
        Math.abs(rgba[i * 4 + 1]! - rgba[right + 1]!) +
        Math.abs(rgba[i * 4 + 2]! - rgba[right + 2]!);
      const dd =
        Math.abs(rgba[i * 4]! - rgba[down]!) +
        Math.abs(rgba[i * 4 + 1]! - rgba[down + 1]!) +
        Math.abs(rgba[i * 4 + 2]! - rgba[down + 2]!);
      if (dr > 60 || dd > 60) edges++;
    }
  }
  return opaque === 0 ? 0 : edges / opaque;
}
