/**
 * Client-side silhouette extraction for the 3D preview.
 * Mirrors the manufacturing engine's "largest opaque contour" approach
 * so customers see a subject-shaped body, not a round plaque.
 */

import { buildFilledSubjectMask } from "@/lib/image-pipeline/subject-mask";

export type Point2 = { x: number; y: number };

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
 * Exterior contour via radial sampling from the subject centroid.
 * More reliable than Moore tracing for badges with baked ring loops /
 * light-gray backgrounds — always walks the outermost filled silhouette.
 */
function traceLargestContour(
  mask: Uint8Array,
  width: number,
  height: number,
): { exterior: Point2[]; holes: Point2[][] } | null {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        count++;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count < 16) return null;

  const cx = sumX / count;
  const cy = sumY / count;
  const maxR =
    Math.hypot(Math.max(cx - minX, maxX - cx), Math.max(cy - minY, maxY - cy)) +
    2;
  const samples = 96;
  const exterior: Point2[] = [];

  for (let i = 0; i < samples; i++) {
    const ang = (i / samples) * Math.PI * 2;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let lastX = cx;
    let lastY = cy;
    let hit = false;
    // Step outward; keep last opaque sample (outermost edge along this ray).
    for (let r = 0; r <= maxR; r += 0.5) {
      const px = cx + dx * r;
      const py = cy + dy * r;
      const ix = Math.round(px);
      const iy = Math.round(py);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) break;
      if (mask[iy * width + ix]) {
        lastX = px;
        lastY = py;
        hit = true;
      } else if (hit) {
        break;
      }
    }
    if (hit) exterior.push({ x: lastX, y: lastY });
  }

  if (exterior.length < 12) return null;
  // Close the ring for downstream consumers.
  const first = exterior[0]!;
  exterior.push({ x: first.x, y: first.y });

  // Filled silhouette: no interior cutouts for preview body (text stays as color layers).
  return { exterior, holes: [] };
}

