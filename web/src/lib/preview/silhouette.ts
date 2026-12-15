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
  densifyChordTolerance,
  densifyMaxEdge,
  prepareMaskSupersampled,
  smoothContourFromMask,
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

function dilateMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const out = new Uint8Array(mask.length);
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return mask.slice();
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

function erodeMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const out = new Uint8Array(mask.length);
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return mask.slice();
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
 * Unite every significant subject component into one printable die-cut mask:
 * drop crumbs → morphological close → margin dilate → stadium MST bridges →
 * fill counters → exterior round (fill letter notches / round corners).
 * Result is a single solid component (no holes).
 */
export function unifySubjectMaskForContour(
  mask: Uint8Array,
  width: number,
  height: number,
  marginPx: number,
  bridgePx: number,
): Uint8Array {
  const minPixels = Math.max(8, Math.floor((width * height) * 0.00015));
  let unified = dropTinyComponents(mask, width, height, minPixels);
  // Cap morph radii so thin/wide rasters are not erased at the image border
  // (erode treats OOB as empty). Keep enough room for ≥0.4 mm features.
  const short = Math.max(8, Math.min(width, height));
  const maxMorph = Math.max(2, Math.floor(short / 4));
  const clampR = (r: number) => Math.max(1, Math.min(maxMorph, Math.round(r)));
  // Prefer ~2–2.5 mm close (via margin/bridge px) to fill letter gaps.
  const closeR = clampR(Math.max(marginPx * 0.75, bridgePx * 0.5));
  unified = dilateMask(unified, width, height, closeR);
  unified = erodeMask(unified, width, height, closeR);
  // Grow by the printable border so the traced contour already carries margin.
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
  // Ensure single component after fill (take all — fill shouldn't split).
  comps = listComponents(unified, width, height);
  if (comps.length > 1) {
    // Last resort: keep union of all (already painted); dilate once more.
    unified = dilateMask(unified, width, height, stadiumR);
    unified = fillInteriorHoles(unified, width, height);
  }

  // Exterior round (Shapely buffer(+r).buffer(-r)): fills concave notches
  // between letters and rounds convex/concave corners (~1.2–1.8 mm).
  const roundR = clampR(Math.max(marginPx * 0.55, closeR * 0.65));
  unified = dilateMask(unified, width, height, roundR);
  unified = erodeMask(unified, width, height, roundR);
  // Second lighter round softens residual cusps without eating the margin.
  const roundR2 = clampR(roundR * 0.55);
  if (roundR2 >= 1 && roundR2 < roundR) {
    unified = dilateMask(unified, width, height, roundR2);
    unified = erodeMask(unified, width, height, roundR2);
  }
  // Light open removes thin spikes while keeping ≥0.4 mm features (margin-driven).
  const openR = clampR(marginPx * 0.1);
  if (openR < roundR2) {
    unified = erodeMask(unified, width, height, openR);
    unified = dilateMask(unified, width, height, openR);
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
 * High-res smooth exterior contour:
 * supersample + blur/threshold → marching squares + Chaikin + fine chords.
 * Interior text/artwork stay as color layers — body is a filled silhouette.
 * Returned points are in the *original* (pre-supersample) pixel space.
 */
function traceLargestContour(
  mask: Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
): { exterior: Point2[]; holes: Point2[][] } | null {
  const prepared = prepareMaskSupersampled(mask, width, height);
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
    { alreadySoftened: true },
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
  | "top_center"
  | "top_left"
  | "top_right"
  | "bottom_center";

export function extractSilhouetteFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 5,
  borderMm = 3,
  ringWallMm = 3,
  holePlacement: HolePlacement = "top",
): SilhouettePath | null {
  // Light opaque backgrounds (AI gray) must be stripped before alpha-only mask.
  const bytes = new Uint8Array(rgba);
  const { mask } = buildFilledSubjectMask(bytes, width, height);

  // Unite ALL subject components into one die-cut mask (bridges + margin).
  const marginMm = Math.max(0.4, borderMm);
  const pxPerMmX = width / Math.max(targetWidthMm, 1);
  const pxPerMmY = height / Math.max(targetHeightMm, 1);
  const pxPerMm = (pxPerMmX + pxPerMmY) / 2;
  const marginPx = marginMm * pxPerMm;
  // Match manufacturing: ≥5 mm stadium bridges between distant islands.
  const bridgePx = Math.max(marginPx, 5 * pxPerMm);
  const cleaned = unifySubjectMaskForContour(
    mask,
    width,
    height,
    marginPx,
    bridgePx,
  );
  let opaque = 0;
  for (let i = 0; i < cleaned.length; i++) if (cleaned[i]) opaque++;
  if (opaque < 16) return null;

  const framed = clearMaskBorder(cleaned, width, height);
  const traced = traceLargestContour(framed, width, height, targetWidthMm);
  if (!traced) return null;

  // Already densified to ~0.035 mm in pixel space — do NOT coarse-simplify.
  // Margin is already baked into the dilated mask; skip a second normal offset
  // (offsetRing self-intersects on concave / bridged multipart outlines).
  let exterior = toCenteredMm(
    traced.exterior,
    width,
    height,
    targetWidthMm,
    targetHeightMm,
  );
  if (exterior.length < 6) return null;

  const holes = traced.holes
    .map((h) => toCenteredMm(h, width, height, targetWidthMm, targetHeightMm))
    .filter((h) => h.length >= 6);

  const bordered = densifyMaxEdge(
    densifyChordTolerance(exterior, DEFAULT_CHORD_TOLERANCE_MM),
    // ~0.8 mm max edge ⇒ circle sagitta ≪ 0.05 mm at keychain size
    0.8,
  );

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
  const w = maxX - minX;
  const h = maxY - minY;
  const ox = -(minX + maxX) / 2;
  const oy = -(minY + maxY) / 2;
  const shift = (pts: Point2[]) => pts.map((p) => ({ x: p.x + ox, y: p.y + oy }));
  const body = shift(bordered);
  const bodyHoles = holes.map(shift);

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
  holeDiameterMm = 5,
  borderMm = 3,
  holePlacement: HolePlacement = "top",
  ringWallMm = 3,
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
    holeDiameterMm: 5,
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
