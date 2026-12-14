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
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { PNG } from "pngjs";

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
  const shape = input.shape === "shape" ? ("shape" as const) : ("contour" as const);
  const holePlacement =
    input.holePlacement === "left" ||
    input.holePlacement === "right" ||
    input.holePlacement === "bottom"
      ? input.holePlacement
      : ("top" as const);
  const cornerRoundness = Math.min(
    1,
    Math.max(
      0,
      typeof input.cornerRoundness === "number" ? input.cornerRoundness : 0.35,
    ),
  );
  // Decode quantized PNG → bake Contour/Shape plate + integrated loop.
  const decoded = PNG.sync.read(prepared.png);
  const baked = bakeKeychainPlatePng({
    rgba: decoded.data,
    width: decoded.width,
    height: decoded.height,
    shape,
    cornerRoundness,
    holePlacement,
  });

  const print = {
    widthMm: baked.widthMm,
    heightMm: baked.heightMm,
    thicknessMm,
    artworkHeightMm: clampArtworkHeightMm(
      PRINT_DEFAULTS.artworkHeightMm,
      thicknessMm,
    ),
    borderMm: clampBorderMm(PRINT_DEFAULTS.borderMm),
    holeDiameterMm: clampHoleDiameterMm(PRINT_DEFAULTS.holeDiameterMm),
    holePlacement: baked.holePlacement,
    shape: baked.shape,
    cornerRoundness: baked.cornerRoundness,
  };

  const snapshot = {
    conversionVersion: 3,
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
    plateBaked: true,
    warnings: prepared.warnings,
  };

  return {
    png: baked.png,
    width: baked.width,
    height: baked.height,
    colors: prepared.colors,
    warnings: prepared.warnings,
    backgroundRemoved: prepared.backgroundRemoved,
    maxColors: prepared.maxColors,
    print,
    snapshot,
  };
}
