/**
 * Client-side silhouette extraction for the 3D preview.
 * Mirrors the manufacturing engine's contoured plate: unite all subject
 * components (bridges + margin), then attach an integrated loop.
 *
 * Contours use marching-squares / subpixel radial traces + Chaikin smooth,
 * then fine polylines (chord ≈ 0.035 mm) — not coarse 96-spoke radial flats.
 */

import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";
import {
  DEFAULT_CHORD_TOLERANCE_MM,
  LETTER_GAP_MORPH_CLOSE_FRAC,
  bridgeShallowConcavities,
  densifyMaxEdge,
  maxUnbridgedShallowBayDepth,
  prepareMaskSupersampled,
  shallowConcaveDepthLimit,
  smoothContourFromMask,
  snapCollinearRuns,
  type Point2 as ContourPoint,
} from "@/lib/preview/contour-smooth";
import {
  attachIntegratedRing,
  buildEmptyStatePlate,
  normalizeLoopSide,
} from "@/lib/preview/plate-geometry";

export type Point2 = ContourPoint;

export type SilhouettePath = {
  /** Outer ring in normalized mm-ish coords centered at origin, Y up */
  exterior: Point2[];
  holes: Point2[][];
  widthMm: number;
  heightMm: number;
  /** Suggested ring-hole center (top of outline) */
  hole: { x: number; y: number; radiusMm: number };
  /** Body center for artwork (ignores loop AABB shift). */
  artCenter: Point2;
};

/** Drop crumbs smaller than minPixels; keep every significant component. */
function dropTinyComponents(
  mask: Uint8Array,
  width: number,
  height: number,
  minPixels: number,
): Uint8Array {
  const n = width * height;
  const seen = new Uint8Array(n);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!mask[i] || seen[i]) continue;
    const blob: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      blob.push(j);
      const x = j % width;
      const y = (j / width) | 0;
      const nbs = [
        x > 0 ? j - 1 : -1,
        x + 1 < width ? j + 1 : -1,
        y > 0 ? j - width : -1,
        y + 1 < height ? j + width : -1,
      ];
      for (const nb of nbs) {
        if (nb < 0 || seen[nb] || !mask[nb]) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
    if (blob.length >= minPixels) {
      for (const j of blob) out[j] = 1;
    }
  }
  return out;
}

/** Felzenszwalb 1D squared Euclidean distance transform. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s =
      (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const dx = q - v[k]!;
    d[q] = dx * dx + f[v[k]!]!;
  }
}

/** Squared distance to nearest seed pixel (mask==1). OOB is not a seed. */
function squaredDistanceToMask(
  mask: Uint8Array,
  width: number,
  height: number,
  seedOn: boolean,
): Float64Array {
  const n = width * height;
  const inf = 1e20;
  const grid = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const on = Boolean(mask[i]);
    grid[i] = on === seedOn ? 0 : inf;
  }
  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x]!;
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) grid[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = grid[y * width + x]!;
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) grid[y * width + x] = d[x]!;
  }
  return grid;
}

function dilateMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return mask.slice();
  const dist = squaredDistanceToMask(mask, width, height, true);
  const out = new Uint8Array(mask.length);
  const r2 = r * r;
  for (let i = 0; i < out.length; i++) out[i] = dist[i]! <= r2 ? 1 : 0;
  return out;
}

function erodeMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return mask.slice();
  // OOB counts as empty: pad with zeros, EDT to background, crop back.
  const pw = width + 2;
  const ph = height + 2;
  const padded = new Uint8Array(pw * ph);
  for (let y = 0; y < height; y++) {
    padded.set(mask.subarray(y * width, y * width + width), (y + 1) * pw + 1);
  }
  const dist = squaredDistanceToMask(padded, pw, ph, false);
  const out = new Uint8Array(mask.length);
  const r2 = r * r;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] =
        mask[y * width + x] && dist[(y + 1) * pw + (x + 1)]! > r2 ? 1 : 0;
    }
  }
  return out;
}

