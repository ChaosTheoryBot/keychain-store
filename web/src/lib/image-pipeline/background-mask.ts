/**
 * Foreground mask proposal and customer correction.
 * White-on-white and low-contrast cutouts are treated as ambiguous so the
 * customer can review the mask instead of losing logo pixels.
 */

import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";

export type BackgroundMaskAnalysis = {
  hasTransparency: boolean;
  ambiguous: boolean;
  reasons: string[];
  /** 1 = keep as foreground, 0 = background. */
  mask: Uint8Array;
  /** Original RGB with background alpha cleared when removal is safe. */
  rgba: Uint8Array;
  opaqueBefore: number;
  opaqueAfter: number;
};

function countTransparent(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if ((rgba[i] ?? 0) < 32) n++;
  }
  return n;
}

function countOpaque(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if ((rgba[i] ?? 0) >= 32) n++;
  }
  return n;
}

function cornerColors(rgba: Uint8Array, width: number, height: number) {
  const idx = [
    0,
    width - 1,
    (height - 1) * width,
    (height - 1) * width + (width - 1),
  ];
  return idx.map((i) => {
    const o = i * 4;
    return { r: rgba[o] ?? 0, g: rgba[o + 1] ?? 0, b: rgba[o + 2] ?? 0, a: rgba[o + 3] ?? 0 };
  });
}

function colorDist(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

function maskFromAlpha(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = (rgba[i * 4 + 3] ?? 0) >= 32 ? 1 : 0;
  }
  return mask;
}

function nearWhiteShare(rgba: Uint8Array): number {
  let opaque = 0;
  let white = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 32) continue;
    opaque++;
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    if (Math.min(r, g, b) >= 230 && Math.max(r, g, b) - Math.min(r, g, b) < 18) {
      white++;
    }
  }
  return opaque === 0 ? 0 : white / opaque;
}

export function analyzeBackgroundRemoval(
  rgba: Uint8Array,
  width: number,
  height: number,
  tolerance = 36,
): BackgroundMaskAnalysis {
  const n = width * height;
  const transparent = countTransparent(rgba);
  const hasTransparency = transparent > n * 0.02;
  const opaqueBefore = countOpaque(rgba);
  const reasons: string[] = [];

  if (hasTransparency) {
    const mask = maskFromAlpha(rgba, width, height);
    return {
      hasTransparency: true,
      ambiguous: false,
      reasons,
      mask,
      rgba: new Uint8Array(rgba),
      opaqueBefore,
      opaqueAfter: opaqueBefore,
    };
  }

  const proposed = buildFilledSubjectMask(rgba, width, height, tolerance);
  const opaqueAfter = proposed.opaqueCount;
  const corners = cornerColors(rgba, width, height);
  const lightCorners = corners.filter(
    (c) => c.a >= 32 && Math.min(c.r, c.g, c.b) >= 188,
  ).length;
  const cornerSpread = Math.max(
    ...corners.map((c) => colorDist(c, corners[0]!)),
  );

  const remainingWhiteShare = nearWhiteShare(proposed.rgba);
  const originalWhiteShare = nearWhiteShare(rgba);
  const keptRatio = opaqueBefore === 0 ? 1 : opaqueAfter / opaqueBefore;

  if (opaqueAfter === 0) {
    reasons.push("No foreground pixels remained after the automatic cutout.");
    reasons.push(
      "Background removal would erase most of the logo, which often happens with white artwork on a white background.",
    );
  } else if (lightCorners >= 3 && remainingWhiteShare > 0.82) {
    reasons.push(
      "White foreground and a white background are hard to separate automatically.",
    );
  } else if (
    lightCorners >= 3 &&
    originalWhiteShare > 0.9 &&
    keptRatio > 0.92
  ) {
    reasons.push(
      "The automatic cutout barely changed this mostly white image, so the foreground is uncertain.",
    );
  }
  if (cornerSpread > 48 && lightCorners > 0 && lightCorners < 4) {
    reasons.push(
      "The corners of this image are different colors, so the automatic background cutout may be uncertain.",
    );
  }

  const ambiguous = reasons.length > 0;
  // Review starts from the automatic cutout so the customer can restore
  // pixels the flood-fill removed. Original RGB stays untouched until then.
  const mask = proposed.mask;
  const outRgba = ambiguous ? new Uint8Array(rgba) : proposed.rgba;

  return {
    hasTransparency: false,
    ambiguous,
    reasons,
    mask,
    rgba: outRgba,
    opaqueBefore,
    opaqueAfter: ambiguous ? opaqueBefore : opaqueAfter,
  };
}

