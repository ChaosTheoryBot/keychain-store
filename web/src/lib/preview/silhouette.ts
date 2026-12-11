/**
 * Client-side silhouette extraction for the 3D preview.
 * Mirrors the manufacturing engine's "largest opaque contour" approach
 * so customers see a subject-shaped body, not a round plaque.
 */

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

const ALPHA_THRESHOLD = 128;

/** Marching-square-ish boundary trace on a binary mask → pixel rings. */
function traceLargestContour(
  mask: Uint8Array,
  width: number,
  height: number,
): { exterior: Point2[]; holes: Point2[][] } | null {
  // Find bounding box of opaque pixels and sample boundary via Moore neighborhood
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        count++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count < 16) return null;

  // Find a starting boundary pixel (leftmost opaque with transparent left neighbor)
  let startX = -1;
  let startY = -1;
  outer: for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!mask[y * width + x]) continue;
      const leftClear = x === 0 || !mask[y * width + (x - 1)];
      if (leftClear) {
        startX = x;
        startY = y;
        break outer;
      }
    }
  }
  if (startX < 0) return null;

  // Moore neighborhood clockwise from W
  const dirs: [number, number][] = [
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
  ];

  const at = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;

  const exterior: Point2[] = [];
  let x = startX;
  let y = startY;
  let dir = 0; // came from west-ish
  const maxSteps = width * height * 2;
  for (let step = 0; step < maxSteps; step++) {
    exterior.push({ x, y });
    // Start search from dir-2 (Moore backtrack)
    let found = false;
    for (let i = 0; i < 8; i++) {
      const di = (dir + 6 + i) % 8; // turn left relative to previous
      const nx = x + dirs[di]![0]!;
      const ny = y + dirs[di]![1]!;
      if (at(nx, ny)) {
        x = nx;
        y = ny;
        dir = di;
        found = true;
        break;
      }
    }
    if (!found) break;
    if (x === startX && y === startY && exterior.length > 8) break;
  }

  if (exterior.length < 8) return null;

  // Detect simple interior holes via flood-fill of transparent regions enclosed in bbox
  const holes: Point2[][] = [];
  const visited = new Uint8Array(width * height);
  const queue: number[] = [];
  // Mark exterior-connected transparent as visited (background)
  for (let x0 = 0; x0 < width; x0++) {
    queue.push(x0, (height - 1) * width + x0);
  }
  for (let y0 = 0; y0 < height; y0++) {
    queue.push(y0 * width, y0 * width + (width - 1));
  }
  while (queue.length) {
    const i = queue.pop()!;
    if (i < 0 || i >= visited.length || visited[i]) continue;
    if (mask[i]) continue;
    visited[i] = 1;
    const px = i % width;
    const py = (i / width) | 0;
    if (px > 0) queue.push(i - 1);
    if (px + 1 < width) queue.push(i + 1);
    if (py > 0) queue.push(i - width);
    if (py + 1 < height) queue.push(i + width);
  }

  // Remaining transparent blobs inside bbox are holes — approximate as ellipses from bbox
  for (let y0 = minY; y0 <= maxY; y0++) {
    for (let x0 = minX; x0 <= maxX; x0++) {
      const i = y0 * width + x0;
      if (visited[i] || mask[i]) continue;
      // Flood this hole
      const blob: Point2[] = [];
      const q = [i];
      visited[i] = 1;
      let hx0 = x0;
      let hy0 = y0;
      let hx1 = x0;
      let hy1 = y0;
      while (q.length) {
        const j = q.pop()!;
        const px = j % width;
        const py = (j / width) | 0;
        blob.push({ x: px, y: py });
        hx0 = Math.min(hx0, px);
        hy0 = Math.min(hy0, py);
        hx1 = Math.max(hx1, px);
        hy1 = Math.max(hy1, py);
        const nbs = [j - 1, j + 1, j - width, j + width];
        for (const n of nbs) {
          if (n < 0 || n >= visited.length || visited[n]) continue;
          if (mask[n]) continue;
          visited[n] = 1;
          q.push(n);
        }
      }
      const area = blob.length;
      if (area < 40) continue; // tiny holes filled
      // Approximate hole as ellipse ring
      const ecx = (hx0 + hx1) / 2;
      const ecy = (hy0 + hy1) / 2;
      const rx = Math.max(1, (hx1 - hx0) / 2);
      const ry = Math.max(1, (hy1 - hy0) / 2);
      const ring: Point2[] = [];
      for (let a = 0; a < 24; a++) {
        const t = (a / 24) * Math.PI * 2;
        ring.push({ x: ecx + rx * Math.cos(t), y: ecy + ry * Math.sin(t) });
      }
      holes.push(ring);
    }
  }

  return { exterior, holes };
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
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    mask[i] = rgba[i * 4 + 3]! >= ALPHA_THRESHOLD ? 1 : 0;
  }

  const traced = traceLargestContour(mask, width, height);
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
