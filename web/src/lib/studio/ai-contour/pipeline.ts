/**
 * Contour pipeline: vision JSON decisions → deterministic backing/loop →
 * composite original logo pixels. Never calls image generation.
 */

import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { normalizeLoopSide, type LoopSide } from "@/lib/preview/plate-geometry";
import { runDesignQualityChecks } from "@/lib/studio/design-quality";
import type { DesignQualityResult } from "@/lib/studio/design-quality";
import {
  analyzeLogoDesign,
  isFreshStoredAnalysis,
  logoContentHash,
  parseDesignAnalysisJson,
  validateDesignDecisions,
} from "@/lib/studio/design-analysis";
import type {
  DesignAnalysisResult,
  StoredDesignAnalysis,
} from "@/lib/studio/design-analysis";
import {
  DEFAULT_EDITOR_SETTINGS,
  normalizeEditorSettings,
  roundnessFromStyle,
  seedEditorFromDecisions,
  shapeModeFromStyle,
  type EditorSettings,
} from "@/lib/studio/editor-settings";
import { parseHexColor } from "@/lib/studio/design-analysis/defaults";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import type { FilamentPaletteEntry } from "@/config/filament-inventory";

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
  editorSettings?: EditorSettings;
  quality?: DesignQualityResult;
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
  /** Customer editor knobs. Unset fields keep analysis recommendations. */
  editorSettings?: Partial<EditorSettings> | null;
  /** Durable analysis from a previous request for the same image hash. */
  cachedAnalysis?: StoredDesignAnalysis | null;
  /** Owner-added store colors. Backing snaps onto this list. */
  inventory?: readonly FilamentPaletteEntry[];
};

function analysisFromCache(
  input: AiContourPipelineInput,
  loopOverride: LoopSide | undefined,
): DesignAnalysisResult | null {
  const cached = input.cachedAnalysis;
  if (!cached) return null;
  const contentHash = logoContentHash(
    input.logoRgba,
    input.logoWidth,
    input.logoHeight,
  );
  if (!isFreshStoredAnalysis(cached, contentHash)) return null;
  const parsed = parseDesignAnalysisJson(JSON.stringify(cached.raw)) ?? cached.raw;
  return {
    decisions: validateDesignDecisions(parsed, {
      rgba: input.logoRgba,
      width: input.logoWidth,
      height: input.logoHeight,
      loopOverride: loopOverride ?? null,
    }),
    raw: parsed,
    usedVision: cached.usedVision,
    model: cached.model,
    estimatedCostCents: 0,
    latencyMs: 0,
    cacheHit: true,
    contentHash,
  };
}

export async function runAiContourPipeline(
  input: AiContourPipelineInput,
): Promise<AiContourResult> {
  const started = Date.now();
  const analyze = input.analyze ?? analyzeLogoDesign;
  const loopOverride = input.holePlacement
    ? normalizeLoopSide(input.holePlacement)
    : input.editorSettings?.loopPosition
      ? normalizeLoopSide(input.editorSettings.loopPosition)
      : undefined;

  const cached = analysisFromCache(input, loopOverride);
  const analysis =
    cached ??
    (await analyze({
      rgba: input.logoRgba,
      width: input.logoWidth,
      height: input.logoHeight,
      loopOverride: loopOverride ?? null,
      skipVision: Boolean(input.forceGeometric),
      cachedAnalysis: input.cachedAnalysis,
    }));

  const decisions = analysis.decisions;
  const hasCustomerEdits = Boolean(input.editorSettings);
  const editor = hasCustomerEdits
    ? normalizeEditorSettings(
        {
          ...seedEditorFromDecisions(decisions),
          ...input.editorSettings,
        },
        input.inventory,
      )
    : seedEditorFromDecisions(decisions, {
        shapeStyle: DEFAULT_EDITOR_SETTINGS.shapeStyle,
        smoothness: DEFAULT_EDITOR_SETTINGS.smoothness,
      });

  const holePlacement = loopOverride ?? editor.loopPosition;
  const backing = parseHexColor(editor.backingColor) ?? decisions.backingColor;
  const shape = shapeModeFromStyle(editor.shapeStyle);
  const cornerRoundness = roundnessFromStyle(
    editor.shapeStyle,
    editor.cornerRoundness,
  );
  const loopDiameterMm = hasCustomerEdits
    ? editor.loopDiameterMm
    : PRINT_DEFAULTS.holeDiameterMm;
  const wallMm = PRINT_DEFAULTS.holeWallMm;

  const baked = bakeKeychainPlatePng({
    rgba: input.logoRgba,
    width: input.logoWidth,
    height: input.logoHeight,
    shape,
    cornerRoundness,
    holePlacement,
    outSizePx: input.outSizePx ?? 768,
    marginMm: hasCustomerEdits
      ? editor.contourThicknessMm
      : decisions.contourOffsetMm,
    maxBodyMm: hasCustomerEdits ? editor.sizeMm : decisions.widthMm,
    holeDiameterMm: loopDiameterMm,
    holeWallMm: wallMm,
    backingColor: hasCustomerEdits ? backing : decisions.backingColor,
    borderColor:
      hasCustomerEdits && editor.borderEnabled
        ? parseHexColor(editor.borderColor)
        : null,
    preserveOriginalPixels: input.preserveOriginalPixels !== false,
    bridgeWidthMm: hasCustomerEdits
      ? editor.bridgeThicknessMm
      : decisions.bridgeWidthMm,
    smoothness: editor.smoothness,
    simplifyContour: editor.shapeStyle === "simplified_contour",
    bridgeShallowGaps:
      editor.shapeStyle === "simplified_contour" || editor.smoothness >= 0.25,
  });

  const quality = runDesignQualityChecks({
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
    configuredSizeMm: hasCustomerEdits ? editor.sizeMm : decisions.widthMm,
  });
  const det = {
    ok: quality.ok,
    score: quality.score,
    issues: [...quality.issues, ...quality.warnings],
  };

  const usedVision = analysis.usedVision;
  const applied: EditorSettings = {
    ...editor,
    loopPosition: baked.holePlacement,
    sizeMm: hasCustomerEdits ? editor.sizeMm : decisions.widthMm,
    contourThicknessMm: baked.marginMm,
    backingColor: (hasCustomerEdits ? backing : decisions.backingColor).hex,
    loopDiameterMm,
    bridgeThicknessMm: hasCustomerEdits
      ? editor.bridgeThicknessMm
      : decisions.bridgeWidthMm,
  };

  return {
    png: baked.png,
    width: baked.width,
    height: baked.height,
    widthMm: baked.widthMm,
    heightMm: baked.heightMm,
    holePlacement: baked.holePlacement,
    marginMm: baked.marginMm,
    source: "deterministic",
    userNote: !quality.ok
      ? quality.issues[0] ?? "This plate did not pass manufacturing checks."
      : usedVision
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
    totalCostCents: cached ? 0 : analysis.estimatedCostCents,
    usedFallback: !usedVision,
    analysis,
    editorSettings: applied,
    quality,
  };
}