type MaskComponent = {
  pixels: number[];
  cx: number;
  cy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

function listComponents(
  mask: Uint8Array,
  width: number,
  height: number,
): MaskComponent[] {
  const n = width * height;
  const seen = new Uint8Array(n);
  const comps: MaskComponent[] = [];
  for (let i = 0; i < n; i++) {
    if (!mask[i] || seen[i]) continue;
    const pixels: number[] = [];
    const stack = [i];
    seen[i] = 1;
    let sumX = 0;
    let sumY = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    while (stack.length) {
      const j = stack.pop()!;
      pixels.push(j);
      const x = j % width;
      const y = (j / width) | 0;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const nbs = [
        x > 0 ? j - 1 : -1,
        x + 1 < width ? j + 1 : -1,
        y > 0 ? j - width : -1,
        y + 1 < height ? j + width : -1,
      ];
      for (const nb of nbs) {
        if (nb < 0 || seen[nb] || !mask[nb]) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
    comps.push({
      pixels,
      cx: sumX / pixels.length,
      cy: sumY / pixels.length,
      minX,
      maxX,
      minY,
      maxY,
    });
  }
  return comps;
}

/** Approximate nearest-pixel distance between two components (bbox + samples). */
function componentGap(
  a: MaskComponent,
  b: MaskComponent,
  width: number,
): number {
  // Fast reject via expanded bboxes
  const gapX = Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX));
  const gapY = Math.max(0, Math.max(a.minY - b.maxY, b.minY - a.maxY));
  if (gapX === 0 && gapY === 0) return 0;
  let best = Infinity;
  const stepA = Math.max(1, (a.pixels.length / 64) | 0);
  const stepB = Math.max(1, (b.pixels.length / 64) | 0);
  for (let i = 0; i < a.pixels.length; i += stepA) {
    const pa = a.pixels[i]!;
    const ax = pa % width;
    const ay = (pa / width) | 0;
    for (let j = 0; j < b.pixels.length; j += stepB) {
      const pb = b.pixels[j]!;
      const bx = pb % width;
      const by = (pb / width) | 0;
      const d = Math.hypot(ax - bx, ay - by);
      if (d < best) best = d;
    }
  }
  return best;
}

function nearestPair(
  a: MaskComponent,
  b: MaskComponent,
  width: number,
): { ax: number; ay: number; bx: number; by: number } {
  let best = Infinity;
  let ax = a.cx;
  let ay = a.cy;
  let bx = b.cx;
  let by = b.cy;
  const stepA = Math.max(1, (a.pixels.length / 96) | 0);
  const stepB = Math.max(1, (b.pixels.length / 96) | 0);
  for (let i = 0; i < a.pixels.length; i += stepA) {
    const pa = a.pixels[i]!;
    const x0 = pa % width;
    const y0 = (pa / width) | 0;
    for (let j = 0; j < b.pixels.length; j += stepB) {
      const pb = b.pixels[j]!;
      const x1 = pb % width;
      const y1 = (pb / width) | 0;
      const d = Math.hypot(x0 - x1, y0 - y1);
      if (d < best) {
        best = d;
        ax = x0;
        ay = y0;
        bx = x1;
        by = y1;
      }
    }
  }
  return { ax, ay, bx, by };
}

function paintStadium(
  mask: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
) {
  const r = Math.max(1, Math.round(radius));
  const steps = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    const xMin = Math.max(0, Math.floor(cx - r));
    const xMax = Math.min(width - 1, Math.ceil(cx + r));
    const yMin = Math.max(0, Math.floor(cy - r));
    const yMax = Math.min(height - 1, Math.ceil(cy + r));
    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) {
          mask[y * width + x] = 1;
        }
      }
    }
  }
}

/** Fill enclosed background pockets so the die-cut plate is solid (counters filled). */
function fillInteriorHoles(
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const out = mask.slice();
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const push = (i: number) => {
    if (i < 0 || i >= n || seen[i] || out[i]) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + (width - 1));
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    const y = (i / width) | 0;
    if (x > 0) push(i - 1);
    if (x + 1 < width) push(i + 1);
    if (y > 0) push(i - width);
    if (y + 1 < height) push(i + width);
  }
  for (let i = 0; i < n; i++) {
    if (!seen[i] && !out[i]) out[i] = 1;
  }
  return out;
}

/**
 * Unite subject components for Contour (no plate margin yet):
 * drop crumbs → bounded morph close (letter gaps) → stadium MST bridges →
 * fill counters. Margin is applied later as a circular dilation at
 * supersampled resolution (= constant-distance offset).
 */
