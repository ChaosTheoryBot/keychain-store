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
    expect(wrapped).toMatch(/Do NOT draw a keychain ring/i);
    expect(wrapped).toMatch(/plain light-gray or white background/i);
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

  it("uses faithful logo-restyle mode when a source image is present", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "make this logo chunky",
      style: "Bold outline",
      hasSourceImage: true,
    });
    expect(wrapped).toMatch(/Faithfully restyle/i);
    expect(wrapped).toMatch(/logo/i);
    expect(wrapped).toMatch(/do NOT invent a different subject/i);
    expect(wrapped).not.toMatch(/Invent a single clear subject/i);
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
