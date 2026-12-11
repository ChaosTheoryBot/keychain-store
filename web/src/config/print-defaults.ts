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
  widthMm: 40,
  heightMm: 40,
  /** Total body thickness — slightly thicker than MakerLab’s popular 2 mm for pocket durability. */
  thicknessMm: 3,
  /** Raised artwork / color-layer height on top of the body. */
  artworkHeightMm: 0.8,
  /** Outward silhouette border (outline wall) around the subject. */
  borderMm: 1.6,
  /** Keyring hole diameter — fits common 4 mm jump-ring hardware. */
  holeDiameterMm: 4,
  /** Same as AMS_MAX_FILAMENT_COLORS — total slots, not artwork-only. */
  maxColors: AMS_MAX_FILAMENT_COLORS,
  removeBackground: true,
} as const;

export const PRINT_LIMITS = {
  minHoleDiameterMm: 3,
  maxHoleDiameterMm: 6,
  minBorderMm: 0.8,
  maxBorderMm: 3,
  minArtworkHeightMm: 0.4,
  maxArtworkHeightMm: 1.6,
  /** Keep artwork height below ~half of min thickness so the body stays solid. */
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
