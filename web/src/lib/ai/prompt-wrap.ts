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
  "Solid plain light-gray or white background only — no shadows, no floor, no vignette.",
  "Do NOT draw a keychain ring, split ring, metal hardware, hole, jump ring, or hanging loop — the manufacturing pipeline adds the ring separately.",
  "Do NOT draw a thick decorative outer border meant to look like a finished keychain edge unless the user's logo already includes that border as part of the mark.",
  "Keep lettering and banners as distinct solid color regions (do not merge text into the body color).",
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
        "Faithfully restyle the PROVIDED logo or image into a manufacturable keychain illustration.",
        "Keep the same subject, brand mark, letterforms, and layout — do NOT invent a different subject (no apple, animal, or unrelated icon unless it is clearly in the source).",
        "Simplify ruthlessly into flat graphic shapes while remaining recognizable as the uploaded artwork.",
        "Do not copy photographic noise or gradients — rebuild as solid fills and crisp outlines.",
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
