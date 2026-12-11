import { describe, expect, it } from "vitest";
import { wrapManufacturablePrompt } from "@/lib/ai/prompt-wrap";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { resolveMaxColors } from "@/config/studio";

describe("prompt wrapping for manufacturable AI images", () => {
  it("steers toward flat, bold, few-color, clean-silhouette art", () => {
    const { wrapped, steeringSummary } = wrapManufacturablePrompt({
      prompt: "golden retriever cartoon",
      style: "Cartoon",
      maxColors: 4,
    });
    expect(wrapped).toMatch(/flat/i);
    expect(wrapped).toMatch(/silhouette/i);
    expect(wrapped).toMatch(/AMS/);
    expect(wrapped).toContain("User request: golden retriever cartoon");
    expect(steeringSummary).toMatch(/4/);
  });

  it("uses logo-restyle mode when a source image is present", () => {
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "make this logo chunky",
      style: "Bold outline",
      hasSourceImage: true,
    });
    expect(wrapped).toMatch(/Restyle/i);
    expect(wrapped).toMatch(/logo/i);
  });

  it("never allows more than the AMS hard limit of 4 total colors", () => {
    expect(resolveMaxColors(99)).toBe(AMS_MAX_FILAMENT_COLORS);
    expect(resolveMaxColors(8)).toBe(4);
    expect(resolveMaxColors(3)).toBe(3);
    const { wrapped } = wrapManufacturablePrompt({
      prompt: "rainbow explosion",
      style: "Flat illustration",
      maxColors: 99,
    });
    expect(wrapped).toMatch(/at most 4/);
    expect(wrapped).not.toMatch(/at most 99/);
  });
});
