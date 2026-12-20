/**
 * Enforce 0.4 mm min feature / min gap at print size (nozzle width).
 * Morphological close fills narrow gaps; dilation thickens thin strokes.
 */

import {
  MANUFACTURING_TOLERANCE_MM,
  radiusPxForMm,
} from "@/config/manufacturing-tolerance";
import { PRINT_DEFAULTS } from "@/config/print-defaults";
import type { PipelineWarning } from "@/lib/image-pipeline/types";

export type PrintabilityResult = {
  rgba: Uint8Array;
  warnings: PipelineWarning[];
  thickened: boolean;
  gapsClosed: boolean;
};

function toMask(rgba: Uint8Array, n: number): Uint8Array {
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = (rgba[i * 4 + 3] ?? 0) >= 128 ? 1 : 0;
  return mask;
}

function dilate(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const out = new Uint8Array(mask.length);
  const r = Math.max(1, radius);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0;
      for (let dy = -r; dy <= r && !on; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          if (mask[yy * width + xx]) {
            on = 1;
            break;
          }
        }
      }
      out[y * width + x] = on;
    }
  }
  return out;
}

function erode(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const out = new Uint8Array(mask.length);
  const r = Math.max(1, radius);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 1;
      for (let dy = -r; dy <= r && on; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) {
            on = 0;
            break;
          }
          if (!mask[yy * width + xx]) {
            on = 0;
            break;
          }
        }
      }
      out[y * width + x] = on;
    }
  }
  return out;
}

/** Count opaque pixels whose chebyshev distance to transparent is ≤ halfR. */
function countThinPixels(
  mask: Uint8Array,
  width: number,
  height: number,
  halfR: number,
): number {
  let thin = 0;
  const r = Math.max(1, halfR);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      let nearTransparent = false;
      for (let dy = -r; dy <= r && !nearTransparent; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) === 0) continue;
          if (Math.max(Math.abs(dx), Math.abs(dy)) > r) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) {
            nearTransparent = true;
            break;
          }
          if (!mask[yy * width + xx]) {
            nearTransparent = true;
            break;
          }
        }
      }
      // Approximate: if both left and right (or up/down) hit transparent within r → thin
      let left = 0;
      for (let k = x; k >= 0 && left <= r + 1; k--, left++) {
        if (!mask[y * width + k]) break;
      }
      let right = 0;
      for (let k = x; k < width && right <= r + 1; k++, right++) {
        if (!mask[y * width + k]) break;
      }
      const widthPx = left + right - 1;
      if (widthPx > 0 && widthPx < r * 2) thin++;
    }
  }
  return thin;
}

function applyMaskToRgba(
  rgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  const n = width * height;
  // For newly opaque pixels from dilation, sample nearest original opaque color
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (!mask[i]) {
      out[o + 3] = 0;
      continue;
    }
    if ((rgba[o + 3] ?? 0) >= 128) continue;
    // Fill from neighborhood average of opaque originals
    const x = i % width;
    const y = (i / width) | 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let c = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const j = (yy * width + xx) * 4;
        if ((rgba[j + 3] ?? 0) < 128) continue;
        r += rgba[j]!;
        g += rgba[j + 1]!;
        b += rgba[j + 2]!;
        c++;
      }
    }
    if (c === 0) {
      out[o] = 245;
      out[o + 1] = 245;
      out[o + 2] = 240;
      out[o + 3] = 255;
    } else {
      out[o] = Math.round(r / c);
      out[o + 1] = Math.round(g / c);
      out[o + 2] = Math.round(b / c);
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Close gaps narrower than tolerance and thicken features thinner than tolerance.
 * `targetWidthMm` is the intended print width for px↔mm scaling.
 */
export function enforceManufacturingTolerance(
  rgba: Uint8Array,
  width: number,
  height: number,
  opts?: { targetWidthMm?: number; toleranceMm?: number },
): PrintabilityResult {
  const targetWidthMm = opts?.targetWidthMm ?? PRINT_DEFAULTS.widthMm;
  const tolMm = opts?.toleranceMm ?? MANUFACTURING_TOLERANCE_MM;
  const warnings: PipelineWarning[] = [];
  const n = width * height;
  let mask = toMask(rgba, n);

  // Half-gap radius: closing with r fills gaps up to ~2r wide.
  const gapR = Math.max(1, Math.ceil(radiusPxForMm(tolMm, width, targetWidthMm) / 2));
  const featureR = Math.max(1, Math.ceil(radiusPxForMm(tolMm, width, targetWidthMm) / 2));

  const thinBefore = countThinPixels(mask, width, height, featureR);
  const closed = erode(dilate(mask, width, height, gapR), width, height, gapR);
  let gapsClosed = false;
  {
    let changed = 0;
    for (let i = 0; i < n; i++) if (closed[i] !== mask[i]) changed++;
    if (changed > 0) {
      gapsClosed = true;
      mask = closed;
      warnings.push({
        code: "gaps_closed",
        message: `Narrow gaps under ~${tolMm} mm were merged for printability (nozzle width).`,
        detail: { toleranceMm: tolMm, pixelsChanged: changed },
      });
    } else if (thinBefore > 40) {
      // Detected narrow corridors but close didn't change much — still warn
      warnings.push({
        code: "narrow_gaps",
        message: `Some gaps look narrower than ~${tolMm} mm at print size and may fuse when printed.`,
        detail: { toleranceMm: tolMm },
      });
    }
  }

  const thinAfterClose = countThinPixels(mask, width, height, featureR);
  let thickened = false;
  if (thinAfterClose > 30) {
    const grown = dilate(mask, width, height, featureR);
    let changed = 0;
    for (let i = 0; i < n; i++) if (grown[i] !== mask[i]) changed++;
    if (changed > 0) {
      thickened = true;
      mask = grown;
      warnings.push({
        code: "features_thickened",
        message: `Strokes/details thinner than ~${tolMm} mm were thickened to the nozzle minimum.`,
        detail: { toleranceMm: tolMm, pixelsChanged: changed },
      });
    } else {
      warnings.push({
        code: "strokes_below_tolerance",
        message: `Some details are thinner than ~${tolMm} mm at print size and may not survive printing.`,
        detail: { toleranceMm: tolMm },
      });
    }
  }

  const out = applyMaskToRgba(rgba, mask, width, height);
  return { rgba: out, warnings, thickened, gapsClosed };
}