function cornerSpread(rgba: Uint8Array, width: number, height: number): number {
  const corners = cornerColors(rgba, width, height);
  return Math.max(...corners.map((c) => colorDist(c, corners[0]!)));
}

function medianCornerColor(rgba: Uint8Array, width: number, height: number) {
  const corners = cornerColors(rgba, width, height).filter((c) => c.a >= 32);
  if (corners.length === 0) return { r: 255, g: 255, b: 255 };
  const mid = (key: "r" | "g" | "b") => {
    const values = corners.map((c) => c[key]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 0;
  };
  return { r: mid("r"), g: mid("g"), b: mid("b") };
}

/**
 * Remove an uploaded logo's edge-connected background, including dark fields.
 * Interior logo pixels that match the background stay when they are enclosed.
 */
export function removeUploadedLogoBackground(
  rgba: Uint8Array,
  width: number,
  height: number,
  tolerance = 36,
): BackgroundMaskAnalysis {
  const n = width * height;
  const transparent = countTransparent(rgba);
  const hasTransparency = transparent > n * 0.02;
  const opaqueBefore = countOpaque(rgba);
  const reasons: string[] = [];

  if (hasTransparency) {
    const mask = maskFromAlpha(rgba, width, height);
    return {
      hasTransparency: true,
      ambiguous: false,
      reasons,
      mask,
      rgba: new Uint8Array(rgba),
      opaqueBefore,
      opaqueAfter: opaqueBefore,
    };
  }

  const spread = cornerSpread(rgba, width, height);
  if (spread > 48) {
    return analyzeBackgroundRemoval(rgba, width, height, tolerance);
  }

  const bg = medianCornerColor(rgba, width, height);
  const out = new Uint8Array(rgba);
  const visited = new Uint8Array(n);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) {
    stack.push(x, (height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    stack.push(y * width, y * width + (width - 1));
  }
  while (stack.length) {
    const i = stack.pop()!;
    if (i < 0 || i >= n || visited[i]) continue;
    visited[i] = 1;
    const o = i * 4;
    if ((out[o + 3] ?? 0) < 32) continue;
    const dist = colorDist(
      { r: out[o] ?? 0, g: out[o + 1] ?? 0, b: out[o + 2] ?? 0 },
      bg,
    );
    if (dist > tolerance) continue;
    out[o + 3] = 0;
    const x = i % width;
    const y = (i / width) | 0;
    if (x > 0) stack.push(i - 1);
    if (x + 1 < width) stack.push(i + 1);
    if (y > 0) stack.push(i - width);
    if (y + 1 < height) stack.push(i + width);
  }

  const opaqueAfter = countOpaque(out);
  const keptRatio = opaqueBefore === 0 ? 1 : opaqueAfter / opaqueBefore;
  const originalWhiteShare = nearWhiteShare(rgba);
  if (opaqueAfter === 0) {
    reasons.push("No foreground pixels remained after the automatic cutout.");
    reasons.push(
      "Background removal would erase most of the logo, which often happens with white artwork on a white background.",
    );
  } else if (originalWhiteShare > 0.9 && keptRatio > 0.92) {
    reasons.push(
      "The automatic cutout barely changed this mostly white image, so the foreground is uncertain.",
    );
  } else if (keptRatio > 0.985) {
    reasons.push(
      "The automatic cutout barely changed this image, so the foreground is uncertain.",
    );
  }

  const ambiguous = reasons.length > 0;
  const mask = maskFromAlpha(ambiguous ? rgba : out, width, height);
  return {
    hasTransparency: false,
    ambiguous,
    reasons,
    mask,
    rgba: ambiguous ? new Uint8Array(rgba) : out,
    opaqueBefore,
    opaqueAfter: ambiguous ? opaqueBefore : opaqueAfter,
  };
}

export function applyForegroundMask(
  rgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(rgba);
  const n = width * height;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) out[i * 4 + 3] = 0;
    else if ((out[i * 4 + 3] ?? 0) < 32) out[i * 4 + 3] = 255;
  }
  return out;
}

export function maskFromPngRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4;
    const lum = ((rgba[o] ?? 0) + (rgba[o + 1] ?? 0) + (rgba[o + 2] ?? 0)) / 3;
    const a = rgba[o + 3] ?? 0;
    mask[i] = a >= 32 && lum >= 128 ? 1 : 0;
  }
  return mask;
}
