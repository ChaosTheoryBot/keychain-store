/**
 * High-resolution contour smoothing for printable silhouettes.
 * Marching-squares edge walk → corner-preserving Chaikin → fine polyline
 * with physical chord tolerance (~0.02–0.05 mm), not coarse RDP.
 */

export type Point2 = { x: number; y: number };

/** Default max chord error at physical size (mm). */
export const DEFAULT_CHORD_TOLERANCE_MM = 0.035;

/**
 * Marching-squares boundary extraction on a binary mask.
 * Returns pixel-space rings (y down). Exterior is the longest ring.
 */
export function marchingSquaresContour(
  mask: Uint8Array,
  width: number,
  height: number,
): Point2[] | null {
  const edgePts: Point2[] = [];
  // Sample cell corners; emit edge midpoints with subpixel lerp on transitions
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const tl = mask[y * width + x] ? 1 : 0;
      const tr = mask[y * width + (x + 1)] ? 1 : 0;
      const br = mask[(y + 1) * width + (x + 1)] ? 1 : 0;
      const bl = mask[(y + 1) * width + x] ? 1 : 0;
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;
      // Linear interpolate edge crossings (subpixel)
      const top =
        tl !== tr ? { x: x + lerp01(tl, tr), y: y } : null;
      const right =
        tr !== br ? { x: x + 1, y: y + lerp01(tr, br) } : null;
      const bottom =
        bl !== br ? { x: x + lerp01(bl, br), y: y + 1 } : null;
      const left =
        tl !== bl ? { x: x, y: y + lerp01(tl, bl) } : null;
      // Emit segment endpoints for this cell (both ends of each edge piece)
      const segs = segmentsForCase(code, top, right, bottom, left);
      for (const p of segs) edgePts.push(p);
    }
  }
  if (edgePts.length < 24) return null;

  // Build adjacency by snapping to a fine grid, then walk the longest loop
  const key = (p: Point2) => `${(p.x * 4).toFixed(0)},${(p.y * 4).toFixed(0)}`;
  const nodes = new Map<string, Point2>();
  const adj = new Map<string, Set<string>>();
  const addEdge = (a: Point2, b: Point2) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return;
    if (!nodes.has(ka)) nodes.set(ka, a);
    if (!nodes.has(kb)) nodes.set(kb, b);
    if (!adj.has(ka)) adj.set(ka, new Set());
    if (!adj.has(kb)) adj.set(kb, new Set());
    adj.get(ka)!.add(kb);
    adj.get(kb)!.add(ka);
  };
  // Points come in pairs from segmentsForCase
  for (let i = 0; i + 1 < edgePts.length; i += 2) {
    addEdge(edgePts[i]!, edgePts[i + 1]!);
  }

  // Walk from highest-degree / topmost node to form a closed ring
  let start: string | null = null;
  let bestY = Infinity;
  for (const [k, p] of nodes) {
    if (p.y < bestY) {
      bestY = p.y;
      start = k;
    }
  }
  if (!start) return null;

  const ring: Point2[] = [];
  const visitedEdges = new Set<string>();
  let cur = start;
  let prev = "";
  for (let guard = 0; guard < nodes.size * 4; guard++) {
    const p = nodes.get(cur);
    if (!p) break;
    ring.push(p);
    const nbs = [...(adj.get(cur) ?? [])];
    let next: string | null = null;
    for (const nb of nbs) {
      if (nb === prev) continue;
      const ek = cur < nb ? `${cur}|${nb}` : `${nb}|${cur}`;
      if (visitedEdges.has(ek)) continue;
      next = nb;
      visitedEdges.add(ek);
      break;
    }
    if (!next) {
      // fallback any unused neighbor
      for (const nb of nbs) {
        const ek = cur < nb ? `${cur}|${nb}` : `${nb}|${cur}`;
        if (!visitedEdges.has(ek)) {
          next = nb;
          visitedEdges.add(ek);
          break;
        }
      }
    }
    if (!next || next === start) {
      if (next === start) ring.push(nodes.get(start)!);
      break;
    }
    prev = cur;
    cur = next;
  }

  if (ring.length < 16) {
    // Fallback: convex hull — never radial fan (fans trash multipart logos)
    return convexHullContour(mask, width, height);
  }
  // Drop duplicate closing point for smoothers; callers may re-close
  if (
    ring.length > 2 &&
    Math.hypot(ring[0]!.x - ring[ring.length - 1]!.x, ring[0]!.y - ring[ring.length - 1]!.y) <
      0.25
  ) {
    ring.pop();
  }
  return ring;
}

