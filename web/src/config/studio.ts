/**
 * Design Studio configuration — generation limits, upload rules, manufacturable styles.
 * Max filament colors default to 4 (Bambu AMS); override via env or product constraints.
 */

import { brand } from "@/config/brand";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";

export const STUDIO_STYLES = [
  "Cartoon",
  "Minimal",
  "Bold outline",
  "Flat illustration",
  "Silhouette",
] as const;

export type StudioStyle = (typeof STUDIO_STYLES)[number];

export const studioConfig = {
  styles: STUDIO_STYLES,
  /** Default max distinct filament colors (AMS slots). Configurable. */
  maxColorsDefault: brand.supported.maxFilamentColors,
  uploads: {
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"] as const,
    /** 10 MiB — matches Supabase customer-uploads bucket limit. */
    maxBytes: 10 * 1024 * 1024,
    minWidthPx: 64,
    minHeightPx: 64,
    maxWidthPx: 4096,
    maxHeightPx: 4096,
    /** Hard pixel budget before full decode (decompression-bomb guard). */
    maxPixels: 4096 * 4096,
  },
  limits: {
    /** Generations per authenticated user per UTC day. */
    generationsPerDay: Number(process.env.STUDIO_GENERATIONS_PER_DAY ?? 10),
    /** Minimum ms between generate requests for the same user. */
    minIntervalMs: Number(process.env.STUDIO_MIN_INTERVAL_MS ?? 15_000),
    /** Soft estimated spend cap in USD cents per user per UTC day. */
    dailySpendCapCents: Number(process.env.STUDIO_DAILY_SPEND_CAP_CENTS ?? 200),
    /** Max retries for a failed provider call within one request. */
    maxProviderRetries: 2,
    /** Estimated cost per successful generation (cents) for spend tracking. */
    estimatedCostCentsPerGeneration: Number(
      process.env.STUDIO_ESTIMATED_COST_CENTS ?? 4,
    ),
  },
  storage: {
    uploadsBucket: "customer-uploads",
    outputsBucket: "ai-outputs",
    /** Signed URL lifetime for private previews. */
    signedUrlSeconds: 60 * 30,
  },
  preview: {
    /** Physical size estimate bounds (mm) for the lightweight 3D preview. */
    defaultWidthMm: 40,
    defaultHeightMm: 40,
    defaultThicknessMm: 4,
    holeDiameterMm: 5,
    minWidthMm: 25,
    maxWidthMm: 60,
  },
} as const;

/**
 * Resolve color budget for AI + conversion.
 * Default hard-cap is AMS_MAX_FILAMENT_COLORS (4). When admin enables
 * allow_extra_filament_colors, callers pass a higher hardMax (e.g. 8).
 */
export function resolveMaxColors(
  override?: number | null,
  hardMax: number = AMS_MAX_FILAMENT_COLORS,
): number {
  const cap = Math.max(1, Math.floor(hardMax));
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.min(cap, Math.max(1, Math.floor(override)));
  }
  const fromEnv = Number(process.env.STUDIO_MAX_COLORS ?? NaN);
  if (Number.isFinite(fromEnv)) {
    return Math.min(cap, Math.max(1, Math.floor(fromEnv)));
  }
  return Math.min(cap, studioConfig.maxColorsDefault);
}

export function isStudioStyle(value: string): value is StudioStyle {
  return (STUDIO_STYLES as readonly string[]).includes(value);
}
