/**
 * Customer studio instructions.
 * The first generation is driven by settings, not a free-text prompt.
 * After generation, optional change text is appended.
 */

import {
  snapHexToInventory,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";
import { clampHoleDiameterMm, PRINT_DEFAULTS } from "@/config/print-defaults";
import {
  DEFAULT_EDITOR_SETTINGS,
  type ShapeStyle,
} from "@/lib/studio/editor-settings";
import {
  isLoopCorner,
  parseLoopSide,
  type LoopSide,
} from "@/lib/preview/plate-geometry";

export const CUSTOMER_SHAPES = ["corner", "rounded", "contour"] as const;
export type CustomerShape = (typeof CUSTOMER_SHAPES)[number];

export const CUSTOMER_SHAPE_OPTIONS: { id: CustomerShape; label: string }[] = [
  { id: "corner", label: "Corner" },
  { id: "rounded", label: "Rounded" },
  { id: "contour", label: "Contour" },
];

export const CUSTOMER_LOOP_SIDES = [
  "top",
  "left",
  "right",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
] as const;
export type CustomerLoopSide = (typeof CUSTOMER_LOOP_SIDES)[number];

export const CUSTOMER_LOOP_SIDE_OPTIONS: {
  id: CustomerLoopSide;
  label: string;
}[] = [
  { id: "top", label: "Top" },
  { id: "left", label: "Left" },
  { id: "right", label: "Right" },
  { id: "bottom", label: "Bottom" },
  { id: "top_left", label: "Top left" },
  { id: "top_right", label: "Top right" },
  { id: "bottom_left", label: "Bottom left" },
  { id: "bottom_right", label: "Bottom right" },
];

/** Studio defaults: top loop, owner hole size. Customers do not choose diameter. */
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
  logoWidthPx?: number | null;
  logoHeightPx?: number | null;
  borderEnabled?: boolean;
  borderName?: string | null;
  borderHex?: string | null;
  designColors?: readonly string[] | null;
  logoWordColorName?: string | null;
  logoWordColorHex?: string | null;
  changes?: string | null;
};

export function isCustomerShape(value: unknown): value is CustomerShape {
  return CUSTOMER_SHAPES.includes(value as CustomerShape);
}

export function isCustomerLoopSide(value: unknown): value is CustomerLoopSide {
  return CUSTOMER_LOOP_SIDES.includes(value as CustomerLoopSide);
}