export function unifySubjectMaskForContour(
  mask: Uint8Array,
  width: number,
  height: number,
  marginPx: number,
  bridgePx: number,
): Uint8Array {
  // Keep isolated dots (spec); drop only 1–2 px crumbs.
  const minPixels = Math.max(3, Math.floor(width * height * 0.00002));
  let unified = dropTinyComponents(mask, width, height, minPixels);
  // Cap morph radii on thin/wide rasters (erode treats OOB as empty).
  const short = Math.max(8, Math.min(width, height));
  const maxMorph = Math.max(2, Math.floor(short / 4));
  const clampR = (r: number) => Math.max(1, Math.min(maxMorph, Math.round(r)));
  // Bounded letter-gap close only — not global blur / exterior round.
  // Size-relative bump (LETTER_GAP_MORPH_CLOSE_FRAC) helps seal shallow
  // openings like a hex "G" mouth; deep gaps still rely on hull-bay bridge.
  const letterClose = short * LETTER_GAP_MORPH_CLOSE_FRAC;
  const closeR = clampR(
    Math.max(marginPx * 0.5, bridgePx * 0.35, letterClose),
  );
  unified = dilateMask(unified, width, height, closeR);
  unified = erodeMask(unified, width, height, closeR);
  // Constant-distance plate margin (circular SE) — preserves straight sides;
  // corners become uniform arcs of radius ≈ margin.
  const marginR = clampR(marginPx);
  unified = dilateMask(unified, width, height, marginR);

  let comps = listComponents(unified, width, height);
  const stadiumR = clampR(Math.max(marginR, bridgePx * 0.5));
  // Kruskal-style MST bridges until one component remains.
  while (comps.length > 1) {
    let bestI = 0;
    let bestJ = 1;
    let bestD = Infinity;
    for (let i = 0; i < comps.length; i++) {
      for (let j = i + 1; j < comps.length; j++) {
        const d = componentGap(comps[i]!, comps[j]!, width);
        if (d < bestD) {
          bestD = d;
          bestI = i;
          bestJ = j;
        }
      }
    }
    const pair = nearestPair(comps[bestI]!, comps[bestJ]!, width);
    paintStadium(
      unified,
      width,
      height,
      pair.ax,
      pair.ay,
      pair.bx,
      pair.by,
      stadiumR,
    );
    comps = listComponents(unified, width, height);
    // Safety: avoid pathological loops on huge images
    if (comps.length > 64) break;
  }

  unified = fillInteriorHoles(unified, width, height);
  comps = listComponents(unified, width, height);
  if (comps.length > 1) {
    unified = dilateMask(unified, width, height, stadiumR);
    unified = fillInteriorHoles(unified, width, height);
  }
  return unified;
}


/** Ensure a transparent 1px frame so full-bleed masks still yield an MS contour. */
function clearMaskBorder(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = mask.slice();
  for (let x = 0; x < width; x++) {
    out[x] = 0;
    out[(height - 1) * width + x] = 0;
  }
  for (let y = 0; y < height; y++) {
    out[y * width] = 0;
    out[y * width + (width - 1)] = 0;
  }
  return out;
}

/**
 * Trace the die-cut exterior: light supersample → MS → snap flats → densify.
 * Margin is already a circular dilation (= constant-distance offset) so
 * straight logo sides stay straight with uniform corner arcs.
 * Returned points are in the *original* (pre-supersample) pixel space.
 */
function traceLargestContour(
  mask: Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
  bridgeShallowGaps = true,
): { exterior: Point2[]; holes: Point2[][] } | null {
  const prepared = prepareMaskSupersampled(mask, width, height, {
    targetMinPx: 640,
    maxUp: 2,
    sigma: 0.35,
  });
  const chordTolPx = Math.max(
    0.15,
    (DEFAULT_CHORD_TOLERANCE_MM * prepared.width) /
      Math.max(targetWidthMm, 1),
  );
  const exteriorHi = smoothContourFromMask(
    prepared.mask,
    prepared.width,
    prepared.height,
    chordTolPx,
    { alreadySoftened: true, bridgeShallowGaps },
  );
  if (!exteriorHi || exteriorHi.length < 12) return null;
  const scale = prepared.scale || 1;
  const exterior =
    scale === 1
      ? exteriorHi
      : exteriorHi.map((p) => ({ x: p.x / scale, y: p.y / scale }));
  const first = exterior[0]!;
  const closed = exterior.concat([{ x: first.x, y: first.y }]);
  return { exterior: closed, holes: [] };
}

