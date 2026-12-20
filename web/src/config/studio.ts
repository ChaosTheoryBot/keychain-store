/**
 * Design Studio configuration — generation limits, upload rules, manufacturable styles.
 * Max filament colors default to 4 (Bambu AMS); override via env or product constraints.
 */

import { brand } from "@/config/brand";
import {
  AMS_MAX_FILAMENT_COLORS,
  PRINT_DEFAULTS,
  PRINT_MAX_SIZE_MM,
} from "@/config/print-defaults";

/**
 * Professional, print-friendly style presets for keychain production.
 * No playful/childish presets (e.g. Cartoon) — customers can still ask for
 * a cartoonier look in their text prompt; the wrap honors that request.
 */
export const STUDIO_STYLES = [
  "Clean logo",
  "Bold outline",
  "Flat vector",
  "Minimal line",
  "Silhouette",
  "Emblem",
] as const;

export type StudioStyle = (typeof STUDIO_STYLES)[number];

/** Most professional / print-friendly default. */
export const DEFAULT_STUDIO_STYLE: StudioStyle = "Clean logo";

/** Map retired / legacy chip labels onto the professional set. */
const LEGACY_STYLE_ALIASES: Record<string, StudioStyle> = {
  cartoon: "Flat vector",
  minimal: "Minimal line",
  "flat illustration": "Flat vector",
  "flat-illustration": "Flat vector",
  "bold outline": "Bold outline",
  "bold-outline": "Bold outline",
  silhouette: "Silhouette",
  emblem: "Emblem",
  "emblem/badge": "Emblem",
  badge: "Emblem",
  "clean logo": "Clean logo",
  "clean-logo": "Clean logo",
  "flat vector": "Flat vector",
  "flat-vector": "Flat vector",
  "minimal line": "Minimal line",
  "minimal-line": "Minimal line",
};

export const studioConfig = {
  styles: STUDIO_STYLES,
  defaultStyle: DEFAULT_STUDIO_STYLE,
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
    holeDiameterMm: PRINT_DEFAULTS.holeDiameterMm,
    minWidthMm: 25,
    maxWidthMm: PRINT_MAX_SIZE_MM,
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

/**
 * Resolve a style string from the client (including legacy chip names)
 * to a current StudioStyle, or null if unknown.
 */
export function resolveStudioStyle(value: string | null | undefined): StudioStyle | null {
  if (!value || !value.trim()) return DEFAULT_STUDIO_STYLE;
  const trimmed = value.trim();
  if (isStudioStyle(trimmed)) return trimmed;
  const alias = LEGACY_STYLE_ALIASES[trimmed.toLowerCase()];
  return alias ?? null;
}