function lerp01(a: number, b: number): number {
  // a,b in {0,1}; crossing at 0.5 when both binary — still subpixel-stable
  if (a === b) return 0.5;
  return a === 0 ? 0.5 : 0.5;
}

function segmentsForCase(
  code: number,
  top: Point2 | null,
  right: Point2 | null,
  bottom: Point2 | null,
  left: Point2 | null,
): Point2[] {
  // Standard marching-squares edge connections (flat list of segment endpoints)
  const out: Point2[] = [];
  const push = (a: Point2 | null, b: Point2 | null) => {
    if (a && b) {
      out.push(a, b);
    }
  };
  switch (code) {
    case 1:
    case 14:
      push(left, bottom);
      break;
    case 2:
    case 13:
      push(bottom, right);
      break;
    case 3:
    case 12:
      push(left, right);
      break;
    case 4:
    case 11:
      push(top, right);
      break;
    case 5:
      push(left, top);
      push(bottom, right);
      break;
    case 6:
    case 9:
      push(top, bottom);
      break;
    case 7:
    case 8:
      push(left, top);
      break;
    case 10:
      push(top, right);
      push(left, bottom);
      break;
    default:
      break;
  }
  return out;
}

/** Convex hull of opaque mask pixels (Monotone chain). Safe fan-free fallback. */
export function convexHullContour(
  mask: Uint8Array,
  width: number,
  height: number,
): Point2[] | null {
  const pts: Point2[] = [];
  const step = Math.max(1, Math.floor(Math.min(width, height) / 256));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (mask[y * width + x]) pts.push({ x, y });
    }
  }
  let minX = width, maxX = 0, minY = height, maxY = 0;
  let found = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      found = true;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!found) return null;
  pts.push({ x: minX, y: minY }, { x: maxX, y: minY }, { x: minX, y: maxY }, { x: maxX, y: maxY });
  pts.sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point2, a: Point2, b: Point2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hullPts = lower.concat(upper);
  return hullPts.length >= 3 ? hullPts : null;
}

/** Dense radial contour with subpixel edge refine (fallback / circles). */
export function radialSubpixelContour(
  mask: Uint8Array,
  width: number,
  height: number,
  samples = 720,
): Point2[] | null {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      count++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (count < 16) return null;
  const cx = sumX / count;
  const cy = sumY / count;
  const maxR =
    Math.hypot(Math.max(cx - minX, maxX - cx), Math.max(cy - minY, maxY - cy)) + 2;
  const exterior: Point2[] = [];
  const sample = (px: number, py: number) => {
    const ix = Math.round(px);
    const iy = Math.round(py);
    if (ix < 0 || iy < 0 || ix >= width || iy >= height) return false;
    return Boolean(mask[iy * width + ix]);
  };
  for (let i = 0; i < samples; i++) {
    const ang = (i / samples) * Math.PI * 2;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let lo = 0;
    let hi = maxR;
    let hit = false;
    // Coarse step to find last opaque
    let last = 0;
    for (let r = 0; r <= maxR; r += 0.5) {
      if (sample(cx + dx * r, cy + dy * r)) {
        last = r;
        hit = true;
      } else if (hit) {
        lo = last;
        hi = r;
        break;
      }
    }
    if (!hit) continue;
    // Binary refine subpixel edge
    for (let k = 0; k < 12; k++) {
      const mid = (lo + hi) / 2;
      if (sample(cx + dx * mid, cy + dy * mid)) lo = mid;
      else hi = mid;
    }
    exterior.push({ x: cx + dx * lo, y: cy + dy * lo });
  }
  return exterior.length >= 16 ? exterior : null;
}

/**
 * Corner-preserving Chaikin subdivision.
 * Vertices with turn sharper than ``cornerCos`` (e.g. 0.2 ≈ 78°) are kept.
 */
