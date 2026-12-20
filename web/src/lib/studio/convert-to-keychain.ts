/**
 * Automatic image-to-keychain conversion after the customer approves an image.
 * Applies MakerWorld-like steps with safe P1S defaults — not a manual CAD tool.
 * Contour mode prefers the AI Contour pipeline (mask + vision approve) with
 * geometric silhouette fallback when AI is unavailable or not approved.
 */

import {
  PRINT_DEFAULTS,
  clampArtworkHeightMm,
  clampBorderMm,
  clampHoleDiameterMm,
} from "@/config/print-defaults";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import type {
  FilamentColor,
  MappedColor,
  PipelineWarning,
} from "@/lib/image-pipeline/types";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import {
  runAiContourPipeline,
  type AiContourResult,
} from "@/lib/studio/ai-contour";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { PNG } from "pngjs";
import type { StoredDesignAnalysis } from "@/lib/studio/design-analysis";
import {
  normalizeEditorSettings,
  roundnessFromStyle,
  shapeModeFromStyle,
  type EditorSettings,
} from "@/lib/studio/editor-settings";
import { parseHexColor } from "@/lib/studio/design-analysis/defaults";

export type ConversionInput = {
  rgba: Uint8Array;
  width: number;
  height: number;
  maxColors?: number;
  inventory?: FilamentColor[];
  /** Default true — automatic background removal after image approval. */
  removeBackground?: boolean;
  /** Customer plate mode from Studio (Contour vs Shape). */
  shape?: "contour" | "shape";
  /** 0 = square, 1 = pill/circle — Shape mode only. */
  cornerRoundness?: number;
  /** Ring / loop side. */
  holePlacement?: "top" | "left" | "right" | "bottom";
  /**
   * Skip OpenAI Contour (tests / explicit geometric). Shape mode ignores this.
   */
  forceGeometricContour?: boolean;
  /** Reuse a previously approved Contour bake (must match loop side). */
  precomputedContour?: AiContourResult | null;
  /** Uploaded logos: keep original foreground pixels through conversion. */
  preserveOriginalPixels?: boolean;
  /** Customer editor knobs from Studio. */
  editorSettings?: Partial<EditorSettings> | null;
  cachedAnalysis?: StoredDesignAnalysis | null;
  foregroundMask?: Uint8Array | null;
  /** Store colors that must stay when they fit in the color budget. */
  requiredColors?: readonly string[];
};

export type KeychainConversion = {
  /** Quantized manufacturable PNG bytes. */
  png: Buffer;
  width: number;
  height: number;
  colors: MappedColor[];
  warnings: PipelineWarning[];
  backgroundRemoved: boolean;
  maxColors: number;
  /** Safe automatic print settings (customer may override size/ring/text/colors only). */
  print: {
    widthMm: number;
    heightMm: number;
    thicknessMm: number;
    artworkHeightMm: number;
    borderMm: number;
    holeDiameterMm: number;
    holePlacement: "top" | "left" | "right" | "bottom";
    shape: "contour" | "shape";
    cornerRoundness: number;
  };
  /** Snapshot stored on the design for configure + manufacturing. */
  snapshot: Record<string, unknown>;
  /** Contour AI metadata when shape === contour. */
  aiContour?: AiContourResult | null;
};

/**
 * Sync conversion — Contour uses geometric bake only.
 * Prefer {@link convertApprovedImageToKeychainAsync} in Studio Contour mode.
 */
export function convertApprovedImageToKeychain(
  input: ConversionInput,
): KeychainConversion {
  return bakeConversion(input, null);
}

/**
 * Async conversion — Contour runs AI generate/approve with geometric fallback.
 * Shape mode is unchanged (no AI Contour).
 */
