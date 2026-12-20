import { PRINT_DEFAULTS, PRINT_LIMITS } from "@/config/print-defaults";
import { snapHexToInventory } from "@/config/filament-inventory";
import { hexToRgb } from "@/lib/image-pipeline/color";
import type { LoopSide } from "@/lib/preview/plate-geometry";
import type {
  DesignAnalysisJson,
  DesignDecisions,
  LogoOrientation,
} from "@/lib/studio/design-analysis/types";

export function logoOrientationFromSize(
  width: number,
  height: number,
): LogoOrientation {
  const ratio = width / Math.max(height, 1);
  if (ratio >= 1.2) return "horizontal";
  if (ratio <= 1 / 1.2) return "vertical";
  return "square";
}

/** Spec: left for horizontal logos; top for vertical or square. */
export function defaultLoopSideForOrientation(
  orientation: LogoOrientation,
): LoopSide {
  return orientation === "horizontal" ? "left" : "top";
}

export function contrastBackingColor(rgba: Uint8Array): {
  r: number;
  g: number;
  b: number;
  hex: string;
} {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 32) continue;
    sum += ((rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0)) / 3;
    n++;
  }
  const avg = n === 0 ? 128 : sum / n;
  // Dark logos → store White; otherwise store Black. Never invent hex values.
  if (avg < 110) return { r: 245, g: 245, b: 240, hex: "#F5F5F0" };
  return { r: 26, g: 26, b: 26, hex: "#1A1A1A" };
}

