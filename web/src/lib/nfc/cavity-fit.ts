/**
 * Client-side NFC cavity fit heuristic (authoritative check is manufacturing).
 * Default cavity: 25.5 mm diameter + edge/ring clearances inside ≤60 mm body.
 */

export const NFC_CAVITY_DEFAULTS = {
  diameterMm: 25.5,
  depthMm: 0.5,
  exteriorWallMm: 0.8,
  /** Rough minimum body clear diameter needed including clearances */
  minClearBodyMm: 32,
} as const;

export type NfcFitClientResult = {
  ok: boolean;
  reason: string;
};

export function estimateNfcCavityFit(opts: {
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  shape: string;
}): NfcFitClientResult {
  const { widthMm, heightMm, thicknessMm } = opts;
  const needZ =
    NFC_CAVITY_DEFAULTS.exteriorWallMm +
    NFC_CAVITY_DEFAULTS.depthMm +
    0.16;
  if (thicknessMm + 1e-6 < needZ) {
    return {
      ok: false,
      reason: `Body thickness ${thicknessMm} mm is too thin for an embedded NFC cavity (need ≥ ${needZ.toFixed(2)} mm).`,
    };
  }
  const clear = Math.min(widthMm, heightMm);
  if (clear + 1e-6 < NFC_CAVITY_DEFAULTS.minClearBodyMm) {
    return {
      ok: false,
      reason: `This size (~${clear.toFixed(0)} mm clear) is too small for a ${NFC_CAVITY_DEFAULTS.diameterMm} mm NFC cavity. Increase size toward 60 mm or disable NFC.`,
    };
  }
  return { ok: true, reason: "" };
}