export async function convertApprovedImageToKeychainAsync(
  input: ConversionInput,
): Promise<KeychainConversion> {
  const editor = input.editorSettings
    ? normalizeEditorSettings(input.editorSettings, input.inventory)
    : null;
  const shape = editor
    ? shapeModeFromStyle(editor.shapeStyle)
    : input.shape === "shape"
      ? "shape"
      : "contour";
  if (shape !== "contour" && !editor) {
    return bakeConversion(input, null);
  }

  const maxColors = input.maxColors ?? PRINT_DEFAULTS.maxColors;
  const inventory = input.inventory?.length
    ? input.inventory
    : DEFAULT_FILAMENT_INVENTORY;
  const prepared = prepareManufacturableArtwork({
    rgba: input.rgba,
    width: input.width,
    height: input.height,
    maxColors,
    inventory,
    removeBackground: input.removeBackground ?? PRINT_DEFAULTS.removeBackground,
    preserveOriginalPixels: Boolean(input.preserveOriginalPixels),
    foregroundMask: input.foregroundMask,
    requiredColors: input.requiredColors,
  });
  const decoded = PNG.sync.read(prepared.png);
  const holePlacement =
    input.holePlacement === "left" ||
    input.holePlacement === "right" ||
    input.holePlacement === "bottom" ||
    input.holePlacement === "top"
      ? input.holePlacement
      : input.width >= input.height * 1.2
        ? ("left" as const)
        : ("top" as const);

  let aiContour: AiContourResult | null = null;
  if (
    input.precomputedContour &&
    input.precomputedContour.holePlacement ===
      (editor?.loopPosition ?? holePlacement)
  ) {
    aiContour = input.precomputedContour;
  } else {
    aiContour = await runAiContourPipeline({
      logoRgba: Uint8Array.from(decoded.data),
      logoWidth: decoded.width,
      logoHeight: decoded.height,
      holePlacement: editor?.loopPosition ?? holePlacement,
      forceGeometric: Boolean(input.forceGeometricContour),
      preserveOriginalPixels: Boolean(input.preserveOriginalPixels),
      editorSettings: editor,
      cachedAnalysis: input.cachedAnalysis,
      inventory: input.inventory,
    });
  }

  return bakeConversion(
    {
      ...input,
      shape,
      // Artwork already prepared — pass through via precomputed path below.
    },
    aiContour,
    prepared,
  );
}

