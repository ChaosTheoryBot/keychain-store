/**
 * Uniform Contour margin: inset from artwork silhouette to plate edge
 * must be even on every side, and artwork must not be clipped.
 */

import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";
import type { Point2 } from "@/lib/preview/plate-geometry";

export type SideMarginsMm = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type UniformMarginMeasure = {
  clipped: boolean;
  sides: SideMarginsMm;
  minMm: number;
  maxMm: number;
  spreadMm: number;
  ok: boolean;
  issues: string[];
};

export function resizeRgbaNearest(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return Uint8Array.from(rgba);
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.round((y * (srcH - 1)) / Math.max(dstH - 1, 1)));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(
        srcW - 1,
        Math.round((x * (srcW - 1)) / Math.max(dstW - 1, 1)),
      );
      const si = (sy * srcW + sx) * 4;
      const di = (y * dstW + x) * 4;
      out[di] = rgba[si] ?? 0;
      out[di + 1] = rgba[si + 1] ?? 0;
      out[di + 2] = rgba[si + 2] ?? 0;
      out[di + 3] = rgba[si + 3] ?? 0;
    }
  }
  return out;
}

export function alphaBounds(
  rgba: Uint8Array,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number } {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((rgba[(y * width + x) * 4 + 3] ?? 0) < 16) continue;
      found = true;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!found) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, w: width, h: height };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: Math.max(1, maxX - minX + 1),
    h: Math.max(1, maxY - minY + 1),
  };
}

/** Bounding box of the filled subject (not raw alpha / opaque backdrop). */
export function subjectBounds(
  rgba: Uint8Array,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number } {
  const { mask } = buildFilledSubjectMask(rgba, width, height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      found = true;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!found) return alphaBounds(rgba, width, height);
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: Math.max(1, maxX - minX + 1),
    h: Math.max(1, maxY - minY + 1),
  };
}

export function cropRgba(
  rgba: Uint8Array,
  width: number,
  bounds: { minX: number; minY: number; w: number; h: number },
): Uint8Array {
  const out = new Uint8Array(bounds.w * bounds.h * 4);
  for (let y = 0; y < bounds.h; y++) {
    for (let x = 0; x < bounds.w; x++) {
      const si = ((bounds.minY + y) * width + (bounds.minX + x)) * 4;
      const di = (y * bounds.w + x) * 4;
      out[di] = rgba[si] ?? 0;
      out[di + 1] = rgba[si + 1] ?? 0;
      out[di + 2] = rgba[si + 2] ?? 0;
      out[di + 3] = rgba[si + 3] ?? 0;
    }
  }
  return out;
}

/** Paint logo subject into a plate mask so a clipped AI outline cannot drop art. */
export function unionLogoIntoMask(
  logoRgba: Uint8Array,
  maskRgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const { mask } = buildFilledSubjectMask(logoRgba, width, height);
  const out = new Uint8Array(maskRgba);
  for (let i = 0; i < width * height; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    out[o] = 255;
    out[o + 1] = 255;
    out[o + 2] = 255;
    out[o + 3] = 255;
  }
  return out;
}

function isMaskOn(rgba: Uint8Array, i: number): boolean {
  const a = rgba[i * 4 + 3] ?? 0;
  if (a < 24) return false;
  const lum = ((rgba[i * 4] ?? 0) + (rgba[i * 4 + 1] ?? 0) + (rgba[i * 4 + 2] ?? 0)) / 3;
  return lum >= 160;
}

/**
 * Pixel-space min inset from logo subject edge to plate-mask edge, per side.
 */
export function measureMaskSideInsetsPx(
  logoRgba: Uint8Array,
  maskRgba: Uint8Array,
  width: number,
  height: number,
  maxSearchPx: number,
): { sides: SideMarginsMm; clipped: boolean; minPx: number } {
  const { mask: logo } = buildFilledSubjectMask(logoRgba, width, height);
  const search = Math.max(2, Math.ceil(maxSearchPx));
  const buckets: Record<keyof SideMarginsMm, number[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  let clipped = false;

  const insetAt = (x: number, y: number, dx: number, dy: number): number => {
    for (let s = 0; s <= search; s++) {
      const xx = x + dx * s;
      const yy = y + dy * s;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) return s;
      if (!isMaskOn(maskRgba, yy * width + xx)) return s;
    }
    return search;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!logo[y * width + x]) continue;
      if (!isMaskOn(maskRgba, y * width + x)) clipped = true;
      const edgeL = x === 0 || !logo[y * width + (x - 1)];
      const edgeR = x === width - 1 || !logo[y * width + (x + 1)];
      const edgeT = y === 0 || !logo[(y - 1) * width + x];
      const edgeB = y === height - 1 || !logo[(y + 1) * width + x];
      if (edgeL) buckets.left.push(insetAt(x, y, -1, 0));
      if (edgeR) buckets.right.push(insetAt(x, y, 1, 0));
      if (edgeT) buckets.top.push(insetAt(x, y, 0, -1));
      if (edgeB) buckets.bottom.push(insetAt(x, y, 0, 1));
    }
  }

  const pct = (arr: number[], p: number) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] ?? 0;
  };
  // 20th percentile: ignore a few AA outliers, still catch a tight side.
  const sides: SideMarginsMm = {
    left: pct(buckets.left, 0.2),
    right: pct(buckets.right, 0.2),
    top: pct(buckets.top, 0.2),
    bottom: pct(buckets.bottom, 0.2),
  };
  const minPx = Math.min(sides.left, sides.right, sides.top, sides.bottom);
  return { sides, clipped, minPx };
}

function pointInPoly(pt: Point2, poly: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const inter =
      a.y > pt.y !== b.y > pt.y &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y + 1e-12) + a.x;
    if (inter) inside = !inside;
  }
  return inside;
}

