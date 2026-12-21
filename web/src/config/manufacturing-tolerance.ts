/**
 * Store nozzle is 0.2 mm. Minimum printable feature size and gap stay
 * 0.4 mm at the real keychain footprint. Loop ring wall uses the spec floor.
 */

/** Nozzle / min feature & min gap (mm) at print size. */
export const MANUFACTURING_TOLERANCE_MM = 0.4;

/**
 * Minimum solid material around the hanging-loop hole.
 * Spec default wall is 2.5 mm; never below nozzle tolerance.
 */
export const MIN_LOOP_WALL_MM = 2.5;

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