function toCenteredMm(
  pts: Point2[],
  widthPx: number,
  heightPx: number,
  widthMm: number,
  heightMm: number,
): Point2[] {
  const sx = widthMm / widthPx;
  const sy = heightMm / heightPx;
  return pts.map((p) => ({
    x: p.x * sx - widthMm / 2,
    y: (heightPx - p.y) * sy - heightMm / 2,
  }));
}

/**
 * Extract a printable silhouette path from an ImageData / RGBA buffer.
 */
export type HolePlacement =
  | "top"
  | "left"
  | "right"
  | "bottom"
  | "corner"
  | "top_center"
  | "top_left"
  | "top_right"
  | "bottom_left"
  | "bottom_right"
  | "bottom_center";

export function extractSilhouetteFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 6,
  borderMm = 1.5,
  ringWallMm = 2.5,
  holePlacement: HolePlacement = "top",
  opts?: {
    bridgeShallowGaps?: boolean;
    bridgeWidthMm?: number;
    smoothness?: number;
    simplify?: boolean;
  },
): SilhouettePath | null {
  const smoothness =
    typeof opts?.smoothness === "number"
      ? Math.min(1, Math.max(0, opts.smoothness))
      : null;
  const simplify = Boolean(opts?.simplify);
  const bridgeShallowGaps =
    opts?.bridgeShallowGaps ??
    (simplify || smoothness == null || smoothness >= 0.25);
  // Light opaque backgrounds (AI gray) must be stripped before alpha-only mask.
  const bytes = new Uint8Array(rgba);
  const { mask } = buildFilledSubjectMask(bytes, width, height);

  // Unite subject islands (close + bridges); margin offset applied in trace.
  const marginMm = Math.max(0.4, borderMm);
  const pxPerMmX = width / Math.max(targetWidthMm, 1);
  const pxPerMmY = height / Math.max(targetHeightMm, 1);
  const pxPerMm = (pxPerMmX + pxPerMmY) / 2;
  const marginPx = marginMm * pxPerMm;
  // Existing contour callers keep the 5 mm stadium default unless the editor
  // supplies a bridge width (spec minimum 2 mm).
  const bridgeMm =
    typeof opts?.bridgeWidthMm === "number"
      ? Math.max(2, opts.bridgeWidthMm)
      : 5;
  const closeBoost = simplify
    ? 1.35
    : smoothness == null
      ? 1
      : 0.7 + smoothness * 0.8;
  const bridgePx = Math.max(marginPx, bridgeMm * pxPerMm);

  // Pad so morph-close + margin dilation are not clipped when artwork sits
  // on the canvas edge (hex-G KEYS flush right). Mapping stays in the
  // original pixel frame; plate coords may extend past 0..width.
  const short = Math.max(8, Math.min(width, height));
  const closeGuess = Math.max(
    marginPx * 0.5,
    bridgePx * 0.35,
    short * LETTER_GAP_MORPH_CLOSE_FRAC * closeBoost,
  );
  const pad = Math.max(2, Math.ceil(closeGuess + marginPx + 3));
  const paddedW = width + pad * 2;
  const paddedH = height + pad * 2;
  const paddedMask = new Uint8Array(paddedW * paddedH);
  for (let y = 0; y < height; y++) {
    paddedMask.set(
      mask.subarray(y * width, y * width + width),
      (y + pad) * paddedW + pad,
    );
  }

  const cleaned = unifySubjectMaskForContour(
    paddedMask,
    paddedW,
    paddedH,
    marginPx,
    bridgePx,
  );
  let opaque = 0;
  for (let i = 0; i < cleaned.length; i++) if (cleaned[i]) opaque++;
  if (opaque < 16) return null;

  const framed = clearMaskBorder(cleaned, paddedW, paddedH);
  const traced = traceLargestContour(
    framed,
    paddedW,
    paddedH,
    targetWidthMm * (paddedW / Math.max(width, 1)),
    bridgeShallowGaps,
  );
  if (!traced) return null;

  const unpad = (pts: Point2[]) =>
    pts.map((p) => ({ x: p.x - pad, y: p.y - pad }));

  // Already densified to ~0.035 mm in pixel space — do NOT coarse-simplify.
  // Margin is the circular dilation in unifySubjectMaskForContour.
  let exterior = toCenteredMm(
    unpad(traced.exterior),
    width,
    height,
    targetWidthMm,
    targetHeightMm,
  );
  if (exterior.length < 6) return null;

  const holes = traced.holes
    .map((h) =>
      toCenteredMm(unpad(h), width, height, targetWidthMm, targetHeightMm),
    )
    .filter((h) => h.length >= 6);

  // Linear densify only — chord/circle densify bows snapped straight sides.
  const bordered = densifyMaxEdge(exterior, 0.8);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of bordered) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const ox = -(minX + maxX) / 2;
  const oy = -(minY + maxY) / 2;
  const shift = (pts: Point2[]) => pts.map((p) => ({ x: p.x + ox, y: p.y + oy }));
  let body = shift(bordered);
  const bodyHoles = holes.map(shift);

  // Bridge after densify/recenter so letter-opening chords stay straight
  // (hex "G" mouth). Do this before the loop so the tab crotch is untouched.
  if (bridgeShallowGaps) {
    const limit = shallowConcaveDepthLimit(body);
    const beforeDepth = maxUnbridgedShallowBayDepth(body, limit);
    let bridged = bridgeShallowConcavities(body, limit);
    bridged = snapCollinearRuns(bridged, 10, 3);
    bridged = densifyMaxEdge(bridged, 0.8);
    const afterDepth = maxUnbridgedShallowBayDepth(bridged, limit);
    // Keep the densified body when bridging would deepen a remaining bay
    // (e.g. Baymont house↔wordmark). Hex G mouths should still close.
    body = afterDepth <= beforeDepth + 0.2 ? bridged : body;
  }

  // Integrated ring tab on the chosen loop side (never a floating hole).
  const attached = attachIntegratedRing(
    body,
    normalizeLoopSide(holePlacement),
    holeDiameterMm,
    ringWallMm,
  );

  return {
    exterior: attached.exterior,
    holes: bodyHoles,
    widthMm: attached.widthMm,
    heightMm: attached.heightMm,
    hole: attached.hole,
    artCenter: attached.artCenter,
  };
}


