/**
 * Sensible P1S + AMS defaults for the MakerWorld-style customer flow.
 * Clamped by FALLBACK_CONSTRAINTS so every order stays printable.
 *
 * Design-engine increment: spec defaults for the 2D PNG (75 mm, 1.5 mm
 * contour, 2 mm body, 2.5 mm loop wall) without removing customer controls.
 */

/**
 * Hard AMS limit: TOTAL distinct filament colors on one keychain,
 * including base/body, border, artwork regions, and text. Never exceed 4.
 */
export const AMS_MAX_FILAMENT_COLORS = 4 as const;

/**
 * Printed body thickness required by the live catalog (exactly 4 mm).
 * Cart checkout must send this value. `PRINT_DEFAULTS.thicknessMm` is the
 * 2 mm 2D backing used for eventual conversion, which the catalog rejects.
 */
export const CATALOG_THICKNESS_MM = 4 as const;

export const PRINT_DEFAULTS = {
  /** Default footprint; spec max overall width is 75 mm. */
  widthMm: 75,
  heightMm: 75,
  /** Spec: backing thickness for eventual 3D conversion. */
  thicknessMm: 2,
  /** Raised artwork / color-layer height on top of the body. */
  artworkHeightMm: 0.6,
  /**
   * Exterior contour offset. Spec default 1.5 mm.
   * Loop wall is independent so a 6 mm hole can still keep ≥2.5 mm of material.
   */
  borderMm: 1.5,
  /** Owner: 6 mm keyring hole so a key ring fits more easily. */
  holeDiameterMm: 6,
  /**
   * Minimum solid material around the ring hole (spec ≥2.5 mm).
   * Always clamped ≥ manufacturing nozzle tolerance (0.4 mm).
   */
  holeWallMm: 2.5,
  /** Outer loop diameter 11 mm (hole 6 + 2×2.5 wall). */
  loopOuterDiameterMm: 11,
  /** Spec: minimum connection neck and structural bridge. */
  loopNeckMm: 5,
  minBridgeWidthMm: 2,
  /** Same as AMS_MAX_FILAMENT_COLORS — total slots, not artwork-only. */
  maxColors: AMS_MAX_FILAMENT_COLORS,
  removeBackground: true,
  /** Owner decision: $14.99 base (1499¢). Authoritative value is the centralized catalog. */
  basePriceCents: 1499,
} as const;

/** Max printable footprint (spec default). */
export const PRINT_MAX_SIZE_MM = 75 as const;

export const PRINT_LIMITS = {
  minWidthMm: 25,
  maxWidthMm: PRINT_MAX_SIZE_MM,
  minHeightMm: 25,
  maxHeightMm: PRINT_MAX_SIZE_MM,
  minThicknessMm: 2,
  maxThicknessMm: 6,
  minHoleDiameterMm: 4,
  maxHoleDiameterMm: 8,
  minHoleWallMm: 2.5,
  minBorderMm: 0.4,
  maxBorderMm: 4,
  minArtworkHeightMm: 0.4,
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
