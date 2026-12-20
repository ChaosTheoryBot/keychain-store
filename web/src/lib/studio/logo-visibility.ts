/**
 * Make every opaque logo pixel visible to the image model and the studio preview.
 * Transparent uploads often hide black lettering when the viewer composites onto black.
 */

import { luminance } from "@/lib/image-pipeline/color";

const MIN_ALPHA = 32;

export type Rgb = { r: number; g: number; b: number };

export function contrastBackdropForLogo(
  rgba: Uint8Array,
  width: number,
  height: number,
): Rgb {
  let hasDark = false;
  let hasLight = false;
  let opaque = 0;
  let transparent = 0;
  let lumSum = 0;
  const total = width * height;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < MIN_ALPHA) {
      transparent++;
      continue;
    }
    opaque++;
    const lum = luminance({
      r: rgba[o] ?? 0,
      g: rgba[o + 1] ?? 0,
      b: rgba[o + 2] ?? 0,
    });
    lumSum += lum;
    if (lum < 40) hasDark = true;
    if (lum > 215) hasLight = true;
  }
  // Cutout uploads can store light lettering as transparency. A few light
  // fringe pixels must not flip the plate to black and hide those words.
  if (transparent > total * 0.2 && opaque > 0) {
    return lumSum / opaque >= 150
      ? { r: 26, g: 26, b: 26 }
      : { r: 245, g: 245, b: 240 };
  }
  if (hasDark && hasLight) return { r: 128, g: 128, b: 128 };
  if (hasLight) return { r: 26, g: 26, b: 26 };
  return { r: 245, g: 245, b: 240 };
}

/** Composite transparent pixels onto a contrasting plate. Opaque pixels stay. */
export function flattenLogoOntoContrast(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const backdrop = contrastBackdropForLogo(rgba, width, height);
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const alpha = rgba[o + 3] ?? 0;
    if (alpha < MIN_ALPHA) {
      out[o] = backdrop.r;
      out[o + 1] = backdrop.g;
      out[o + 2] = backdrop.b;
      out[o + 3] = 255;
      continue;
    }
    const a = alpha / 255;
    out[o] = Math.round((rgba[o] ?? 0) * a + backdrop.r * (1 - a));
    out[o + 1] = Math.round((rgba[o + 1] ?? 0) * a + backdrop.g * (1 - a));
    out[o + 2] = Math.round((rgba[o + 2] ?? 0) * a + backdrop.b * (1 - a));
    out[o + 3] = 255;
  }
  return out;
}
