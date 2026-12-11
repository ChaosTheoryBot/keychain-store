/**
 * Sensible P1S + AMS defaults for the MakerWorld-style customer flow.
 * Clamped by FALLBACK_CONSTRAINTS so every order stays printable.
 */

/**
 * Hard AMS limit: TOTAL distinct filament colors on one keychain,
 * including base/body, border, artwork regions, and text. Never exceed 4.
 */
export const AMS_MAX_FILAMENT_COLORS = 4 as const;

export const PRINT_DEFAULTS = {
  /** Owner: default 50 mm on the longest axis (max envelope still 60 mm). */
  widthMm: 50,
  heightMm: 50,
  /** Owner decision: 4 mm total body thickness. */
  thicknessMm: 4,
  /**
   * Raised artwork height when finish is Embossed (default).
   * Flat → 0 · Deep Embossed → 1.0 (see FINISH_OPTIONS).
   */
  artworkHeightMm: 0.6,
  /**
   * Outward silhouette border. Must be ≥ hole wall clearance (3 mm) so the
   * ring keeps enough material around a 5 mm hole.
   */
  borderMm: 3,
  /** Owner decision: 5 mm keyring hole. */
  holeDiameterMm: 5,
  /** Minimum solid material around the ring hole (owner: ≥3 mm). */
  holeWallMm: 3,
  /** Same as AMS_MAX_FILAMENT_COLORS — total slots, not artwork-only. */
  maxColors: AMS_MAX_FILAMENT_COLORS,
  removeBackground: true,
  /** Owner decision: $14.99 base (1499¢). Authoritative value is DB pricing_tiers. */
  basePriceCents: 1499,
} as const;

/** Max printable footprint (owner decision). */
export const PRINT_MAX_SIZE_MM = 60 as const;

export const PRINT_LIMITS = {
  minWidthMm: 25,
  maxWidthMm: PRINT_MAX_SIZE_MM,
  minHeightMm: 25,
  maxHeightMm: PRINT_MAX_SIZE_MM,
  minThicknessMm: 4,
  maxThicknessMm: 4,
  minHoleDiameterMm: 5,
  maxHoleDiameterMm: 5,
  minHoleWallMm: 3,
  minBorderMm: 3,
  maxBorderMm: 3,
  /** 0 allowed for Flat finish (flush color film). */
  minArtworkHeightMm: 0,
  maxArtworkHeightMm: 1.6,
  /** Keep artwork height below ~half of thickness so the body stays solid. */
  maxArtworkHeightFractionOfThickness: 0.45,
} as const;

export function clampHoleDiameterMm(value: number): number {
  return Math.min(
    PRINT_LIMITS.maxHoleDiameterMm,
    Math.max(PRINT_LIMITS.minHoleDiameterMm, value),
  );
}

export function clampBorderMm(value: number): number {
  return Math.min(
    PRINT_LIMITS.maxBorderMm,
    Math.max(PRINT_LIMITS.minBorderMm, value),
  );
}

export function clampArtworkHeightMm(
  value: number,
  thicknessMm: number,
): number {
  const hardMax = Math.min(
    PRINT_LIMITS.maxArtworkHeightMm,
    thicknessMm * PRINT_LIMITS.maxArtworkHeightFractionOfThickness,
  );
  return Math.min(
    hardMax,
    Math.max(PRINT_LIMITS.minArtworkHeightMm, value),
  );
}
