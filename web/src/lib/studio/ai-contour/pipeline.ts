/**
 * AI Contour pipeline: generate mask → composite original logo → bake loop →
 * deterministic + vision approve → retry → geometric fallback.
 */

import { PNG } from "pngjs";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { normalizeLoopSide, type LoopSide } from "@/lib/preview/plate-geometry";
import { approveContourWithVision } from "@/lib/studio/ai-contour/approve-vision";
import { runDeterministicContourChecks } from "@/lib/studio/ai-contour/checks";
import {
  compositeOnCheckerboard,
  maskPreviewPng,
} from "@/lib/studio/ai-contour/checkerboard";
import { generateContourMask } from "@/lib/studio/ai-contour/generate-mask";
import { compositeAiContourPlate } from "@/lib/studio/ai-contour/mask-composite";

export const AI_CONTOUR_MAX_ATTEMPTS = 3;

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
  /** ai = OpenAI mask path; geometric = #64-style silhouette fallback. */
  source: "ai" | "geometric";
  /** Subtle UI copy when geometric fallback was used. */
  userNote: string | null;
  attempts: ContourAttemptMeta[];
  bestScore: number;
  totalLatencyMs: number;
  totalCostCents: number;
  usedFallback: boolean;
};

export type AiContourPipelineInput = {
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  holePlacement?: LoopSide | string;
  maxAttempts?: number;
  /** Raster long-edge for composited plate (default 768). */
  outSizePx?: number;
  /**
   * When true, skip OpenAI and use geometric bake immediately
   * (caps/unavailable, tests).
   */
  forceGeometric?: boolean;
  /** Injectables for tests. */
  generateMask?: typeof generateContourMask;
  approveVision?: typeof approveContourWithVision;
};

/**
 * Run Contour generation with AI approve/retry, falling back to geometric.
 */