function simplifyRdp(points: Point2[], epsilon: number): Point2[] {
  if (points.length < 3) return points;
  const sq = epsilon * epsilon;
  const dmax = { i: 0, d: 0 };
  const first = points[0]!;
  const last = points[points.length - 1]!;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistSq(points[i]!, first, last);
    if (d > dmax.d) {
      dmax.d = d;
      dmax.i = i;
    }
  }
  if (dmax.d > sq) {
    const left = simplifyRdp(points.slice(0, dmax.i + 1), epsilon);
    const right = simplifyRdp(points.slice(dmax.i), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function perpDistSq(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const x = a.x + t * dx;
  const y = a.y + t * dy;
  const ex = p.x - x;
  const ey = p.y - y;
  return ex * ex + ey * ey;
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
  | "top_center"
  | "top_left"
  | "top_right"
  | "left_side"
  | "right_side";

export type PreviewShapeId =
  | "custom_contour"
  | "silhouette"
  | "circle"
  | "square"
  | "rectangle";

function placeHoleOnBody(
  body: Point2[],
  holeDiameterMm: number,
  ringWallMm: number,
  holePlacement: HolePlacement,
): { x: number; y: number; radiusMm: number } {
  const holeR = holeDiameterMm / 2;
  const wall = ringWallMm;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of body) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const key = holePlacement;
  if (key === "left_side" || key === "top_left") {
    return { x: minX + wall + holeR * 0.2, y: cy, radiusMm: holeR };
  }
  if (key === "right_side" || key === "top_right") {
    return { x: maxX - wall - holeR * 0.2, y: cy, radiusMm: holeR };
  }
  return {
    x: cx,
    y: maxY - wall - holeR * 0.2,
    radiusMm: holeR,
  };
}

/** Deterministic geometric body for Circle / Square / Rectangle (no AI). */
export function buildGeometricSilhouette(
  shape: PreviewShapeId,
  targetWidthMm: number,
  targetHeightMm: number,
  holeDiameterMm = 5,
  ringWallMm = 3,
  holePlacement: HolePlacement = "top_center",
): SilhouettePath {
  const boss = holeDiameterMm + 2 * ringWallMm;
  const reserve = boss * 0.55;
  let w = Math.min(60, targetWidthMm);
  let h = Math.min(60, targetHeightMm);
  const side = holePlacement;
  if (side === "top_center" || side === "top_left" || side === "top_right") {
    h = Math.max(18, h - reserve);
  } else {
    w = Math.max(18, w - reserve);
  }
  if (shape === "circle" || shape === "square") {
    const s = Math.min(w, h);
    w = h = s;
  }

  const exterior: Point2[] = [];
  if (shape === "circle") {
    const steps = 64;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      exterior.push({
        x: (w / 2) * Math.cos(a),
        y: (h / 2) * Math.sin(a),
      });
    }
  } else {
    // Slightly rounded corners for square/rectangle (owner spec)
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.min(2.0, hw * 0.12, hh * 0.12);
    const arc = (cx: number, cy: number, a0: number, a1: number) => {
      const segs = 6;
      for (let i = 0; i <= segs; i++) {
        const t = a0 + ((a1 - a0) * i) / segs;
        exterior.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
      }
    };
    // CCW from bottom-left corner arc
    arc(-hw + r, -hh + r, Math.PI, (Math.PI * 3) / 2);
    arc(hw - r, -hh + r, (Math.PI * 3) / 2, Math.PI * 2);
    arc(hw - r, hh - r, 0, Math.PI / 2);
    arc(-hw + r, hh - r, Math.PI / 2, Math.PI);
  }

  // Shift body away from ring so boss sits outside
  let ox = 0;
  let oy = 0;
  if (side === "left_side" || side === "top_left") ox = reserve * 0.35;
  else if (side === "right_side" || side === "top_right") ox = -reserve * 0.35;
  else oy = -reserve * 0.3;
  const body = exterior.map((p) => ({ x: p.x + ox, y: p.y + oy }));

  // Approximate ring boss as extended outline bump via hole placement only
  // (mesh uses hole circle; live preview relocates immediately).
  const hole = placeHoleOnBody(body, holeDiameterMm, ringWallMm, holePlacement);
  // Push hole into boss region outside plaque
  if (side === "left_side" || side === "top_left") {
    hole.x = Math.min(...body.map((p) => p.x)) - ringWallMm * 0.4;
  } else if (side === "right_side" || side === "top_right") {
    hole.x = Math.max(...body.map((p) => p.x)) + ringWallMm * 0.4;
  } else {
    hole.y = Math.max(...body.map((p) => p.y)) + ringWallMm * 0.4;
  }

  const xs = body.map((p) => p.x);
  const ys = body.map((p) => p.y);
  return {
    exterior: body,
    holes: [],
    widthMm: Math.max(...xs) - Math.min(...xs) + boss * 0.5,
    heightMm: Math.max(...ys) - Math.min(...ys) + boss * 0.5,
    hole,
  };
}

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

  const traced = traceLargestContour(cleaned, width, height);
  if (!traced) return null;

  let exterior = toCenteredMm(
    traced.exterior,
    width,
    height,
    targetWidthMm,
    targetHeightMm,
  );
  exterior = simplifyRdp(exterior, 0.35);
  if (exterior.length < 6) return null;

  const holes = traced.holes
    .map((h) =>
      simplifyRdp(
        toCenteredMm(h, width, height, targetWidthMm, targetHeightMm),
        0.35,
      ),
    )
    .filter((h) => h.length >= 6);

  // Outward border via naive normal offset (approx)
  const bordered = offsetRing(exterior, borderMm);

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

  const hole = placeHoleOnBody(body, holeDiameterMm, ringWallMm, holePlacement);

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
  const maxDim = 256;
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
