/**
 * Shock: 0.4 mm nozzle width = minimum printable feature size and gap
 * at the real keychain footprint. Loop ring wall uses a stronger sensible floor.
 */

/** Nozzle / min feature & min gap (mm) at print size. */
export const MANUFACTURING_TOLERANCE_MM = 0.4;

/**
 * Sensible minimum solid material around the hanging-loop hole.
 * Always ≥ MANUFACTURING_TOLERANCE_MM; owner default stays 3 mm for strength.
 */
export const MIN_LOOP_WALL_MM = 3;

export function clampLoopWallMm(wallMm: number): number {
  return Math.max(MIN_LOOP_WALL_MM, MANUFACTURING_TOLERANCE_MM, wallMm);
}

export function pxPerMm(imageWidthPx: number, targetWidthMm: number): number {
  return imageWidthPx / Math.max(targetWidthMm, 1);
}

/** Pixel radius covering at least `mm` at the given scale (ceil, ≥1). */
export function radiusPxForMm(
  mm: number,
  imageWidthPx: number,
  targetWidthMm: number,
): number {
  const ppm = pxPerMm(imageWidthPx, targetWidthMm);
  return Math.max(1, Math.ceil(mm * ppm));
}