export function chaikinSmooth(
  points: Point2[],
  iterations = 2,
  cornerCos = 0.25,
): Point2[] {
  if (points.length < 4) return points;
  let ring = points.slice();
  // Ensure open ring (no duplicate close)
  if (
    ring.length > 2 &&
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-6
  ) {
    ring = ring.slice(0, -1);
  }
  for (let iter = 0; iter < iterations; iter++) {
    const n = ring.length;
    const sharp = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) {
      const a = ring[(i - 1 + n) % n]!;
      const b = ring[i]!;
      const c = ring[(i + 1) % n]!;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const bcx = c.x - b.x;
      const bcy = c.y - b.y;
      const lab = Math.hypot(abx, aby) || 1;
      const lbc = Math.hypot(bcx, bcy) || 1;
      const cos = (abx * bcx + aby * bcy) / (lab * lbc);
      sharp[i] = cos < cornerCos;
    }
    const next: Point2[] = [];
    for (let i = 0; i < n; i++) {
      const p0 = ring[i]!;
      const p1 = ring[(i + 1) % n]!;
      if (sharp[i]) {
        next.push(p0);
      }
      // Q and R Chaikin points
      next.push({
        x: 0.75 * p0.x + 0.25 * p1.x,
        y: 0.75 * p0.y + 0.25 * p1.y,
      });
      next.push({
        x: 0.25 * p0.x + 0.75 * p1.x,
        y: 0.25 * p0.y + 0.75 * p1.y,
      });
    }
    ring = next;
  }
  return ring;
}

/** Light Gaussian-ish 1D blur on closed ring (small sigma), skipping sharp corners. */
export function gaussianRingSmooth(
  points: Point2[],
  passes = 1,
  cornerCos = 0.25,
): Point2[] {
  if (points.length < 4 || passes <= 0) return points;
  let ring = points.slice();
  if (
    ring.length > 2 &&
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-6
  ) {
    ring = ring.slice(0, -1);
  }
  for (let p = 0; p < passes; p++) {
    const n = ring.length;
    const out: Point2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = ring[(i - 1 + n) % n]!;
      const b = ring[i]!;
      const c = ring[(i + 1) % n]!;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const bcx = c.x - b.x;
      const bcy = c.y - b.y;
      const lab = Math.hypot(abx, aby) || 1;
      const lbc = Math.hypot(bcx, bcy) || 1;
      const cos = (abx * bcx + aby * bcy) / (lab * lbc);
      if (cos < cornerCos) {
        out[i] = b;
      } else {
        out[i] = {
          x: 0.25 * a.x + 0.5 * b.x + 0.25 * c.x,
          y: 0.25 * a.y + 0.5 * b.y + 0.25 * c.y,
        };
      }
    }
    ring = out;
  }
  return ring;
}

/**
 * Densify a closed ring so consecutive chords stay within ``tol`` (same units).
 *
 * Uses local 3-point circular arcs (not the global centroid). Centroid-arc
 * densify warped concave / multipart die-cuts into a radial wobble.
 */