function bakeConversion(
  input: ConversionInput,
  aiContour: AiContourResult | null,
  preparedIn?: ReturnType<typeof prepareManufacturableArtwork>,
): KeychainConversion {
  const maxColors = input.maxColors ?? PRINT_DEFAULTS.maxColors;
  const inventory = input.inventory?.length
    ? input.inventory
    : DEFAULT_FILAMENT_INVENTORY;

  const prepared =
    preparedIn ??
    prepareManufacturableArtwork({
      rgba: input.rgba,
      width: input.width,
      height: input.height,
      maxColors,
      inventory,
      removeBackground:
        input.removeBackground ?? PRINT_DEFAULTS.removeBackground,
      preserveOriginalPixels: Boolean(input.preserveOriginalPixels),
      foregroundMask: input.foregroundMask,
      requiredColors: input.requiredColors,
    });

  const thicknessMm = PRINT_DEFAULTS.thicknessMm;
  const shape = input.shape === "shape" ? ("shape" as const) : ("contour" as const);
  const holePlacement =
    input.holePlacement === "left" ||
    input.holePlacement === "right" ||
    input.holePlacement === "bottom" ||
    input.holePlacement === "top"
      ? input.holePlacement
      : input.width >= input.height * 1.2
        ? ("left" as const)
        : ("top" as const);
  const cornerRoundness = Math.min(
    1,
    Math.max(
      0,
      typeof input.cornerRoundness === "number" ? input.cornerRoundness : 0.35,
    ),
  );

  let png: Buffer;
  let width: number;
  let height: number;
  let widthMm: number;
  let heightMm: number;
  let bakedHole = holePlacement;
  let bakedShape: "contour" | "shape" = shape;
  let bakedRoundness = cornerRoundness;

  const editor = input.editorSettings
    ? normalizeEditorSettings(input.editorSettings, input.inventory)
    : null;
  if (aiContour) {
    png = aiContour.png;
    width = aiContour.width;
    height = aiContour.height;
    widthMm = aiContour.widthMm;
    heightMm = aiContour.heightMm;
    bakedHole = aiContour.holePlacement;
    bakedShape = shape;
    bakedRoundness = editor
      ? roundnessFromStyle(editor.shapeStyle, editor.cornerRoundness)
      : cornerRoundness;
  } else {
    const decoded = PNG.sync.read(prepared.png);
    const backing = editor ? parseHexColor(editor.backingColor) : null;
    const baked = bakeKeychainPlatePng({
      rgba: decoded.data,
      width: decoded.width,
      height: decoded.height,
      shape: editor ? shapeModeFromStyle(editor.shapeStyle) : shape,
      cornerRoundness: editor
        ? roundnessFromStyle(editor.shapeStyle, editor.cornerRoundness)
        : cornerRoundness,
      holePlacement: editor?.loopPosition ?? holePlacement,
      preserveOriginalPixels: Boolean(input.preserveOriginalPixels),
      marginMm: editor?.contourThicknessMm,
      maxBodyMm: editor?.sizeMm,
      holeDiameterMm: editor?.loopDiameterMm,
      backingColor: backing ?? undefined,
      borderColor:
        editor?.borderEnabled && parseHexColor(editor.borderColor)
          ? parseHexColor(editor.borderColor)
          : null,
      bridgeWidthMm: editor?.bridgeThicknessMm,
      smoothness: editor?.smoothness,
      simplifyContour: editor?.shapeStyle === "simplified_contour",
    });
    png = baked.png;
    width = baked.width;
    height = baked.height;
    widthMm = baked.widthMm;
    heightMm = baked.heightMm;
    bakedHole = baked.holePlacement;
    bakedShape = baked.shape;
    bakedRoundness = baked.cornerRoundness;
  }

  const print = {
    widthMm,
    heightMm,
    thicknessMm,
    artworkHeightMm: clampArtworkHeightMm(
      PRINT_DEFAULTS.artworkHeightMm,
      thicknessMm,
    ),
    borderMm: clampBorderMm(
      aiContour?.marginMm ?? PRINT_DEFAULTS.borderMm,
    ),
    holeDiameterMm: clampHoleDiameterMm(
      editor?.loopDiameterMm ?? PRINT_DEFAULTS.holeDiameterMm,
    ),
    holePlacement: bakedHole,
    shape: bakedShape,
    cornerRoundness: bakedRoundness,
  };

  const snapshot = {
    conversionVersion: 4,
    convertedAt: new Date().toISOString(),
    maxColors: prepared.maxColors,
    backgroundRemoved: prepared.backgroundRemoved,
    palette: prepared.colors.map((c) => ({
      hex: c.hex,
      filamentId: c.filamentId,
      filamentName: c.filamentName,
    })),
    size: {
      widthMm: print.widthMm,
      heightMm: print.heightMm,
      thicknessMm: print.thicknessMm,
    },
    artworkHeightMm: print.artworkHeightMm,
    borderMm: print.borderMm,
    holeDiameterMm: print.holeDiameterMm,
    holePlacement: print.holePlacement,
    shape: print.shape,
    cornerRoundness: print.cornerRoundness,
    editorSettings: editor,
    plateBaked: true,
    warnings: prepared.warnings,
    aiContour: aiContour
      ? {
          source: aiContour.source,
          usedFallback: aiContour.usedFallback,
          userNote: aiContour.userNote,
          bestScore: aiContour.bestScore,
          attempts: aiContour.attempts.length,
          attemptDetails: aiContour.attempts,
          totalLatencyMs: aiContour.totalLatencyMs,
          totalCostCents: aiContour.totalCostCents,
        }
      : null,
  };

  return {
    png,
    width,
    height,
    colors: prepared.colors,
    warnings: prepared.warnings,
    backgroundRemoved: prepared.backgroundRemoved,
    maxColors: prepared.maxColors,
    print,
    snapshot,
    aiContour,
  };
}
