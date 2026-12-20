/**
 * Customer studio instructions.
 * The first generation is driven by settings, not a free-text prompt.
 * After generation, optional change text is appended.
 */

import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { clampHoleDiameterMm } from "@/config/print-defaults";
import {
  DEFAULT_EDITOR_SETTINGS,
  type ShapeStyle,
} from "@/lib/studio/editor-settings";
import type { LoopSide } from "@/lib/preview/plate-geometry";

export const CUSTOMER_SHAPES = ["corner", "rounded", "contour"] as const;
export type CustomerShape = (typeof CUSTOMER_SHAPES)[number];

export const CUSTOMER_SHAPE_OPTIONS: { id: CustomerShape; label: string }[] = [
  { id: "corner", label: "Corner" },
  { id: "rounded", label: "Rounded" },
  { id: "contour", label: "Contour" },
];

export const CUSTOMER_LOOP_SIDES = ["top", "left", "right", "bottom"] as const;
export type CustomerLoopSide = (typeof CUSTOMER_LOOP_SIDES)[number];

export const CUSTOMER_LOOP_SIDE_OPTIONS: {
  id: CustomerLoopSide;
  label: string;
}[] = [
  { id: "top", label: "Top" },
  { id: "left", label: "Left" },
  { id: "right", label: "Right" },
  { id: "bottom", label: "Bottom" },
];

/** Previous studio defaults: top loop, 5 mm hole. */
export const DEFAULT_CUSTOMER_LOOP_SIDE: CustomerLoopSide =
  DEFAULT_EDITOR_SETTINGS.loopPosition;
export const DEFAULT_CUSTOMER_LOOP_DIAMETER_MM =
  DEFAULT_EDITOR_SETTINGS.loopDiameterMm;

export type StudioSettingsInput = {
  hasLogo: boolean;
  words?: string | null;
  shape: CustomerShape;
  backgroundName: string;
  backgroundHex: string;
  wordColorName?: string | null;
  wordColorHex?: string | null;
  loopSide?: CustomerLoopSide | LoopSide | string | null;
  loopDiameterMm?: number | string | null;
  changes?: string | null;
};

export function isCustomerShape(value: unknown): value is CustomerShape {
  return CUSTOMER_SHAPES.includes(value as CustomerShape);
}

export function isCustomerLoopSide(value: unknown): value is CustomerLoopSide {
  return CUSTOMER_LOOP_SIDES.includes(value as CustomerLoopSide);
}

export function resolveCustomerLoopSide(value: unknown): CustomerLoopSide {
  return isCustomerLoopSide(value) ? value : DEFAULT_CUSTOMER_LOOP_SIDE;
}

export function resolveCustomerLoopDiameterMm(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CUSTOMER_LOOP_DIAMETER_MM;
  }
  return clampHoleDiameterMm(parsed);
}

export function customerShapeToEditor(shape: CustomerShape): {
  shapeStyle: ShapeStyle;
  cornerRoundness: number;
  plateShape: "contour" | "shape";
} {
  if (shape === "corner") {
    return { shapeStyle: "square", cornerRoundness: 0, plateShape: "shape" };
  }
  if (shape === "rounded") {
    return {
      shapeStyle: "rounded_rectangle",
      cornerRoundness: 0.45,
      plateShape: "shape",
    };
  }
  return {
    shapeStyle: "natural_contour",
    cornerRoundness: 0.35,
    plateShape: "contour",
  };
}

export function resolveStoreColor(
  hex: string | null | undefined,
  inventory: readonly FilamentPaletteEntry[],
): { name: string; hex: string } {
  const snapped = snapHexToInventory(String(hex ?? ""), inventory);
  const match = inventory.find((entry) => {
    const candidate = (entry.hex ?? entry.colorHex ?? "").trim().toUpperCase();
    return candidate === snapped;
  });
  return {
    name: (match?.name ?? match?.colorName ?? "Color").trim() || "Color",
    hex: snapped,
  };
}

export function composeStudioInstructions(input: StudioSettingsInput): string {
  const words = input.words?.trim() ?? "";
  const changes = input.changes?.trim() ?? "";
  const loopSide = resolveCustomerLoopSide(input.loopSide);
  const loopDiameterMm = resolveCustomerLoopDiameterMm(input.loopDiameterMm);
  const shapeLabel =
    input.shape === "corner"
      ? "square plate with sharp corners"
      : input.shape === "rounded"
        ? "rounded rectangle plate"
        : "contour plate that follows the subject outline";

  const lines = [
    "Create a manufacturable keychain image from these customer settings.",
    input.hasLogo
      ? "Use the uploaded logo as the subject. Restyle it into a flat print-ready mark."
      : "No logo was uploaded. Design the keychain around the requested words.",
    words
      ? `Include these words exactly: "${words}".`
      : "No words were requested. Do not add lettering.",
    `Plate shape: ${shapeLabel}.`,
    `Background / base color: ${input.backgroundName} ${input.backgroundHex}. Fill the plate with this store color.`,
    "Assign logo and artwork colors automatically from the store colors. Do not ask the customer to pick logo colors.",
    "Every generated keychain must include one integrated hanging loop with a clear hole. Do not omit the loop.",
    `Loop side: ${loopSide}. Place the hanging loop on the ${loopSide} edge of the plate.`,
    `Loop diameter: ${loopDiameterMm} mm inner hole. Draw the loop to this size.`,
    "Draw only one hanging loop. Do not add a metal split ring or loose keychain hardware.",
  ];

  if (words) {
    const wordName = input.wordColorName?.trim() || input.backgroundName;
    const wordHex = input.wordColorHex?.trim() || input.backgroundHex;
    lines.push(`Word color: ${wordName} ${wordHex}. Draw the words in this store color.`);
  }

  if (changes) {
    lines.push(`Customer changes after the last generation: ${changes}`);
  }

  return lines.join("\n");
}

export function wordsMeetLimit(words: string, max = 48): boolean {
  return words.trim().length <= max;
}

/** A keychain needs a logo, words, or both. Blank settings must not generate. */
export function hasLogoOrWords(hasLogo: boolean, words?: string | null): boolean {
  return Boolean(hasLogo) || Boolean(words?.trim());
}

export type StudioLogoStamp = {
  name: string;
  size: number;
  lastModified: number;
} | null;

export type GeneratedStudioInputs = {
  logoKey: string;
  words: string;
};

export function studioLogoKey(file: StudioLogoStamp): string {
  if (!file) return "";
  return `${file.name}:${file.size}:${file.lastModified}`;
}

/** After a result, a new or different logo or words should offer Generate again. */
export function studioLogoOrWordsChanged(
  previous: GeneratedStudioInputs | null,
  current: GeneratedStudioInputs,
): boolean {
  if (!previous) return false;
  return (
    previous.logoKey !== current.logoKey ||
    previous.words.trim() !== current.words.trim()
  );
}