export function densifyChordTolerance(points: Point2[], tol: number): Point2[] {
  if (points.length < 3 || tol <= 0) return points;
  let ring = points.slice();
  if (
    ring.length > 2 &&
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-9
  ) {
    ring = ring.slice(0, -1);
  }

  const out: Point2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const c = ring[(i + 2) % n]!;
    out.push(a);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (chord <= tol * 2) continue;

    // Near-collinear a→b→c: always linear densify (never bow flats).
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const lab = Math.hypot(abx, aby) || 1;
    const lbc = Math.hypot(bcx, bcy) || 1;
    const cosTurn = (abx * bcx + aby * bcy) / (lab * lbc);
    let steps = Math.max(2, Math.ceil(chord / Math.max(tol * 2, 1e-6)));
    if (cosTurn > 0.98) {
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
      continue;
    }

    // Fit local circle through a,b,c for curved subdivision; else linear.
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) > 1e-6) {
      const ux =
        ((a.x * a.x + a.y * a.y) * (b.y - c.y) +
          (b.x * b.x + b.y * b.y) * (c.y - a.y) +
          (c.x * c.x + c.y * c.y) * (a.y - b.y)) /
        d;
      const uy =
        ((a.x * a.x + a.y * a.y) * (c.x - b.x) +
          (b.x * b.x + b.y * b.y) * (a.x - c.x) +
          (c.x * c.x + c.y * c.y) * (b.x - a.x)) /
        d;
      const r = Math.hypot(a.x - ux, a.y - uy);
      const angA = Math.atan2(a.y - uy, a.x - ux);
      let dAng = Math.atan2(b.y - uy, b.x - ux) - angA;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      const half = Math.abs(dAng) / 2;
      const sag = r * (1 - Math.cos(half));
      if (sag > tol && r > 1e-3) {
        const maxHalf = Math.acos(
          Math.max(-1, Math.min(1, 1 - tol / Math.max(r, tol))),
        );
        steps = Math.max(
          2,
          Math.ceil(Math.abs(dAng) / (2 * Math.max(maxHalf, 1e-6))),
        );
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const ang = angA + dAng * t;
          out.push({ x: ux + Math.cos(ang) * r, y: uy + Math.sin(ang) * r });
        }
        continue;
      }
    }
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** RDP simplify that preserves topology within ``epsilon`` (same units as points). */
export function simplifyRdp(points: Point2[], epsilon: number): Point2[] {
  if (points.length < 3 || epsilon <= 0) return points;
  let ring = points;
  const closed =
    Math.hypot(
      points[0]!.x - points[points.length - 1]!.x,
      points[0]!.y - points[points.length - 1]!.y,
    ) < 1e-9;
  if (closed) ring = points.slice(0, -1);
  if (ring.length < 3) return points;

  const sq = epsilon * epsilon;
  const recurse = (pts: Point2[]): Point2[] => {
    if (pts.length < 3) return pts;
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    let bestI = 0;
    let bestD = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i]!;
      const dx = last.x - first.x;
      const dy = last.y - first.y;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((p.x - first.x) * dx + (p.y - first.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = p.x - (first.x + t * dx);
      const ey = p.y - (first.y + t * dy);
      const d = ex * ex + ey * ey;
      if (d > bestD) {
        bestD = d;
        bestI = i;
      }
    }
    if (bestD > sq) {
      const left = recurse(pts.slice(0, bestI + 1));
      const right = recurse(pts.slice(bestI));
      return left.slice(0, -1).concat(right);
    }
    return [first, last];
  };

  // Split ring at farthest point from start so RDP sees the full loop.
  let farI = 0;
  let farD = 0;
  const origin = ring[0]!;
  for (let i = 1; i < ring.length; i++) {
    const d =
      (ring[i]!.x - origin.x) ** 2 + (ring[i]!.y - origin.y) ** 2;
    if (d > farD) {
      farD = d;
      farI = i;
    }
  }
  const chain = ring.slice(farI).concat(ring.slice(0, farI + 1));
  const simplified = recurse(chain);
  // Drop duplicate end if present
  if (
    simplified.length > 2 &&
    Math.hypot(
      simplified[0]!.x - simplified[simplified.length - 1]!.x,
      simplified[0]!.y - simplified[simplified.length - 1]!.y,
    ) < 1e-9
  ) {
    simplified.pop();
  }
  return simplified;
}

/**
 * Max local chord sagitta (faceting metric) about a center.
 * Compares each chord midpoint to the mean endpoint radius — this catches
 * coarse polygon flats, not discrete-mask radial bias vs an ideal circle.
 */
export function maxChordDeviationFromCircle(
  points: Point2[],
  cx: number,
  cy: number,
  _radius?: number,
): number {
  if (points.length < 3) return Infinity;
  let ring = points;
  if (
    Math.hypot(
      points[0]!.x - points[points.length - 1]!.x,
      points[0]!.y - points[points.length - 1]!.y,
    ) < 1e-9
  ) {
    ring = points.slice(0, -1);
  }
  let maxDev = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const rA = Math.hypot(a.x - cx, a.y - cy);
    const rB = Math.hypot(b.x - cx, b.y - cy);
    const rMid = Math.hypot(mx - cx, my - cy);
    maxDev = Math.max(maxDev, Math.abs((rA + rB) / 2 - rMid));
  }
  return maxDev;
}

/**
 * Force max edge length (same units). Centroid-arc densify can leave long
 * edges on non-circular badges (ring tabs); those become visible wall flats.
 */
export function densifyMaxEdge(points: Point2[], maxEdge: number): Point2[] {
  if (points.length < 3 || maxEdge <= 0) return points;
  let ring = points.slice();
  if (
    ring.length > 2 &&
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-9
  ) {
    ring = ring.slice(0, -1);
  }
  const out: Point2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    out.push(a);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist <= maxEdge) continue;
    const steps = Math.ceil(dist / maxEdge);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** 3×3 majority filter — reduces binary staircase before contouring. */
export function majorityFilterMask(
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          sum += mask[yy * width + xx] ? 1 : 0;
        }
      }
      out[y * width + x] = sum >= 5 ? 1 : 0;
    }
  }
  return out;
}