/**
 * Map logo boundary samples into plate mm and measure inset to the outline.
 * Loop-side samples near the hole are skipped so the tab does not inflate top.
 */
export function measureUniformLogoMargin(opts: {
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  artCenter: Point2;
  artHalfW: number;
  artHalfH: number;
  marginMm: number;
}): UniformMarginMeasure {
  const bounds = subjectBounds(opts.logoRgba, opts.logoWidth, opts.logoHeight);
  const logoRgba = cropRgba(opts.logoRgba, opts.logoWidth, bounds);
  const logoWidth = bounds.w;
  const logoHeight = bounds.h;
  const { mask } = buildFilledSubjectMask(logoRgba, logoWidth, logoHeight);
  const buckets: Record<keyof SideMarginsMm, number[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  let clipped = false;
  const holeSkipR = opts.hole.radiusMm * 3 + 4;
  const step = Math.max(1, Math.floor(Math.min(logoWidth, logoHeight) / 180));

  let minX = logoWidth;
  let maxX = 0;
  let minY = logoHeight;
  let maxY = 0;
  for (let y = 0; y < logoHeight; y++) {
    for (let x = 0; x < logoWidth; x++) {
      if (!mask[y * logoWidth + x]) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }

  const toMm = (x: number, y: number): Point2 => {
    const u = x / Math.max(logoWidth - 1, 1);
    const v = y / Math.max(logoHeight - 1, 1);
    return {
      x: opts.artCenter.x - opts.artHalfW + u * opts.artHalfW * 2,
      y: opts.artCenter.y + opts.artHalfH - v * opts.artHalfH * 2,
    };
  };

  for (let y = minY; y <= maxY; y += step) {
    for (let x = minX; x <= maxX; x += step) {
      if (!mask[y * logoWidth + x]) continue;
      const edgeL = x - step < 0 || !mask[y * logoWidth + Math.max(0, x - step)];
      const edgeR =
        x + step >= logoWidth ||
        !mask[y * logoWidth + Math.min(logoWidth - 1, x + step)];
      const edgeT = y - step < 0 || !mask[Math.max(0, y - step) * logoWidth + x];
      const edgeB =
        y + step >= logoHeight ||
        !mask[Math.min(logoHeight - 1, y + step) * logoWidth + x];
      if (!edgeL && !edgeR && !edgeT && !edgeB) continue;

      const clearToBorder = (dx: number, dy: number) => {
        let xx = x + dx;
        let yy = y + dy;
        while (xx >= 0 && yy >= 0 && xx < logoWidth && yy < logoHeight) {
          if (mask[yy * logoWidth + xx]) return false;
          xx += dx;
          yy += dy;
        }
        return true;
      };
      const outerL = edgeL && clearToBorder(-1, 0);
      const outerR = edgeR && clearToBorder(1, 0);
      const outerT = edgeT && clearToBorder(0, -1);
      const outerB = edgeB && clearToBorder(0, 1);
      if (!outerL && !outerR && !outerT && !outerB) continue;

      const mm = toMm(x, y);
      const nearHole =
        Math.hypot(mm.x - opts.hole.x, mm.y - opts.hole.y) < holeSkipR;
      if (!pointInPoly(mm, opts.exterior)) {
        clipped = true;
        continue;
      }
      // Only the design's outer extremities define side margins. A left-edge
      // sample on an interior row (e.g. Baymont house vs the wordmark) is not
      // the left inset of the whole plate.
      const band = Math.max(2, Math.round(Math.min(logoWidth, logoHeight) * 0.06));
      const extL = outerL && x <= minX + band;
      const extR = outerR && x >= maxX - band;
      const extT = outerT && y <= minY + band;
      const extB = outerB && y >= maxY - band;
      if (!extL && !extR && !extT && !extB) continue;
      const ray = (dx: number, dy: number) => {
        const stepMm = 0.08;
        for (let s = 0; s <= 160; s++) {
          const p = { x: mm.x + dx * s * stepMm, y: mm.y + dy * s * stepMm };
          if (!pointInPoly(p, opts.exterior)) return s * stepMm;
        }
        return 160 * stepMm;
      };
      if (extL) buckets.left.push(ray(-1, 0));
      if (extR) buckets.right.push(ray(1, 0));
      if (extT && !nearHole) {
        const d = ray(0, 1);
        // Rays that climb the hanging loop are not the body top inset.
        if (d <= opts.marginMm * 2.4) buckets.top.push(d);
      }
      if (extB) buckets.bottom.push(ray(0, -1));
    }
  }

  const pct = (arr: number[], p: number) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] ?? 0;
  };
  const sides: SideMarginsMm = {
    left: pct(buckets.left, 0.25),
    right: pct(buckets.right, 0.25),
    top: pct(buckets.top, 0.25),
    bottom: pct(buckets.bottom, 0.25),
  };
  const vals = [sides.left, sides.right, sides.bottom, sides.top].filter(
    (v) => v > 0,
  );
  const minMm = vals.length ? Math.min(...vals) : 0;
  const maxMm = vals.length ? Math.max(...vals) : 0;
  const spreadMm = maxMm - minMm;
  const issues: string[] = [];
  if (clipped) issues.push("Artwork is clipped by the plate outline.");
  const floor = Math.max(0.4, opts.marginMm * 0.42);
  if (minMm < floor) {
    issues.push("A plate side is tighter than the required uniform margin.");
  }
  const allowedSpread = Math.max(1.6, opts.marginMm * 0.85);
  if (spreadMm > allowedSpread) {
    issues.push("Margins around the design are not uniform on every side.");
  }
  return {
    clipped,
    sides,
    minMm,
    maxMm,
    spreadMm,
    ok: issues.length === 0,
    issues,
  };
}