export function parseHexColor(
  value: string,
): { r: number; g: number; b: number; hex: string } | null {
  const m = value.trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return {
    r,
    g,
    b,
    hex: `#${m[1]!.toUpperCase()}`,
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function asLoop(
  value: unknown,
  fallback: LoopSide,
): LoopSide {
  if (value === "left" || value === "right" || value === "top" || value === "bottom") {
    return value;
  }
  return fallback;
}

export function deterministicDesignDefaults(input: {
  rgba: Uint8Array;
  width: number;
  height: number;
  loopOverride?: LoopSide | string | null;
}): { json: DesignAnalysisJson; decisions: DesignDecisions } {
  const orientation = logoOrientationFromSize(input.width, input.height);
  const autoLoop = defaultLoopSideForOrientation(orientation);
  const loop = input.loopOverride
    ? asLoop(input.loopOverride, autoLoop)
    : autoLoop;
  const backing = contrastBackingColor(input.rgba);
  const json: DesignAnalysisJson = {
    logo_orientation: orientation,
    background_type: "unknown",
    background_removal_required: true,
    recommended_backing_color: backing.hex,
    recommended_contour_offset_mm: PRINT_DEFAULTS.borderMm,
    recommended_loop_position: loop,
    recommended_loop_inner_diameter_mm: PRINT_DEFAULTS.holeDiameterMm,
    recommended_loop_outer_diameter_mm: PRINT_DEFAULTS.loopOuterDiameterMm,
    recommended_bridge_width_mm: PRINT_DEFAULTS.minBridgeWidthMm,
    recommended_width_mm: PRINT_DEFAULTS.widthMm,
    disconnected_components_detected: false,
    fragile_features_detected: false,
    background_removal_confidence: 0.5,
    manufacturing_warnings: [],
    design_reasoning:
      "Deterministic defaults: contrast backing, natural contour offset, orientation-based loop.",
  };
  return { json, decisions: validateDesignDecisions(json, input) };
}

/**
 * Treat AI output as suggestions. Clamp every dimension to manufacturing limits.
 * Customer loop override always wins when provided.
 */
export function validateDesignDecisions(
  raw: DesignAnalysisJson,
  input: {
    rgba: Uint8Array;
    width: number;
    height: number;
    loopOverride?: LoopSide | string | null;
  },
): DesignDecisions {
  const orientation =
    raw.logo_orientation === "horizontal" ||
    raw.logo_orientation === "vertical" ||
    raw.logo_orientation === "square"
      ? raw.logo_orientation
      : logoOrientationFromSize(input.width, input.height);
  const autoLoop = defaultLoopSideForOrientation(orientation);
  const recommendedLoop =
    raw.recommended_loop_position === "automatic"
      ? autoLoop
      : asLoop(raw.recommended_loop_position, autoLoop);
  const loopPosition = input.loopOverride
    ? asLoop(input.loopOverride, recommendedLoop)
    : recommendedLoop;

  const parsed = parseHexColor(String(raw.recommended_backing_color ?? ""));
  const snappedHex = snapHexToInventory(
    parsed?.hex ?? contrastBackingColor(input.rgba).hex,
  );
  const snappedRgb = hexToRgb(snappedHex);
  const backing = { ...snappedRgb, hex: snappedHex };

  const inner = clamp(
    Number(raw.recommended_loop_inner_diameter_mm) || PRINT_DEFAULTS.holeDiameterMm,
    PRINT_LIMITS.minHoleDiameterMm,
    PRINT_LIMITS.maxHoleDiameterMm,
  );
  const wall = PRINT_DEFAULTS.holeWallMm;
  const outer = Math.max(
    inner + 2 * wall,
    Number(raw.recommended_loop_outer_diameter_mm) || PRINT_DEFAULTS.loopOuterDiameterMm,
  );

  return {
    logoOrientation: orientation,
    backgroundType:
      raw.background_type === "transparent" ||
      raw.background_type === "solid_light" ||
      raw.background_type === "solid_dark" ||
      raw.background_type === "complex"
        ? raw.background_type
        : "unknown",
    backgroundRemovalRequired: Boolean(raw.background_removal_required),
    backingColor: backing,
    contourOffsetMm: clamp(
      Number(raw.recommended_contour_offset_mm) || PRINT_DEFAULTS.borderMm,
      PRINT_LIMITS.minBorderMm,
      PRINT_LIMITS.maxBorderMm,
    ),
    loopPosition,
    loopInnerDiameterMm: inner,
    loopOuterDiameterMm: outer,
    loopWallMm: wall,
    bridgeWidthMm: clamp(
      Number(raw.recommended_bridge_width_mm) || PRINT_DEFAULTS.minBridgeWidthMm,
      PRINT_DEFAULTS.minBridgeWidthMm,
      8,
    ),
    widthMm: clamp(
      Number(raw.recommended_width_mm) || PRINT_DEFAULTS.widthMm,
      PRINT_LIMITS.minWidthMm,
      PRINT_LIMITS.maxWidthMm,
    ),
    disconnectedComponentsDetected: Boolean(raw.disconnected_components_detected),
    fragileFeaturesDetected: Boolean(raw.fragile_features_detected),
    backgroundRemovalConfidence: clamp(
      Number(raw.background_removal_confidence) || 0,
      0,
      1,
    ),
    manufacturingWarnings: Array.isArray(raw.manufacturing_warnings)
      ? raw.manufacturing_warnings.map((w) => String(w)).filter(Boolean).slice(0, 12)
      : [],
    designReasoning: String(raw.design_reasoning ?? "").slice(0, 800),
  };
}

export function parseDesignAnalysisJson(raw: string): DesignAnalysisJson | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "");
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return null;
    return {
      logo_orientation: (obj.logo_orientation as DesignAnalysisJson["logo_orientation"]) ?? "square",
      background_type: (obj.background_type as DesignAnalysisJson["background_type"]) ?? "unknown",
      background_removal_required: Boolean(obj.background_removal_required),
      recommended_backing_color: String(obj.recommended_backing_color ?? "#1A1A1A"),
      recommended_contour_offset_mm: Number(obj.recommended_contour_offset_mm) || PRINT_DEFAULTS.borderMm,
      recommended_loop_position:
        (obj.recommended_loop_position as DesignAnalysisJson["recommended_loop_position"]) ??
        "automatic",
      recommended_loop_inner_diameter_mm:
        Number(obj.recommended_loop_inner_diameter_mm) || PRINT_DEFAULTS.holeDiameterMm,
      recommended_loop_outer_diameter_mm:
        Number(obj.recommended_loop_outer_diameter_mm) || PRINT_DEFAULTS.loopOuterDiameterMm,
      recommended_bridge_width_mm:
        Number(obj.recommended_bridge_width_mm) || PRINT_DEFAULTS.minBridgeWidthMm,
      recommended_width_mm: Number(obj.recommended_width_mm) || PRINT_DEFAULTS.widthMm,
      disconnected_components_detected: Boolean(obj.disconnected_components_detected),
      fragile_features_detected: Boolean(obj.fragile_features_detected),
      background_removal_confidence: Number(obj.background_removal_confidence) || 0,
      manufacturing_warnings: Array.isArray(obj.manufacturing_warnings)
        ? obj.manufacturing_warnings.map((x) => String(x))
        : [],
      design_reasoning: String(obj.design_reasoning ?? ""),
    };
  } catch {
    return null;
  }
}