/** Load image URL → SilhouettePath (browser). */
export async function extractSilhouetteFromImageUrl(
  url: string,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 6,
  borderMm = 1.5,
  holePlacement: HolePlacement = "top",
  ringWallMm = 2.5,
): Promise<SilhouettePath | null> {
  const img = await loadImage(url);
  // Higher raster for smooth curves (512 still showed letter-notch jaggies).
  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * scale));
  const h = Math.max(8, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  return extractSilhouetteFromRgba(
    data.data,
    w,
    h,
    targetWidthMm,
    targetHeightMm,
    holeDiameterMm,
    borderMm,
    ringWallMm,
    holePlacement,
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("failed to load preview artwork"));
    img.src = url;
  });
}

/**
 * Neutral empty-state silhouette for studio/configure previews.
 * Integrated ring tab is always attached — never a floating hole.
 * Not a product subject — real shapes come from the customer's logo or artwork.
 */
export function demoNeutralSilhouette(
  sizeMm: number,
  opts?: {
    mode?: "contour" | "shape";
    roundness?: number;
    loopSide?: string;
  },
): SilhouettePath {
  const plate = buildEmptyStatePlate({
    mode: opts?.mode ?? "contour",
    roundness: opts?.roundness ?? 0.35,
    loopSide: opts?.loopSide ?? "top",
    sizeMm,
    holeDiameterMm: 6,
    wallMm: 3,
  });
  return {
    exterior: plate.exterior,
    holes: plate.holes,
    widthMm: plate.widthMm,
    heightMm: plate.heightMm,
    hole: plate.hole,
    artCenter: plate.artCenter,
  };
}

/** @deprecated Use demoNeutralSilhouette — kept as alias for any stray imports. */
export const demoAppleSilhouette = demoNeutralSilhouette;
