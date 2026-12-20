import { describe, expect, it } from "vitest";
import {
  DESIGN_ANALYSIS_SCHEMA_VERSION,
  defaultLoopSideForOrientation,
  designAnalysisCacheKey,
  deterministicDesignDefaults,
  isFreshStoredAnalysis,
  logoOrientationFromSize,
  parseDesignAnalysisJson,
  validateDesignDecisions,
} from "@/lib/studio/design-analysis";
import { designAnalysisSystemPrompt } from "@/lib/studio/design-analysis/prompts";
import { PRINT_DEFAULTS } from "@/config/print-defaults";

describe("design analysis JSON", () => {
  it("uses the spec system prompt and forbids replacement artwork", () => {
    const prompt = designAnalysisSystemPrompt();
    expect(prompt).toMatch(/Return only validated structured JSON/);
    expect(prompt).toMatch(/must remain unchanged/);
    expect(prompt).toMatch(/Never return replacement artwork/);
  });

  it("defaults loop side from orientation", () => {
    expect(logoOrientationFromSize(200, 80)).toBe("horizontal");
    expect(defaultLoopSideForOrientation("horizontal")).toBe("left");
    expect(defaultLoopSideForOrientation("vertical")).toBe("top");
    expect(defaultLoopSideForOrientation("square")).toBe("top");
  });

  it("parses and clamps vision JSON", () => {
    const parsed = parseDesignAnalysisJson(
      JSON.stringify({
        logo_orientation: "horizontal",
        background_type: "solid_light",
        background_removal_required: true,
        recommended_backing_color: "#FFFFFF",
        recommended_contour_offset_mm: 99,
        recommended_loop_position: "automatic",
        recommended_loop_inner_diameter_mm: 5,
        recommended_loop_outer_diameter_mm: 10,
        recommended_bridge_width_mm: 2,
        recommended_width_mm: 200,
        disconnected_components_detected: true,
        fragile_features_detected: false,
        background_removal_confidence: 0.9,
        manufacturing_warnings: ["thin strokes"],
        design_reasoning: "wide wordmark",
      }),
    );
    expect(parsed).not.toBeNull();
    const rgba = new Uint8Array([10, 10, 10, 255]);
    const decisions = validateDesignDecisions(parsed!, {
      rgba,
      width: 200,
      height: 80,
    });
    expect(decisions.loopPosition).toBe("left");
    expect(decisions.contourOffsetMm).toBeLessThanOrEqual(4);
    expect(decisions.widthMm).toBe(PRINT_DEFAULTS.widthMm);
    expect(decisions.backingColor.hex).toBe("#F5F5F0");
  });

  it("customer loop override wins over the recommendation", () => {
    const rgba = new Uint8Array(16 * 16 * 4);
    const det = deterministicDesignDefaults({
      rgba,
      width: 16,
      height: 16,
      loopOverride: "right",
    });
    expect(det.decisions.loopPosition).toBe("right");
  });

  it("treats stored analysis as stale when hash or schema version differs", () => {
    const stored = {
      contentHash: "abc",
      schemaVersion: DESIGN_ANALYSIS_SCHEMA_VERSION,
      raw: deterministicDesignDefaults({
        rgba: new Uint8Array(16),
        width: 2,
        height: 2,
      }).json,
      usedVision: true,
      model: "mock",
    };
    expect(isFreshStoredAnalysis(stored, "abc")).toBe(true);
    expect(isFreshStoredAnalysis(stored, "other")).toBe(false);
    expect(
      isFreshStoredAnalysis(
        { ...stored, schemaVersion: DESIGN_ANALYSIS_SCHEMA_VERSION + 1 },
        "abc",
      ),
    ).toBe(false);
    expect(designAnalysisCacheKey("abc")).toContain(
      `v${DESIGN_ANALYSIS_SCHEMA_VERSION}`,
    );
  });
});
