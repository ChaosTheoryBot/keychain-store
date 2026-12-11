/**
 * Automatic image-to-keychain conversion after the customer approves an image.
 * Applies MakerWorld-like steps with safe P1S defaults — not a manual CAD tool.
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
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";

export type ConversionInput = {
  rgba: Uint8Array;
  width: number;
  height: number;
  maxColors?: number;
  inventory?: FilamentColor[];
  /** Default true — automatic background removal after image approval. */
  removeBackground?: boolean;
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
    finish: "flat" | "embossed" | "deep_embossed";
    artworkHeightMm: number;
    borderMm: number;
    holeDiameterMm: number;
    holePlacement: "top_center" | "left_side" | "right_side";
    shape: "silhouette" | "custom_contour" | "circle" | "square" | "rectangle";
  };
  /** Snapshot stored on the design for configure + manufacturing. */
  snapshot: Record<string, unknown>;
};

export function convertApprovedImageToKeychain(
  input: ConversionInput,
): KeychainConversion {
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
  });

  const thicknessMm = PRINT_DEFAULTS.thicknessMm;
  const print = {
    widthMm: PRINT_DEFAULTS.widthMm,
    heightMm: PRINT_DEFAULTS.heightMm,
    thicknessMm,
    /** Embossed default — configure finish may override without AI regen. */
    finish: "embossed" as const,
    artworkHeightMm: clampArtworkHeightMm(
      PRINT_DEFAULTS.artworkHeightMm,
      thicknessMm,
    ),
    borderMm: clampBorderMm(PRINT_DEFAULTS.borderMm),
    holeDiameterMm: clampHoleDiameterMm(PRINT_DEFAULTS.holeDiameterMm),
    holePlacement: "top_center" as const,
    shape: "silhouette" as const,
  };

  const snapshot = {
    conversionVersion: 1,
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
    finish: print.finish,
    artworkHeightMm: print.artworkHeightMm,
    regionOverrides: {},
    borderMm: print.borderMm,
    holeDiameterMm: print.holeDiameterMm,
    holePlacement: print.holePlacement,
    shape: print.shape,
    warnings: prepared.warnings,
  };

  return {
    png: prepared.png,
    width: prepared.width,
    height: prepared.height,
    colors: prepared.colors,
    warnings: prepared.warnings,
    backgroundRemoved: prepared.backgroundRemoved,
    maxColors: prepared.maxColors,
    print,
    snapshot,
  };
}
