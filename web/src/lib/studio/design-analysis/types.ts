import type { LoopSide } from "@/lib/preview/plate-geometry";

export const DESIGN_ANALYSIS_SCHEMA_VERSION = 1;

export type LogoOrientation = "horizontal" | "vertical" | "square";
export type BackgroundType =
  | "transparent"
  | "solid_light"
  | "solid_dark"
  | "complex"
  | "unknown";

/** Spec §9 structured vision output. Recommendations only — never artwork. */
export type DesignAnalysisJson = {
  logo_orientation: LogoOrientation;
  background_type: BackgroundType;
  background_removal_required: boolean;
  recommended_backing_color: string;
  recommended_contour_offset_mm: number;
  recommended_loop_position: LoopSide | "automatic";
  recommended_loop_inner_diameter_mm: number;
  recommended_loop_outer_diameter_mm: number;
  recommended_bridge_width_mm: number;
  recommended_width_mm: number;
  disconnected_components_detected: boolean;
  fragile_features_detected: boolean;
  background_removal_confidence: number;
  manufacturing_warnings: string[];
  design_reasoning: string;
};

export type DesignDecisions = {
  logoOrientation: LogoOrientation;
  backgroundType: BackgroundType;
  backgroundRemovalRequired: boolean;
  backingColor: { r: number; g: number; b: number; hex: string };
  contourOffsetMm: number;
  loopPosition: LoopSide;
  loopInnerDiameterMm: number;
  loopOuterDiameterMm: number;
  loopWallMm: number;
  bridgeWidthMm: number;
  widthMm: number;
  disconnectedComponentsDetected: boolean;
  fragileFeaturesDetected: boolean;
  backgroundRemovalConfidence: number;
  manufacturingWarnings: string[];
  designReasoning: string;
};

export type DesignAnalysisResult = {
  decisions: DesignDecisions;
  raw: DesignAnalysisJson;
  usedVision: boolean;
  model: string | null;
  estimatedCostCents: number;
  latencyMs: number;
  cacheHit: boolean;
  contentHash: string;
};

/** Durable cache record stored on the design (hash + schema version). */
export type StoredDesignAnalysis = {
  contentHash: string;
  schemaVersion: number;
  raw: DesignAnalysisJson;
  usedVision: boolean;
  model: string | null;
};
