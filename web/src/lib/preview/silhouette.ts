/**
 * Client-side silhouette extraction for the 3D preview.
 * Mirrors the manufacturing engine's "largest opaque contour" approach
 * so customers see a subject-shaped body, not a round plaque.
 *
 * Contours use marching-squares / subpixel radial traces + Chaikin smooth,
 * then fine polylines (chord ≈ 0.035 mm) — not coarse 96-spoke radial flats.
 */

import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";
import {
  DEFAULT_CHORD_TOLERANCE_MM,
  densifyChordTolerance,
  densifyMaxEdge,
  smoothContourFromMask,
  type Point2 as ContourPoint,
} from "@/lib/preview/contour-smooth";

export type Point2 = ContourPoint;

export type SilhouettePath = {
  /** Outer ring in normalized mm-ish coords centered at origin, Y up */
  exterior: Point2[];
  holes: Point2[][];
  widthMm: number;
  heightMm: number;
  /** Suggested ring-hole center (top of outline) */
  hole: { x: number; y: number; radiusMm: number };
};

/** Keep the largest 4-connected opaque component; zero the rest. */
function keepLargestComponent(
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const seen = new Uint8Array(n);
  let best: number[] = [];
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
    if (blob.length > best.length) best = blob;
  }
  const out = new Uint8Array(n);
  for (const i of best) out[i] = 1;
  return out;
}

/**
 * High-res smooth exterior contour (marching squares + Chaikin + fine chords).
 * Interior text/artwork stay as color layers — body is a filled silhouette.
 */
function traceLargestContour(
  mask: Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
): { exterior: Point2[]; holes: Point2[][] } | null {
  const chordTolPx = Math.max(
    0.2,
    (DEFAULT_CHORD_TOLERANCE_MM * width) / Math.max(targetWidthMm, 1),
  );
  const exterior = smoothContourFromMask(mask, width, height, chordTolPx);
  if (!exterior || exterior.length < 12) return null;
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
export type HolePlacement = "top_center" | "top_left" | "top_right";

export function extractSilhouetteFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 5,
  borderMm = 3,
  ringWallMm = 3,
  holePlacement: HolePlacement = "top_center",
): SilhouettePath | null {
  // Light opaque backgrounds (AI gray) must be stripped before alpha-only mask.
  const bytes = new Uint8Array(rgba);
  const { mask } = buildFilledSubjectMask(bytes, width, height);

  // Keep only the largest connected subject component (drop crumbs).
  const cleaned = keepLargestComponent(mask, width, height);
  let opaque = 0;
  for (let i = 0; i < cleaned.length; i++) if (cleaned[i]) opaque++;
  if (opaque < 16) return null;

  const traced = traceLargestContour(cleaned, width, height, targetWidthMm);
  if (!traced) return null;

  // Already densified to ~0.035 mm in pixel space — do NOT coarse-simplify.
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

  // Outward border via naive normal offset (approx), then re-densify in mm
  // so the extruded preview keeps ~0.035 mm chord budget after offset growth.
  const bordered = densifyMaxEdge(
    densifyChordTolerance(
      offsetRing(exterior, borderMm),
      DEFAULT_CHORD_TOLERANCE_MM,
    ),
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

  // Ring hole near top; wall ≥ ringWallMm; optional left/right bias
  const holeR = holeDiameterMm / 2;
  const wall = ringWallMm;
  const topY = Math.max(...body.map((p) => p.y));
  const halfW = w / 2;
  const xBias =
    holePlacement === "top_left"
      ? -halfW * 0.28
      : holePlacement === "top_right"
        ? halfW * 0.28
        : 0;
  const hole = {
    x: xBias,
    y: topY - wall - holeR * 0.2,
    radiusMm: holeR,
  };
  // Nudge hole upward into a boss feel — keep inside top band
  hole.y = Math.min(hole.y, topY - wall * 0.5);

  return {
    exterior: body,
    holes: bodyHoles,
    widthMm: w,
    heightMm: h,
    hole,
  };
}

function offsetRing(pts: Point2[], dist: number): Point2[] {
  if (pts.length < 3 || dist === 0) return pts;
  // Ensure CCW for outward normals
  const ring = pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y
    ? pts.slice(0, -1)
    : pts.slice();
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  const sign = area >= 0 ? 1 : -1;
  const out: Point2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const prev = ring[(i - 1 + ring.length) % ring.length]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % ring.length]!;
    const dx1 = cur.x - prev.x;
    const dy1 = cur.y - prev.y;
    const dx2 = next.x - cur.x;
    const dy2 = next.y - cur.y;
    const l1 = Math.hypot(dx1, dy1) || 1;
    const l2 = Math.hypot(dx2, dy2) || 1;
    const nx = sign * (dy1 / l1 + dy2 / l2);
    const ny = sign * -(dx1 / l1 + dx2 / l2);
    const nl = Math.hypot(nx, ny) || 1;
    out.push({ x: cur.x + (nx / nl) * dist, y: cur.y + (ny / nl) * dist });
  }
  return out;
}

/** Load image URL → SilhouettePath (browser). */
export async function extractSilhouetteFromImageUrl(
  url: string,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 5,
  borderMm = 3,
  holePlacement: HolePlacement = "top_center",
  ringWallMm = 3,
): Promise<SilhouettePath | null> {
  const img = await loadImage(url);
  // Higher raster for smooth curves (was 256 → visible polygon flats on badges).
  const maxDim = 512;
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
 * Neutral rounded-tag silhouette for empty studio/configure previews.
 * Not a product subject — real shapes come from the customer's logo or artwork.
 * (Apple/heart/star fixtures stay in manufacturing tests only.)
 */
export function demoNeutralSilhouette(sizeMm: number): SilhouettePath {
  const s = sizeMm / 2;
  const exterior: Point2[] = [];
  // Soft rounded rectangle / tag — subject-agnostic placeholder.
  for (let i = 0; i < 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    const sx = Math.abs(Math.cos(t));
    const sy = Math.abs(Math.sin(t));
    const r = s * (0.72 / Math.max(0.55, Math.pow(sx ** 4 + sy ** 4, 0.25)));
    exterior.push({
      x: r * Math.cos(t) * 0.92,
      y: r * Math.sin(t) * 0.92,
    });
  }
  return {
    exterior,
    holes: [],
    widthMm: sizeMm,
    heightMm: sizeMm,
    hole: { x: 0, y: s * 0.88, radiusMm: 2.5 },
  };
}

/** @deprecated Use demoNeutralSilhouette — kept as alias for any stray imports. */
export const demoAppleSilhouette = demoNeutralSilhouette;