/**
 * Integer supersample so the short side reaches ~targetMinPx (cap maxUp).
 * Always at least 2× when the source is already large — softens pixel stairs.
 * Caps by pixel budget so very wide/tall rasters stay interactive.
 */
export function upsampleFactor(
  height: number,
  width: number,
  targetMinPx = 720,
  maxUp = 3,
): number {
  const short = Math.max(1, Math.min(height, width));
  let up =
    short >= targetMinPx
      ? 2
      : Math.max(2, Math.min(maxUp, Math.ceil(targetMinPx / short)));
  // Keep supersampled area under ~1.6M px for marching-squares latency.
  const maxArea = 1_600_000;
  while (up > 1 && width * height * up * up > maxArea) up -= 1;
  return Math.max(1, up);
}

/** Nearest-neighbor upsample of a binary mask. */
export function upsampleMask(
  mask: Uint8Array,
  width: number,
  height: number,
  up: number,
): { mask: Uint8Array; width: number; height: number } {
  const factor = Math.max(1, Math.round(up));
  if (factor <= 1) {
    return { mask: mask.slice(), width, height };
  }
  const w2 = width * factor;
  const h2 = height * factor;
  const out = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    const sy = Math.min(height - 1, (y / factor) | 0);
    for (let x = 0; x < w2; x++) {
      const sx = Math.min(width - 1, (x / factor) | 0);
      out[y * w2 + x] = mask[sy * width + sx] ? 1 : 0;
    }
  }
  return { mask: out, width: w2, height: h2 };
}

/** Separable Gaussian blur on a 0/1 mask → float field, then rethreshold. */
export function gaussianBlurThresholdMask(
  mask: Uint8Array,
  width: number,
  height: number,
  sigma: number,
  threshold = 0.5,
): Uint8Array {
  const s = Math.max(0.35, sigma);
  const radius = Math.max(1, Math.ceil(s * 3));
  const kernel = new Float64Array(radius * 2 + 1);
  let ksum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * s * s));
    kernel[i + radius] = v;
    ksum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= ksum;

  const tmp = new Float64Array(width * height);
  const blur = new Float64Array(width * height);
  // Horizontal
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = Math.min(width - 1, Math.max(0, x + k));
        acc += (mask[y * width + xx] ? 1 : 0) * kernel[k + radius]!;
      }
      tmp[y * width + x] = acc;
    }
  }
  // Vertical
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = Math.min(height - 1, Math.max(0, y + k));
        acc += tmp[yy * width + x]! * kernel[k + radius]!;
      }
      blur[y * width + x] = acc;
    }
  }
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    out[i] = blur[i]! >= threshold ? 1 : 0;
  }
  return out;
}

/**
 * Supersample the binary die-cut mask for a finer circular offset / MS trace.
 * Tiny blur (optional) only kills single-pixel stairs — never enough to bow
 * straight edges or round flat sides (that was the #62 failure mode).
 */
export function prepareMaskSupersampled(
  mask: Uint8Array,
  width: number,
  height: number,
  opts?: { targetMinPx?: number; maxUp?: number; sigma?: number },
): { mask: Uint8Array; width: number; height: number; scale: number } {
  const up = upsampleFactor(
    height,
    width,
    opts?.targetMinPx ?? 640,
    opts?.maxUp ?? 2,
  );
  const hi = upsampleMask(mask, width, height, up);
  // σ≲0.4 on the hi-res grid ≈ sub-pixel denoise; circular dilation already
  // supplies uniform corner radius = margin.
  const sigma = opts?.sigma ?? 0.35;
  const soft =
    sigma <= 0
      ? hi.mask
      : gaussianBlurThresholdMask(hi.mask, hi.width, hi.height, sigma, 0.5);
  return { mask: soft, width: hi.width, height: hi.height, scale: up };
}

/**
 * Collapse near-collinear runs to two endpoints so flat die-cut sides stay
 * straight (hex / square / text baseline). Turn threshold in degrees.
 */
