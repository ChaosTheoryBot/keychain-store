import type { StudioStyle } from "@/config/studio";
import { PRINT_DEFAULTS } from "@/config/print-defaults";

/**
 * Wrap customer prompts so the in-house AI produces images that convert
 * cleanly through the automatic image-to-keychain stage (flat, bold,
 * few colors, clean silhouette). Reimplemented from first principles —
 * not copied from any third-party tool.
 */

const BASE_MANUFACTURING_RULES = [
  "Flat vector-like illustration for a small 3D-printed keychain charm.",
  "Bold shapes, clean silhouette, solid color fills, crisp outlines.",
  `Hard limit: at most ${PRINT_DEFAULTS.maxColors} distinct flat colors TOTAL — this counts the body/base, border, artwork regions, and any text as one shared palette (Bambu AMS 4 slots).`,
  "High contrast between regions; no gradients, soft shading, or photorealism.",
  "No tiny text, fine hairlines, busy textures, or photographic detail.",
  "Subject centered with clear outer boundary suitable for a cut outline.",
  "Transparent or plain light background; subject must separate cleanly.",
  "Sufficient region thickness so each color area survives small-scale printing.",
].join(" ");

const STYLE_HINTS: Record<StudioStyle, string> = {
  Cartoon: "Friendly cartoon character style with chunky outlines.",
  Minimal: "Minimal geometric icon style; as few shapes as possible.",
  "Bold outline": "Heavy black outlines with large flat color blocks.",
  "Flat illustration": "Modern flat illustration; poster-simple shapes.",
  Silhouette: "Strong filled silhouette with minimal interior detail.",
};

export type PromptWrapInput = {
  prompt: string;
  style: StudioStyle;
  /** True when the customer uploaded a logo/photo to restyle. */
  hasSourceImage?: boolean;
  maxColors?: number;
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
  const styleHint = STYLE_HINTS[input.style] ?? STYLE_HINTS.Cartoon;

  const colorRule = `Hard limit: at most ${maxColors} distinct flat colors TOTAL (body/base + border + artwork + text share this AMS budget).`;

  const mode = input.hasSourceImage
    ? [
        "Restyle the provided logo or image into a manufacturable keychain illustration.",
        "Preserve the recognizable subject/brand shapes; simplify ruthlessly.",
        "Do not copy photographic detail — rebuild as flat graphic shapes.",
      ].join(" ")
    : [
        "Create an original manufacturable keychain illustration from the user request.",
        "Invent a single clear subject suitable for a charm silhouette.",
      ].join(" ");

  const wrapped = [
    mode,
    styleHint,
    BASE_MANUFACTURING_RULES.replace(
      `Hard limit: at most ${PRINT_DEFAULTS.maxColors} distinct flat colors TOTAL — this counts the body/base, border, artwork regions, and any text as one shared palette (Bambu AMS 4 slots).`,
      colorRule,
    ),
    `Style preset: ${input.style}.`,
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