export function resolveCustomerLoopSide(value: unknown): CustomerLoopSide {
  const parsed = parseLoopSide(typeof value === "string" ? value : null);
  return parsed ?? DEFAULT_CUSTOMER_LOOP_SIDE;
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
  const logoWidthPx =
    typeof input.logoWidthPx === "number" && input.logoWidthPx > 0
      ? Math.round(input.logoWidthPx)
      : null;
  const logoHeightPx =
    typeof input.logoHeightPx === "number" && input.logoHeightPx > 0
      ? Math.round(input.logoHeightPx)
      : null;
  const logoSizeNote =
    logoWidthPx && logoHeightPx
      ? ` The uploaded logo is ${logoWidthPx} by ${logoHeightPx} pixels.`
      : "";
  const shapeLabel =
    input.shape === "corner"
      ? input.hasLogo
        ? `rectangle plate with sharp corners, sized to the uploaded logo's width, height, and proportions.${logoSizeNote} A wide logo needs a wide plate and a tall logo needs a tall plate. Do not make the plate square unless the logo itself is square.`
        : "rectangle plate with sharp corners, sized to the requested words. Do not make the plate square unless the words themselves form a square."
      : input.shape === "rounded"
        ? "rounded rectangle plate"
        : "contour plate that follows the subject outline";

  const lines = [
    "Create a manufacturable keychain image from these customer settings.",
    input.hasLogo
      ? "Use the uploaded logo as the subject. The whole uploaded file is the logo. Keep every word, letter, and graphic in that file. Do not drop lettering that is part of the logo. Remove any remaining background from the uploaded logo and place the logo on the chosen plate color. Do not keep a white, gray, photo, or preview-plate background from the upload. Delete trademark signs such as ®, ©, and ™, including tiny drawn marks, because they are too small to print. Keep the words and the graphic."
      : "No logo was uploaded. Design the keychain around the requested words.",
    words
      ? `Include these additional words exactly: "${words}".`
      : input.hasLogo
        ? "No extra words were typed. Still keep every word that is already in the uploaded logo."
        : "No words were requested. Do not add lettering.",
    `Plate shape: ${shapeLabel}.`,
    `Background / base color: ${input.backgroundName} ${input.backgroundHex}. Fill the plate with this store color.`,
    input.borderEnabled
      ? `Add a border in ${input.borderName ?? "the chosen store color"} ${input.borderHex ?? ""}.`.trim()
      : "Do not add a separate border.",
    "Use only store colors. The whole keychain may use at most 4 colors total, counting background, border, logo, and words.",
    input.designColors?.length
      ? `Use only these design colors: ${input.designColors.join(", ")}.`
      : "Assign any remaining artwork colors from the store colors without exceeding 4 colors total.",
    input.hasLogo
      ? "Keep every color region from the uploaded logo, including small accent areas such as window panes. If a logo color fits in the 4-color limit, draw that region in its store color. Do not replace it with the plate or body color."
      : "Keep every requested color region that fits in the 4-color limit.",
    "Every generated keychain must include one integrated hanging loop with a clear hole. Do not omit the loop.",
    isLoopCorner(loopSide)
      ? `Loop side: ${loopSide}. Place the hanging loop on the ${loopSide.replace("_", "-")} corner of the plate, not centered on an edge.`
      : `Loop side: ${loopSide}. Place the hanging loop on the ${loopSide} edge of the plate.`,
    `The hanging loop hole must be about ${PRINT_DEFAULTS.holeDiameterMm} mm across so a standard key ring slides through easily. Draw a generous round hole, not a small pinprick.`,
    "If you add a border, put the border on the outside of the plate and loop. Keep the hole the same size. Do not let the border shrink the hole.",
    "Draw only one hanging loop. Do not add a metal split ring or loose keychain hardware.",
  ];

  if (input.logoWordColorHex) {
    const logoWordName = input.logoWordColorName?.trim() || "the chosen store color";
    lines.push(
      `Logo word color: ${logoWordName} ${input.logoWordColorHex}. Draw the words that are part of the uploaded logo in this store color so they stay readable and the design stays within 4 colors.`,
    );
  }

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
  shape: string;
  loopSide: string;
  backgroundColor: string;
  wordColor: string;
  borderEnabled: boolean;
  borderColor: string;
};

export function studioLogoKey(file: StudioLogoStamp): string {
  if (!file) return "";
  return `${file.name}:${file.size}:${file.lastModified}`;
}

/** After a result, any design change should offer Generate again. */
export function studioDesignInputsChanged(
  previous: GeneratedStudioInputs | null,
  current: GeneratedStudioInputs,
): boolean {
  if (!previous) return false;
  return (
    previous.logoKey !== current.logoKey ||
    previous.words.trim() !== current.words.trim() ||
    previous.shape !== current.shape ||
    previous.loopSide !== current.loopSide ||
    previous.backgroundColor.toUpperCase() !==
      current.backgroundColor.toUpperCase() ||
    previous.wordColor.toUpperCase() !== current.wordColor.toUpperCase() ||
    previous.borderEnabled !== current.borderEnabled ||
    previous.borderColor.toUpperCase() !== current.borderColor.toUpperCase()
  );
}

/** @deprecated Use studioDesignInputsChanged. Kept for the earlier logo/words check. */
export function studioLogoOrWordsChanged(
  previous: GeneratedStudioInputs | null,
  current: Pick<GeneratedStudioInputs, "logoKey" | "words">,
): boolean {
  if (!previous) return false;
  return (
    previous.logoKey !== current.logoKey ||
    previous.words.trim() !== current.words.trim()
  );
}
