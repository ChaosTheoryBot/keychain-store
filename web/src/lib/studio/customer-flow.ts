/**
 * Customer studio instructions.
 * The first generation is driven by settings, not a free-text prompt.
 * After generation, optional change text is appended.
 */

import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import type { ShapeStyle } from "@/lib/studio/editor-settings";

export const CUSTOMER_SHAPES = ["corner", "rounded", "contour"] as const;
export type CustomerShape = (typeof CUSTOMER_SHAPES)[number];

export const CUSTOMER_SHAPE_OPTIONS: { id: CustomerShape; label: string }[] = [
  { id: "corner", label: "Corner" },
  { id: "rounded", label: "Rounded" },
  { id: "contour", label: "Contour" },
];

export type StudioSettingsInput = {
  hasLogo: boolean;
  words?: string | null;
  shape: CustomerShape;
  backgroundName: string;
  backgroundHex: string;
  wordColorName?: string | null;
  wordColorHex?: string | null;
  changes?: string | null;
};

export function isCustomerShape(value: unknown): value is CustomerShape {
  return CUSTOMER_SHAPES.includes(value as CustomerShape);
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
