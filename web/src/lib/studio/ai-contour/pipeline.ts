/**
 * Contour pipeline: vision JSON decisions → deterministic backing/loop →
 * composite original logo pixels. Never calls image generation.
 */

import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { normalizeLoopSide, type LoopSide } from "@/lib/preview/plate-geometry";
import { runDeterministicContourChecks } from "@/lib/studio/ai-contour/checks";
import { analyzeLogoDesign } from "@/lib/studio/design-analysis";
import type { DesignAnalysisResult } from "@/lib/studio/design-analysis";

export const AI_CONTOUR_MAX_ATTEMPTS = 1;

export type ContourAttemptMeta = {
  attempt: number;
  approved: boolean;
  score: number;
  issues: string[];
  maskLatencyMs?: number;
  visionLatencyMs?: number;
  maskCostCents?: number;
  visionCostCents?: number;
  model?: string;
  visionModel?: string;
};

export type AiContourResult = {
  png: Buffer;
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
  holePlacement: LoopSide;
  marginMm: number;
  /** deterministic = mask offset + composite; geometric kept for older snapshots. */
  source: "ai" | "geometric" | "deterministic";
  userNote: string | null;
  attempts: ContourAttemptMeta[];
  bestScore: number;
  totalLatencyMs: number;
  totalCostCents: number;
  usedFallback: boolean;
  analysis?: DesignAnalysisResult | null;
};

export type AiContourPipelineInput = {
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  holePlacement?: LoopSide | string;
  maxAttempts?: number;
  outSizePx?: number;
  /** Skip vision and use deterministic defaults (tests / caps). */
  forceGeometric?: boolean;
  preserveOriginalPixels?: boolean;
  generateMask?: unknown;
  approveVision?: unknown;
  analyze?: typeof analyzeLogoDesign;
};

export async function runAiContourPipeline(
  input: AiContourPipelineInput,
): Promise<AiContourResult> {
  const started = Date.now();
  const analyze = input.analyze ?? analyzeLogoDesign;
  const loopOverride = input.holePlacement
    ? normalizeLoopSide(input.holePlacement)
    : undefined;

  const analysis = await analyze({
    rgba: input.logoRgba,
    width: input.logoWidth,
    height: input.logoHeight,
    loopOverride: loopOverride ?? null,
    skipVision: Boolean(input.forceGeometric),
  });

  const decisions = analysis.decisions;
  const holePlacement = loopOverride ?? decisions.loopPosition;
  const baked = bakeKeychainPlatePng({
    rgba: input.logoRgba,
    width: input.logoWidth,
    height: input.logoHeight,
    shape: "contour",
    holePlacement,
    outSizePx: input.outSizePx ?? 768,
    marginMm: decisions.contourOffsetMm,
    maxBodyMm: decisions.widthMm,
    holeDiameterMm: decisions.loopInnerDiameterMm,
    holeWallMm: decisions.loopWallMm,
    backingColor: decisions.backingColor,
    preserveOriginalPixels: input.preserveOriginalPixels !== false,
  });

  const det = runDeterministicContourChecks({
    png: baked.png,
    exterior: baked.exterior,
    hole: baked.hole,
    logoRgba: input.logoRgba,
    logoWidth: input.logoWidth,
    logoHeight: input.logoHeight,
    widthMm: baked.widthMm,
    heightMm: baked.heightMm,
    artCenter: baked.artCenter,
    artHalfW: baked.artHalfW,
    artHalfH: baked.artHalfH,
    marginMm: baked.marginMm,
  });

  const usedVision = analysis.usedVision;
  return {
    png: baked.png,
    width: baked.width,
    height: baked.height,
    widthMm: baked.widthMm,
    heightMm: baked.heightMm,
    holePlacement: baked.holePlacement,
    marginMm: baked.marginMm,
    source: "deterministic",
    userNote: usedVision
      ? null
      : "Used standard manufacturing defaults for the outline.",
    attempts: [
      {
        attempt: 1,
        approved: det.ok,
        score: det.score,
        issues: det.issues,
        visionLatencyMs: analysis.latencyMs,
        visionCostCents: analysis.estimatedCostCents,
        visionModel: analysis.model ?? undefined,
      },
    ],
    bestScore: det.score,
    totalLatencyMs: Date.now() - started,
    totalCostCents: analysis.estimatedCostCents,
    usedFallback: !usedVision,
    analysis,
  };
}
