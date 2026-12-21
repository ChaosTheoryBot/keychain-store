import { describe, expect, it } from "vitest";
import { wrapManufacturablePrompt } from "@/lib/ai/prompt-wrap";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import {
  DEFAULT_STUDIO_STYLE,
  resolveMaxColors,
  resolveStudioStyle,
  STUDIO_STYLES,
} from "@/config/studio";

describe("prompt wrapping for manufacturable AI images", () => {
  it("defaults to Clean logo and steers toward flat print-friendly art", () => {
    expect(DEFAULT_STUDIO_STYLE).toBe("Clean logo");
    expect(STUDIO_STYLES).toContain("Clean logo");
    expect(STUDIO_STYLES).not.toContain("Cartoon");
    expect(STUDIO_STYLES).not.toContain("Flat illustration");

    const { wrapped, steeringSummary } = wrapManufacturablePrompt({
      prompt: "golden retriever cartoon",
      style: "Clean logo",
      maxColors: 4,
    });
    expect(wrapped).toMatch(/flat/i);
    expect(wrapped).toMatch(/silhouette/i);
    expect(wrapped).toMatch(/AMS/);
    expect(wrapped).toMatch(/integrated hanging loop/i);
    expect(wrapped).toMatch(/about 6 mm across/i);
    expect(wrapped).toMatch(/Do not let the border shrink the hole/i);
    expect(wrapped).toMatch(/Do not omit the loop/i);
    expect(wrapped).toMatch(/transparent background/i);
    expect(wrapped).toMatch(/no gradients/i);
    expect(wrapped).toMatch(/ALWAYS print-friendly/i);
    expect(wrapped).toContain("User request: golden retriever cartoon");
    expect(wrapped).toMatch(/cartoonier/i);
    expect(steeringSummary).toMatch(/4/);
  });

  it("maps legacy Cartoon chip to a professional style", () => {
    expect(resolveStudioStyle("Cartoon")).toBe("Flat vector");
    expect(resolveStudioStyle("Minimal")).toBe("Minimal line");
    expect(resolveStudioStyle("Flat illustration")).toBe("Flat vector");
  });

  it("asks the model to generate from a reference image when one is present", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "make this logo chunky",
      style: "Bold outline",
      hasSourceImage: true,
    });
    expect(wrapped).toMatch(/AI-generated image/i);
    expect(wrapped).toMatch(/reference artwork/i);
    expect(wrapped).toMatch(/whole reference image is the logo/i);
    expect(wrapped).toMatch(/Do not drop the wordmark/i);
    expect(wrapped).toMatch(/small accent areas/i);
    expect(wrapped).toMatch(/Do not remove a logo color/i);
  });

  it("uses only the colors passed from the live store list", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "a green mascot",
      style: "Clean logo",
      allowedColors: [
        { name: "Black", hex: "#1A1A1A" },
        { name: "White", hex: "#F5F5F0" },
      ],
    });
    expect(wrapped).toContain("Black #1A1A1A");
    expect(wrapped).toContain("White #F5F5F0");
    expect(wrapped).not.toContain("Purple #7C3AED");
    expect(wrapped).not.toContain("Yellow #EAB308");
  });

  it("limits the prompt to owner-stocked store colors", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "a green and orange mascot",
      style: "Clean logo",
    });
    expect(wrapped).toMatch(/Use ONLY these store colors/i);
    expect(wrapped).toContain("Black #1A1A1A");
    expect(wrapped).toContain("White #F5F5F0");
    expect(wrapped).toContain("Navy #1B2A4A");
    expect(wrapped).toContain("Blue #2563EB");
    expect(wrapped).toContain("Red #DC2626");
    expect(wrapped).toContain("Yellow #EAB308");
    expect(wrapped).toContain("Purple #7C3AED");
    expect(wrapped).toContain("Gray #6B7280");
    expect(wrapped).toContain("Army Green #4B5320");
    expect(wrapped).toMatch(/nearest listed store color/i);
    expect(wrapped).toMatch(/Never add any hue that is not in this store color list/i);
    expect(wrapped).not.toMatch(/Never add green/i);
  });

  it("steers text-only prompts toward the user's subject, not a fixed default", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "our acme rocket logo in blue and white",
      style: "Minimal line",
    });
    expect(wrapped).toMatch(/Follow the user's described subject exactly/i);
    expect(wrapped).toContain("User request: our acme rocket logo in blue and white");
  });

  it("enforces print rules for every professional style preset", () => {
    for (const style of STUDIO_STYLES) {
      const { wrapped } = wrapManufacturablePrompt({
        prompt: "acme mark",
        style,
      });
      expect(wrapped).toMatch(/ALWAYS print-friendly/i);
      expect(wrapped).toMatch(/no gradients/i);
      expect(wrapped).toMatch(/die-cut/i);
      expect(wrapped).toContain(`Style preset: ${style}.`);
    }
  });

  it("never allows more than the AMS hard limit of 4 total colors", () => {
    expect(resolveMaxColors(99)).toBe(AMS_MAX_FILAMENT_COLORS);
    expect(resolveMaxColors(8)).toBe(4);
    expect(resolveMaxColors(3)).toBe(3);
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "rainbow explosion",
      style: "Flat vector",
      maxColors: 99,
    });
    expect(wrapped).toMatch(/at most 4/);
    expect(wrapped).not.toMatch(/at most 99/);
  });
});