export function snapCollinearRuns(
  points: Point2[],
  maxTurnDeg = 12,
  minRunPts = 3,
): Point2[] {
  if (points.length < 4) return points;
  let ring = points.slice();
  if (
    ring.length > 2 &&
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-9
  ) {
    ring = ring.slice(0, -1);
  }
  const n = ring.length;
  const cosLim = Math.cos((maxTurnDeg * Math.PI) / 180);
  const keep = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const a = ring[(i - 1 + n) % n]!;
    const b = ring[i]!;
    const c = ring[(i + 1) % n]!;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const lab = Math.hypot(abx, aby) || 1;
    const lbc = Math.hypot(bcx, bcy) || 1;
    const cos = (abx * bcx + aby * bcy) / (lab * lbc);
    // Keep vertices that turn more than maxTurnDeg (real corners).
    if (cos < cosLim) keep[i] = true;
  }
  // Always keep at least a sparse sampling if everything was "straight"
  if (!keep.some(Boolean)) {
    for (let i = 0; i < n; i += Math.max(1, (n / 8) | 0)) keep[i] = true;
  }
  const out: Point2[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(ring[i]!);
  }
  // If a long run collapsed too hard, ensure we didn't drop below min size
  if (out.length < Math.max(4, minRunPts)) return ring;
  return out;
}

/**
 * Max orthogonal deviation from a fitted line along the longest near-straight
 * run (turn &lt; maxTurnDeg). Lower = straighter flats (hex / square sides).
 */
export function maxStraightRunDeviation(
  points: Point2[],
  maxTurnDeg = 12,
): number {
  if (points.length < 4) return 0;
  let ring = points.slice();
  if (
    Math.hypot(
      ring[0]!.x - ring[ring.length - 1]!.x,
      ring[0]!.y - ring[ring.length - 1]!.y,
    ) < 1e-9
  ) {
    ring = ring.slice(0, -1);
  }
  const n = ring.length;
  const cosLim = Math.cos((maxTurnDeg * Math.PI) / 180);
  const isCorner = (i: number) => {
    const a = ring[(i - 1 + n) % n]!;
    const b = ring[i]!;
    const c = ring[(i + 1) % n]!;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const lab = Math.hypot(abx, aby) || 1;
    const lbc = Math.hypot(bcx, bcy) || 1;
    return (abx * bcx + aby * bcy) / (lab * lbc) < cosLim;
  };
  let maxDev = 0;
  let i = 0;
  while (i < n) {
    // Start a run after a corner (or at 0)
    const start = i;
    let j = (i + 1) % n;
    let len = 1;
    while (len < n && !isCorner(j)) {
      j = (j + 1) % n;
      len++;
      if (j === start) break;
    }
    // Run from start .. j (exclusive of next corner), include endpoints
    const end = (j - 1 + n) % n;
    const run: Point2[] = [];
    let k = start;
    for (;;) {
      run.push(ring[k]!);
      if (k === end) break;
      k = (k + 1) % n;
      if (run.length > n) break;
    }
    if (run.length >= 3) {
      const a = run[0]!;
      const b = run[run.length - 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      for (const p of run) {
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
        const ex = p.x - (a.x + t * dx);
        const ey = p.y - (a.y + t * dy);
        maxDev = Math.max(maxDev, Math.hypot(ex, ey));
      }
    }
    if (j <= i && start !== 0) break;
    i = j === 0 ? n : j;
    if (i >= n) break;
  }
  return maxDev;
}

/**
 * Die-cut outline from an already-offset binary mask:
 * marching squares → snap flats → light RDP → densify.
 * No Chaikin / ring blur — those bow hex/square sides (60° turns look "smooth").
 * Uniform corner radius comes from circular margin dilation upstream.
 */
export function smoothContourFromMask(
  mask: Uint8Array,
  width: number,
  height: number,
  chordTolPx: number,
  opts?: { alreadySoftened?: boolean },
): Point2[] | null {
  const cleaned = opts?.alreadySoftened
    ? mask
    : majorityFilterMask(mask, width, height);
  let ring =
    marchingSquaresContour(cleaned, width, height) ??
    convexHullContour(cleaned, width, height);
  if (!ring || ring.length < 12) return null;
  // Pixel stairs → snap near-straight runs to true flats, then fine RDP.
  ring = snapCollinearRuns(ring, 10, 3);
  const tol = Math.max(0.15, chordTolPx);
  ring = simplifyRdp(ring, Math.max(tol, 0.35));
  ring = snapCollinearRuns(ring, 8, 3);
  // Linear densify only — circle-fit densify bows hex/square flats between
  // snapped corners (circumcircle through corner→corner→next).
  ring = densifyMaxEdge(ring, Math.max(tol * 4, 0.8));
  return ring;
}
