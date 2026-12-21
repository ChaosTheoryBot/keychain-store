import {
  DEFAULT_STUDIO_STYLE,
  type StudioStyle,
} from "@/config/studio";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import {
  FILAMENT_INVENTORY,
  formatAllowedColorList,
  type FilamentPaletteEntry,
} from "@/config/filament-inventory";

/**
 * Wrap customer prompts so the in-house AI produces images that convert
 * cleanly through the automatic image-to-keychain stage (flat, bold,
 * few colors, clean silhouette). Reimplemented from first principles —
 * not copied from any third-party tool.
 *
 * Print-friendly manufacturing rules are ALWAYS enforced, regardless of
 * which Style chip is selected. Style hints only adjust graphic treatment;
 * they never relax flat-color / no-gradient / die-cut constraints.
 * If the customer asks for a cartoonier (or any other) look in their text
 * prompt, that request is preserved in "User request" and should be honored
 * within the print-friendly rules.
 */

const BASE_MANUFACTURING_RULES = [
  "ALWAYS print-friendly for a small 3D-printed keychain charm, regardless of style preset.",
  "Flat solid colors only — vector-like edges, no gradients, no soft shading, no photorealism, no drop shadows, no glow.",
  "Bold shapes, clean silhouette, crisp outlines, die-cut friendly outer boundary.",
  `Hard limit: at most ${PRINT_DEFAULTS.maxColors} distinct flat colors TOTAL — this counts the body/base, border, artwork regions, and any text as one shared palette (Bambu AMS 4 slots).`,
  "High contrast between regions; limited palette; merge near-duplicates into solid fills.",
  "No fine hairlines, busy textures, hatching, or photographic detail. Keep lettering that is already in a reference logo, and make that lettering bold and readable. Do not invent extra tiny text.",
  "Subject centered with a clear outer boundary suitable for a cut outline / die-cut plate.",
  "Fully transparent background (PNG alpha) — no gray/white plate, no shadows, no floor, no vignette, no scene. Subject only on clear alpha.",
  `Every keychain image must include one integrated hanging loop with a clear hole about ${PRINT_DEFAULTS.holeDiameterMm} mm across so a standard key ring slides through easily. Follow the requested loop side. Do not omit the loop. Do not draw a separate metal split ring or loose keychain hardware.`,
  "If a border is requested, draw it on the outside of the plate and loop. Keep the hole the same size. Do not let the border shrink the hole.",
  "Do NOT draw a thick decorative outer border meant to look like a finished keychain edge unless the user's logo already includes that border as part of the mark or a border was requested.",
  "Keep lettering and banners as distinct solid color regions (do not merge text into the body color).",
  "Sufficient region thickness so each color area survives small-scale printing.",
  "If the user asks for a cartoonier, playful, or illustrated look in their request, interpret that within these flat solid-color print rules — never add gradients, soft shading, or photoreal detail.",
].join(" ");

/** Professional style treatments — all stay inside print-friendly rules. */
const STYLE_HINTS: Record<StudioStyle, string> = {
  "Clean logo":
    "Clean professional logo mark: polished brand emblem, balanced geometry, solid fills, restrained detail.",
  "Bold outline":
    "Heavy high-contrast outlines with large flat color blocks; strong graphic poster look.",
  "Flat vector":
    "Flat vector graphic: poster-simple shapes, even fills, no interior noise.",
  "Minimal line":
    "Minimal line / geometric icon: as few shapes as possible, thin-but-printable strokes, lots of clear space.",
  Silhouette:
    "Strong filled silhouette with minimal interior detail; one dominant solid mass.",
  Emblem:
    "Emblem / badge composition: centered crest-like mark suitable for a die-cut charm, still flat and solid-color.",
};

export type PromptWrapInput = {
  prompt: string;
  style: StudioStyle;
  /** True when the customer uploaded a logo/photo to restyle. */
  hasSourceImage?: boolean;
  maxColors?: number;
  /** Only these store colors may appear in the generated image. */
  allowedColors?: readonly FilamentPaletteEntry[];
};

export type WrappedPrompt = {
  /** Full prompt sent to the image model. */
  wrapped: string;
  /** Customer-facing summary of steering rules. */
  steeringSummary: string;
};

/**
 * Build the model prompt from the customer's words + manufacturability wrap.
 */
export function wrapManufacturablePrompt(input: PromptWrapInput): WrappedPrompt {
  const user = input.prompt.trim();
  const maxColors = clampColors(input.maxColors);
  const style = input.style in STYLE_HINTS ? input.style : DEFAULT_STUDIO_STYLE;
  const styleHint = STYLE_HINTS[style];

  const colorRule = `Hard limit: at most ${maxColors} distinct flat colors TOTAL (body/base + border + artwork + text share this AMS budget).`;
  const allowed = formatAllowedColorList(
    input.allowedColors?.length ? input.allowedColors : FILAMENT_INVENTORY,
  );
  const inventoryRule = [
    `Use ONLY these store colors: ${allowed}.`,
    "Do not invent, mix, or introduce any other color, tint, shade, or metallic.",
    "If the user asks for a color that is not in this list, replace it with the nearest listed store color.",
    "Never add any hue that is not in this store color list.",
  ].join(" ");

  const mode = input.hasSourceImage
    ? [
        "Create a manufacturable keychain image from the provided reference artwork and the user request.",
        "The whole reference image is the logo. Recognize and keep every word, letter, graphic, and color region in that logo, including small accent areas. Do not drop the wordmark and keep only the icon. Do not remove a logo color that fits in the color limit.",
        "Remove the uploaded logo background. Do not keep a white, gray, photo, or contrasting preview plate from the reference. Place the logo on the chosen keychain plate color. Delete trademark signs such as ®, ©, and ™, including the same marks drawn as tiny details, because they cannot print. Keep the words and the graphic.",
        "Follow the user's described subject and any requested changes.",
        "The result must be an AI-generated image, not a raw copy of the upload.",
      ].join(" ")
    : [
        "Create an original manufacturable keychain illustration from the user request.",
        "Follow the user's described subject exactly (any company logo, mascot, pet, icon, or idea — not a fixed default subject).",
        "Invent only what the user asked for; one clear subject suitable for a charm silhouette.",
      ].join(" ");

  const wrapped = [
    mode,
    styleHint,
    BASE_MANUFACTURING_RULES.replace(
      `Hard limit: at most ${PRINT_DEFAULTS.maxColors} distinct flat colors TOTAL — this counts the body/base, border, artwork regions, and any text as one shared palette (Bambu AMS 4 slots).`,
      colorRule,
    ),
    inventoryRule,
    `Style preset: ${style}.`,
    `User request: ${user}`,
  ].join("\n\n");

  return {
    wrapped,
    steeringSummary: `Steered for flat, bold, ≤${maxColors}-color (AMS total) clean-silhouette conversion.`,
  };
}

function clampColors(value?: number): number {
  if (typeof value === "number" && value >= 1 && value <= PRINT_DEFAULTS.maxColors) {
    return value;
  }
  return PRINT_DEFAULTS.maxColors;
}