export async function runAiContourPipeline(
  input: AiContourPipelineInput,
): Promise<AiContourResult> {
  const started = Date.now();
  const holePlacement = normalizeLoopSide(input.holePlacement);
  const maxAttempts = Math.max(
    1,
    Math.min(input.maxAttempts ?? AI_CONTOUR_MAX_ATTEMPTS, 5),
  );
  const outSizePx = input.outSizePx ?? 768;
  const generateMask = input.generateMask ?? generateContourMask;
  const approveVision = input.approveVision ?? approveContourWithVision;

  const attempts: ContourAttemptMeta[] = [];
  let totalCostCents = 0;
  let priorIssues: string[] = [];
  let best: {
    score: number;
    approved: boolean;
    result: ReturnType<typeof compositeAiContourPlate>;
  } | null = null;

  if (!input.forceGeometric) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const mask = await generateMask({
        logoRgba: input.logoRgba,
        logoWidth: input.logoWidth,
        logoHeight: input.logoHeight,
        loopSide: holePlacement,
        feedbackIssues: priorIssues,
      });

      if (!mask.ok) {
        attempts.push({
          attempt,
          approved: false,
          score: 0,
          issues: [mask.message],
        });
        // Missing key / hard provider failure → fall through to geometric.
        if (mask.reason === "missing_openai_key") break;
        priorIssues = [mask.message];
        continue;
      }

      totalCostCents += mask.estimatedCostCents;
      const maskDecoded = PNG.sync.read(Buffer.from(mask.bytes));
      const composited = compositeAiContourPlate({
        logoRgba: input.logoRgba,
        logoWidth: input.logoWidth,
        logoHeight: input.logoHeight,
        maskRgba: Uint8Array.from(maskDecoded.data),
        maskWidth: maskDecoded.width,
        maskHeight: maskDecoded.height,
        holePlacement,
        outSizePx,
      });

      if (!composited) {
        const issues = ["Failed to composite AI mask with logo."];
        attempts.push({
          attempt,
          approved: false,
          score: 0,
          issues,
          maskLatencyMs: mask.latencyMs,
          maskCostCents: mask.estimatedCostCents,
          model: mask.model,
        });
        priorIssues = issues;
        continue;
      }

      const det = runDeterministicContourChecks({
        png: composited.png,
        exterior: composited.exterior,
        hole: composited.hole,
        logoRgba: input.logoRgba,
        logoWidth: input.logoWidth,
        logoHeight: input.logoHeight,
        widthMm: composited.widthMm,
        heightMm: composited.heightMm,
        artCenter: composited.artCenter,
        artHalfW: composited.artHalfW,
        artHalfH: composited.artHalfH,
        marginMm: composited.marginMm,
      });

      const plateDecoded = PNG.sync.read(composited.png);
      const checker = compositeOnCheckerboard(
        plateDecoded.data,
        plateDecoded.width,
        plateDecoded.height,
      );
      const maskPrev = maskPreviewPng(
        maskDecoded.data,
        maskDecoded.width,
        maskDecoded.height,
      );

      const vision = await approveVision({
        previewPng: checker,
        maskPng: maskPrev,
        loopSide: holePlacement,
        attempt,
        priorIssues,
      });

      let visionApproved = false;
      let visionScore = det.score;
      let visionIssues: string[] = [];
      let visionLatencyMs: number | undefined;
      let visionCostCents = 0;
      let visionModel: string | undefined;

      if (vision.ok) {
        visionApproved = vision.result.approved;
        visionScore = vision.result.score;
        visionIssues = vision.result.issues;
        visionLatencyMs = vision.result.latencyMs;
        visionCostCents = vision.result.estimatedCostCents;
        visionModel = vision.result.model;
        totalCostCents += visionCostCents;
      } else {
        visionIssues = [
          `Vision unavailable (${vision.message}); using deterministic checks only.`,
        ];
        // If vision is down but deterministic passes, accept.
        visionApproved = det.ok;
        visionScore = det.score;
      }

      const combinedIssues = uniqueIssues([...det.issues, ...visionIssues]);
      const approved = det.ok && visionApproved;
      // Blend scores: deterministic floor matters for manufacturing.
      const score = Math.round(det.score * 0.45 + visionScore * 0.55);

      const meta: ContourAttemptMeta = {
        attempt,
        approved,
        score,
        issues: combinedIssues,
        maskLatencyMs: mask.latencyMs,
        visionLatencyMs,
        maskCostCents: mask.estimatedCostCents,
        visionCostCents,
        model: mask.model,
        visionModel,
      };
      attempts.push(meta);

      if (!best || score > best.score || (approved && !best.approved)) {
        best = { score, approved, result: composited };
      }

      if (approved) {
        return finalizeAi(composited, attempts, started, totalCostCents, score);
      }

      priorIssues = combinedIssues.length
        ? combinedIssues
        : [
            "Keep a uniform margin on every side; do not clip artwork; keep straights straight; ensure loop hole.",
          ];
    }
  }

  // Prefer best AI candidate if it was approved on a later check — already returned.
  // If we have a high-scoring AI plate that wasn't fully approved but beat fallback
  // threshold, still prefer geometric when none approved (spec: pick best approved).
  if (best?.approved && best.result) {
    return finalizeAi(
      best.result,
      attempts,
      started,
      totalCostCents,
      best.score,
    );
  }

  return geometricFallback(
    input.logoRgba,
    input.logoWidth,
    input.logoHeight,
    holePlacement,
    attempts,
    started,
    totalCostCents,
  );
}

function finalizeAi(
  composited: NonNullable<ReturnType<typeof compositeAiContourPlate>>,
  attempts: ContourAttemptMeta[],
  started: number,
  totalCostCents: number,
  bestScore: number,
): AiContourResult {
  return {
    png: composited.png,
    width: composited.width,
    height: composited.height,
    widthMm: composited.widthMm,
    heightMm: composited.heightMm,
    holePlacement: composited.holePlacement,
    marginMm: composited.marginMm,
    source: "ai",
    userNote: null,
    attempts,
    bestScore,
    totalLatencyMs: Date.now() - started,
    totalCostCents,
    usedFallback: false,
  };
}

function geometricFallback(
  logoRgba: Uint8Array,
  logoWidth: number,
  logoHeight: number,
  holePlacement: LoopSide,
  attempts: ContourAttemptMeta[],
  started: number,
  totalCostCents: number,
): AiContourResult {
  const baked = bakeKeychainPlatePng({
    rgba: logoRgba,
    width: logoWidth,
    height: logoHeight,
    shape: "contour",
    holePlacement,
    outSizePx: 512,
  });

  return {
    png: baked.png,
    width: baked.width,
    height: baked.height,
    widthMm: baked.widthMm,
    heightMm: baked.heightMm,
    holePlacement: baked.holePlacement,
    marginMm: baked.marginMm,
    source: "geometric",
    userNote: "Standard outline used — AI Contour unavailable or not approved.",
    attempts,
    bestScore: Math.max(0, ...attempts.map((a) => a.score), 0),
    totalLatencyMs: Date.now() - started,
    totalCostCents,
    usedFallback: true,
  };
}

function uniqueIssues(issues: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const i of issues) {
    const k = i.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(i.trim());
  }
  return out.slice(0, 12);
}
