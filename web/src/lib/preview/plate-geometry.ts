/**
 * Preview plate geometry: rounded-rectangle Shape mode + integrated ring tab.
 * The ring hole must always sit inside the exterior (boss overlaps the plate)
 * so ExtrudeGeometry never produces a floating torus.
 */

export type Point2 = { x: number; y: number };

export const LOOP_SIDES = [
  "top",
  "left",
  "right",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
] as const;
export type LoopSide = (typeof LOOP_SIDES)[number];

export const LOOP_CORNERS = [
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
] as const;
export type LoopCorner = (typeof LOOP_CORNERS)[number];

export function isLoopCorner(value: unknown): value is LoopCorner {
  return LOOP_CORNERS.includes(value as LoopCorner);
}

export type ShapeMode = "contour" | "shape";

export type PlatePath = {
  exterior: Point2[];
  holes: Point2[][];
  widthMm: number;
  heightMm: number;
  hole: { x: number; y: number; radiusMm: number };
  cornerRadiusMm: number;
  loopSide: LoopSide;
  shapeMode: ShapeMode;
  /** True when corner rounding may clip logo corners at current margin. */
  artCornerClipWarning: boolean;
  /** Safe half-extents for centered artwork (inside plate, clear of corners/ring). */
  artSafeHalfW: number;
  artSafeHalfH: number;
  /** Artwork center in final plate coords (body center, not loop-shifted AABB). */
  artCenter: Point2;
};

export const MIN_PRINTABLE_CORNER_RADIUS_MM = 0.4;
export const DEFAULT_CORNER_ROUNDNESS = 0.35;
export const DEFAULT_PLATE_MARGIN_MM = 1.5;

/** Plate/logo margin must stay ≥ nozzle tolerance (0.4 mm) at print size. */
export function clampPlateMarginMm(marginMm: number): number {
  return Math.max(MIN_PRINTABLE_CORNER_RADIUS_MM, marginMm);
}

/**
 * Size Shape body (before loop) so logo + margin stay inside for this roundness.
 * - 0: even rectangular border from logo bounds
 * - 1: circle/oval — plate diagonal = logo bounding diagonal + 2×margin (aspect kept)
 * - in between: lerp, then grow for corner-arc inset so margin stays ≥ m
 */
export function sizeShapeBodyFromArt(
  artWidthMm: number,
  artHeightMm: number,
  marginMm: number,
  roundness: number,
): {
  widthMm: number;
  heightMm: number;
  artHalfW: number;
  artHalfH: number;
  marginMm: number;
} {
  const m = clampPlateMarginMm(marginMm);
  const aw = Math.max(1, artWidthMm);
  const ah = Math.max(1, artHeightMm);
  const t = Math.min(1, Math.max(0, roundness));

  const rectW = aw + 2 * m;
  const rectH = ah + 2 * m;

  // Circle/oval: long side = logo bounding diagonal + 2×margin, aspect kept.
  // Also never smaller than the even-border rect so margin stays ≥ m on both axes.
  const diag = Math.hypot(aw, ah);
  const span = diag + 2 * m;
  let ovalW: number;
  let ovalH: number;
  if (aw >= ah) {
    ovalW = span;
    ovalH = span * (ah / Math.max(aw, 1e-6));
  } else {
    ovalH = span;
    ovalW = span * (aw / Math.max(ah, 1e-6));
  }
  ovalW = Math.max(ovalW, rectW);
  ovalH = Math.max(ovalH, rectH);

  // Lerp so margin stays consistent as the roundness slider moves.
  const widthMm = rectW + (ovalW - rectW) * t;
  const heightMm = rectH + (ovalH - rectH) * t;

  return {
    widthMm,
    heightMm,
    artHalfW: aw / 2,
    artHalfH: ah / 2,
    marginMm: m,
  };
}

/**
 * Fit artwork mm size so Contour/Shape body (before ring) stays within maxBodyMm.
 * Callers that need the configured overall size to include the keyring loop
 * should shrink this body cap until the attached plate fits that overall size.
 */
export function sizeArtMmForPlate(
  artAspectW: number,
  artAspectH: number,
  opts?: {
    maxBodyMm?: number;
    marginMm?: number;
    roundness?: number;
    mode?: ShapeMode;
  },
): { artWidthMm: number; artHeightMm: number; marginMm: number } {
  const maxBodyMm = opts?.maxBodyMm ?? 75;
  const m = clampPlateMarginMm(opts?.marginMm ?? DEFAULT_PLATE_MARGIN_MM);
  const roundness = opts?.roundness ?? 0;
  const mode = opts?.mode ?? "shape";
  const aspect = artAspectW / Math.max(artAspectH, 1);

  let artW: number;
  let artH: number;
  if (aspect >= 1) {
    artW = Math.max(8, maxBodyMm - 2 * m);
    artH = Math.max(8, artW / aspect);
  } else {
    artH = Math.max(8, maxBodyMm - 2 * m);
    artW = Math.max(8, artH * aspect);
  }

  if (mode === "shape") {
    let scale = 1;
    for (let i = 0; i < 4; i++) {
      const body = sizeShapeBodyFromArt(artW * scale, artH * scale, m, roundness);
      const next = Math.min(
        1,
        maxBodyMm / Math.max(body.widthMm, body.heightMm, 1),
      );
      scale *= next;
      if (next >= 1 - 1e-9) break;
    }
    // Final clamp if margin-dominated sizing still overflows slightly.
    const body = sizeShapeBodyFromArt(artW * scale, artH * scale, m, roundness);
    const fit = Math.min(
      1,
      maxBodyMm / Math.max(body.widthMm, body.heightMm, 1),
    );
    scale *= fit;
    return {
      artWidthMm: artW * scale,
      artHeightMm: artH * scale,
      marginMm: m,
    };
  }

  const bodyW = artW + 2 * m;
  const bodyH = artH + 2 * m;
  const scale = Math.min(1, maxBodyMm / Math.max(bodyW, bodyH, 1));
  return {
    artWidthMm: artW * scale,
    artHeightMm: artH * scale,
    marginMm: m,
  };
}

/**
 * Next body cap so overall plate size (including the loop) approaches the
 * configured overall size. Loop millimetres stay fixed while the body scales.
 */
export function nextBodyCapForOverallSize(
  bodyCapMm: number,
  overallMm: number,
  configuredOverallMm: number,
): number {
  if (!(overallMm > 0) || !(configuredOverallMm > 0)) return bodyCapMm;
  const next = bodyCapMm * (configuredOverallMm / overallMm);
  return Math.max(8, Math.min(configuredOverallMm, next));
}

/** Fit artwork aspect into a max footprint (mm) for Shape / Contour targets. */
export function sizePlateFromArtAspect(
  artW: number,
  artH: number,
  maxMm = 75,
  minMm = 30,
): { widthMm: number; heightMm: number } {
  const aspect = artW / Math.max(artH, 1);
  let widthMm: number;
  let heightMm: number;
  if (aspect >= 1) {
    widthMm = maxMm;
    heightMm = Math.max(minMm, maxMm / aspect);
  } else {
    heightMm = maxMm;
    widthMm = Math.max(minMm, maxMm * aspect);
  }
  return { widthMm, heightMm };
}

/** Map legacy hole placements → loop side. Unknown values return null. */
export function parseLoopSide(
  placement: string | undefined | null,
): LoopSide | null {
  if (placement == null || String(placement).trim() === "") return null;
  const key = String(placement).toLowerCase().replace(/[\s-]/g, "_");
  if (key === "left" || key === "left_center" || key === "middle_left") {
    return "left";
  }
  if (key === "right" || key === "right_center" || key === "middle_right") {
    return "right";
  }
  if (key === "bottom" || key === "bottom_center" || key === "bottom_middle") {
    return "bottom";
  }
  if (key === "top_left" || key === "topleft" || key === "upper_left") {
    return "top_left";
  }
  if (
    key === "top_right" ||
    key === "topright" ||
    key === "upper_right" ||
    key === "corner"
  ) {
    return "top_right";
  }
  if (key === "bottom_left" || key === "bottomleft" || key === "lower_left") {
    return "bottom_left";
  }
  if (key === "bottom_right" || key === "bottomright" || key === "lower_right") {
    return "bottom_right";
  }
  if (key === "top" || key === "top_center") {
    return "top";
  }
  return null;
}

export function isLoopSide(value: unknown): value is LoopSide {
  return LOOP_SIDES.includes(value as LoopSide);
}

/** Map legacy hole placements → loop side. */
export function normalizeLoopSide(placement: string | undefined | null): LoopSide {
  return parseLoopSide(placement) ?? "top";
}

export function normalizeShapeMode(shape: string | undefined | null): ShapeMode {
  const key = (shape ?? "contour").toLowerCase().replace(/[\s-]/g, "_");
  if (
    key === "shape" ||
    key === "rounded_rect" ||
    key === "rounded_rectangle" ||
    key === "rectangle" ||
    key === "rect" ||
    key === "circle" ||
    key === "tag" ||
    key === "square"
  ) {
    return "shape";
  }
  return "contour";
}

/** Roundness 0 → min printable (or sharp), 1 → half shorter side (pill / circle). */
export function cornerRadiusFromRoundness(
  widthMm: number,
  heightMm: number,
  roundness: number,
  minRadiusMm = MIN_PRINTABLE_CORNER_RADIUS_MM,
): number {
  const t = Math.min(1, Math.max(0, roundness));
  const maxR = Math.min(widthMm, heightMm) / 2;
  const minR = Math.min(minRadiusMm, maxR);
  // Allow visually sharp at 0: use 0 when roundness is exactly 0
  if (t <= 1e-6) return 0;
  return minR + t * (maxR - minR);
}

/** How far inward from a rounded corner the inscribed content must sit. */
export function cornerInsetForArt(radiusMm: number): number {
  if (radiusMm <= 0) return 0;
  // Distance from corner of AABB to the rounded arc along the diagonal projection
  return radiusMm * (1 - Math.SQRT1_2);
}

/**
 * True arc rounded rectangle (tangent-continuous quarter-circles).
 * Centered at origin; Y up. CCW winding.
 */
export function buildRoundedRectExterior(
  widthMm: number,
  heightMm: number,
  radiusMm: number,
  segmentsPerCorner = 16,
): Point2[] {
  const hw = widthMm / 2;
  const hh = heightMm / 2;
  const r = Math.min(Math.max(0, radiusMm), hw, hh);
  const pts: Point2[] = [];
  const segs = Math.max(4, Math.round(segmentsPerCorner));

  const corners: Array<{ cx: number; cy: number; a0: number; a1: number }> = [
    { cx: hw - r, cy: -hh + r, a0: -Math.PI / 2, a1: 0 }, // BR
    { cx: hw - r, cy: hh - r, a0: 0, a1: Math.PI / 2 }, // TR
    { cx: -hw + r, cy: hh - r, a0: Math.PI / 2, a1: Math.PI }, // TL
    { cx: -hw + r, cy: -hh + r, a0: Math.PI, a1: (3 * Math.PI) / 2 }, // BL
  ];

  if (r < 1e-6) {
    // Densify edges so ring-tab merges stay stable (4 corners alone break unions).
    const edge = (a: Point2, b: Point2, n = 12): Point2[] => {
      const out: Point2[] = [];
      for (let i = 0; i < n; i++) {
        const t = i / n;
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
      return out;
    };
    const br = { x: hw, y: -hh };
    const tr = { x: hw, y: hh };
    const tl = { x: -hw, y: hh };
    const bl = { x: -hw, y: -hh };
    return [...edge(br, tr), ...edge(tr, tl), ...edge(tl, bl), ...edge(bl, br), { ...br }];
  }

  for (const c of corners) {
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const a = c.a0 + (c.a1 - c.a0) * t;
      pts.push({ x: c.cx + r * Math.cos(a), y: c.cy + r * Math.sin(a) });
    }
  }
  // Close
  const first = pts[0]!;
  pts.push({ x: first.x, y: first.y });
  return pts;
}

/** Soft organic contour placeholder (squircle-ish blob) — not a logo subject. */
export function buildContourPlaceholderExterior(sizeMm: number, n = 96): Point2[] {
  const s = sizeMm / 2;
  const exterior: Point2[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const sx = Math.abs(Math.cos(t));
    const sy = Math.abs(Math.sin(t));
    const r = s * (0.78 / Math.max(0.55, Math.pow(sx ** 4 + sy ** 4, 0.25)));
    exterior.push({
      x: r * Math.cos(t) * 0.9,
      y: r * Math.sin(t) * 0.9,
    });
  }
  const first = exterior[0]!;
  exterior.push({ x: first.x, y: first.y });
  return exterior;
}

function pointInPoly(pt: Point2, poly: Point2[]): boolean {
  // Ray cast; poly may be closed
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    const intersect =
      pi.y > pt.y !== pj.y > pt.y &&
      pt.x <
        ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y + 1e-12) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPoint(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function boundsOf(pts: Point2[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY };
}

function recenter(pts: Point2[]): { pts: Point2[]; widthMm: number; heightMm: number } {
  const b = boundsOf(pts);
  const ox = -(b.minX + b.maxX) / 2;
  const oy = -(b.minY + b.maxY) / 2;
  const shifted = pts.map((p) => ({ x: p.x + ox, y: p.y + oy }));
  return {
    pts: shifted,
    widthMm: b.maxX - b.minX,
    heightMm: b.maxY - b.minY,
  };
}

/**
 * Sample the boss circle from angle a0 → a1 along the exterior (away from body).
 */
function bossArcFromAngles(
  hole: Point2,
  bossR: number,
  a0: number,
  a1: number,
  body: Point2[],
  bossSegments: number,
): Point2[] {
  let deltaCcw = a1 - a0;
  while (deltaCcw <= 0) deltaCcw += Math.PI * 2;
  let deltaCw = a1 - a0;
  while (deltaCw >= 0) deltaCw -= Math.PI * 2;

  const sample = (delta: number) => {
    const steps = Math.max(4, Math.round((Math.abs(delta) / (Math.PI * 2)) * bossSegments));
    const out: Point2[] = [];
    for (let i = 1; i < steps; i++) {
      const a = a0 + (delta * i) / steps;
      out.push({
        x: hole.x + bossR * Math.cos(a),
        y: hole.y + bossR * Math.sin(a),
      });
    }
    return out;
  };

  const ccw = sample(deltaCcw);
  const cw = sample(deltaCw);
  const midCcw = ccw[Math.floor(ccw.length / 2)];
  const midCw = cw[Math.floor(cw.length / 2)];
  const ccwOut = midCcw ? !pointInPoly(midCcw, body) : false;
  const cwOut = midCw ? !pointInPoly(midCw, body) : false;
  if (ccwOut && !cwOut) return ccw;
  if (cwOut && !ccwOut) return cw;
  // Prefer the arc whose midpoint is farther from body center (true protrusion).
  const b = boundsOf(body);
  const bx = (b.minX + b.maxX) / 2;
  const by = (b.minY + b.maxY) / 2;
  const score = (mid: Point2 | undefined) =>
    mid ? Math.hypot(mid.x - bx, mid.y - by) : -1;
  return score(midCcw) >= score(midCw) ? ccw : cw;
}

/**
 * Splice a circular boss into the body ring without atan2-reordering the body.
 */
function spliceBossIntoBody(
  body: Point2[],
  hole: Point2,
  bossR: number,
  bossSegments: number,
): Point2[] {
  const n = body.length;
  if (n < 3) return body.slice();
  const outside = (p: Point2) => distPoint(p, hole) >= bossR - 0.05;

  let start = -1;
  for (let i = 0; i < n; i++) {
    if (outside(body[i]!)) {
      start = i;
      break;
    }
  }

  const b = boundsOf(body);
  const bx = (b.minX + b.maxX) / 2;
  const by = (b.minY + b.maxY) / 2;

  if (start < 0) {
    // Body swallowed — full exterior hemisphere toward outward.
    const outward = Math.atan2(hole.y - by, hole.x - bx);
    return bossArcFromAngles(
      hole,
      bossR,
      outward - Math.PI * 0.9,
      outward + Math.PI * 0.9,
      body,
      bossSegments,
    );
  }

  const kept: Point2[] = [];
  let inGap = false;
  let spliceAt = -1;
  let inserted = false;

  for (let step = 0; step < n; step++) {
    const p = body[(start + step) % n]!;
    if (outside(p)) {
      if (inGap && !inserted) {
        spliceAt = kept.length;
        inserted = true;
        inGap = false;
      }
      kept.push(p);
    } else {
      inGap = true;
    }
  }

  const insertArc = (at: number) => {
    const before = kept[(at - 1 + kept.length) % kept.length]!;
    const after = kept[at % kept.length]!;
    const a0 = Math.atan2(before.y - hole.y, before.x - hole.x);
    const a1 = Math.atan2(after.y - hole.y, after.x - hole.x);
    const arc = bossArcFromAngles(hole, bossR, a0, a1, body, bossSegments);
    kept.splice(at, 0, ...arc);
  };

  if (inserted && spliceAt >= 0) {
    insertArc(spliceAt);
  } else {
    // No body vertices inside boss: cut at the vertex closest to the hole.
    let closest = 0;
    let best = Infinity;
    for (let i = 0; i < kept.length; i++) {
      const d = distPoint(kept[i]!, hole);
      if (d < best) {
        best = d;
        closest = i;
      }
    }
    // Remove a small window of vertices near the attachment so the boss can seat.
    const window = Math.max(2, Math.floor(kept.length * 0.04));
    const removeFrom = (closest - Math.floor(window / 2) + kept.length) % kept.length;
    // Rotate so removal is a linear splice.
    const rotated = kept
      .slice(removeFrom)
      .concat(kept.slice(0, removeFrom));
    const cutCount = Math.min(window, Math.max(1, rotated.length - 6));
    rotated.splice(0, cutCount);
    kept.length = 0;
    kept.push(...rotated);
    // Arc between new endpoints (end of rotated ↔ start)
    const before = kept[kept.length - 1]!;
    const after = kept[0]!;
    const a0 = Math.atan2(before.y - hole.y, before.x - hole.x);
    const a1 = Math.atan2(after.y - hole.y, after.x - hole.x);
    const arc = bossArcFromAngles(hole, bossR, a0, a1, body, bossSegments);
    kept.push(...arc);
  }

  const cleaned: Point2[] = [];
  for (const p of kept) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || distPoint(prev, p) > 0.04) cleaned.push(p);
  }
  if (
    cleaned.length > 2 &&
    distPoint(cleaned[0]!, cleaned[cleaned.length - 1]!) <= 0.04
  ) {
    cleaned.pop();
  }
  return cleaned.length >= 8 ? cleaned : body.slice();
}

/**
 * Union body exterior with a circular boss and place the hole inside the boss.
 * Preserves body contour order — never atan2-sorts points (that creates radial fans).
 */
export function attachIntegratedRing(
  bodyExterior: Point2[],
  loopSide: LoopSide,
  holeDiameterMm: number,
  wallMm: number,
  bossSegments = 72,
): {
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  widthMm: number;
  heightMm: number;
  /** Body center in the returned (recentered) coordinate system. */
  artCenter: Point2;
} {
  const holeR = holeDiameterMm / 2;
  const bossR = holeR + wallMm + 0.25;
  const body = bodyExterior[0] &&
    distPoint(bodyExterior[0], bodyExterior[bodyExterior.length - 1]!) < 1e-6
      ? bodyExterior.slice(0, -1)
      : bodyExterior.slice();

  const b = boundsOf(body);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  // Overlap boss into the plate (~40%) so the hole sits in solid material
  const protrude = bossR * 0.55;

  let hx = cx;
  let hy = cy;
  if (loopSide === "top") {
    hx = cx;
    hy = b.maxY + protrude;
  } else if (loopSide === "bottom") {
    hx = cx;
    hy = b.minY - protrude;
  } else if (loopSide === "left") {
    hx = b.minX - protrude;
    hy = cy;
  } else if (isLoopCorner(loopSide)) {
    const left = loopSide === "top_left" || loopSide === "bottom_left";
    const top = loopSide === "top_left" || loopSide === "top_right";
    hx = left ? b.minX - protrude * 0.72 : b.maxX + protrude * 0.72;
    hy = top ? b.maxY + protrude * 0.72 : b.minY - protrude * 0.72;
  } else {
    hx = b.maxX + protrude;
    hy = cy;
  }

  const hole = { x: hx, y: hy, radiusMm: holeR };
  let merged = spliceBossIntoBody(body, hole, bossR, bossSegments);
  const f0 = merged[0]!;
  let exterior = merged.concat([{ x: f0.x, y: f0.y }]);

  if (!pointInPoly(hole, exterior)) {
    // Nudge farther out and rebuild once
    if (loopSide === "top") hy = b.maxY + bossR * 0.7;
    else if (loopSide === "bottom") hy = b.minY - bossR * 0.7;
    else if (loopSide === "left") hx = b.minX - bossR * 0.7;
    else if (isLoopCorner(loopSide)) {
      const left = loopSide === "top_left" || loopSide === "bottom_left";
      const top = loopSide === "top_left" || loopSide === "top_right";
      hx = left ? b.minX - bossR * 0.55 : b.maxX + bossR * 0.55;
      hy = top ? b.maxY + bossR * 0.55 : b.minY - bossR * 0.55;
    } else hx = b.maxX + bossR * 0.7;
    hole.x = hx;
    hole.y = hy;
    merged = spliceBossIntoBody(body, hole, bossR, bossSegments);
    const g0 = merged[0]!;
    exterior = merged.concat([{ x: g0.x, y: g0.y }]);
  }

  const recentered = recenter(exterior);
  const bb = boundsOf(exterior);
  const ox = -(bb.minX + bb.maxX) / 2;
  const oy = -(bb.minY + bb.maxY) / 2;
  return {
    exterior: recentered.pts,
    hole: { x: hole.x + ox, y: hole.y + oy, radiusMm: holeR },
    widthMm: recentered.widthMm,
    heightMm: recentered.heightMm,
    artCenter: { x: cx + ox, y: cy + oy },
  };
}

/** Distance from hole center to exterior (min to edges). Approximate via samples. */
export function minWallAroundHole(
  exterior: Point2[],
  hole: { x: number; y: number; radiusMm: number },
): number {
  let minD = Infinity;
  for (let i = 0; i < exterior.length - 1; i++) {
    const a = exterior[i]!;
    const b = exterior[i + 1]!;
    // Distance from point to segment
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((hole.x - a.x) * dx + (hole.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    minD = Math.min(minD, Math.hypot(hole.x - px, hole.y - py));
  }
  return minD - hole.radiusMm;
}

/**
 * Build a Shape-mode plate (auto-sized rounded rect) with integrated ring.
 * Roundness updates live — no artwork regeneration needed.
 */
export function buildShapePlate(opts: {
  widthMm: number;
  heightMm: number;
  roundness: number;
  loopSide: LoopSide | string;
  holeDiameterMm?: number;
  wallMm?: number;
  /** Logo half-extents before margin (for clip warning). */
  artHalfW?: number;
  artHalfH?: number;
  marginMm?: number;
}): PlatePath {
  const loopSide = normalizeLoopSide(
    typeof opts.loopSide === "string" ? opts.loopSide : opts.loopSide,
  );
  const holeDiameterMm = opts.holeDiameterMm ?? 6;
  const wallMm = opts.wallMm ?? 3;
  const marginMm = clampPlateMarginMm(opts.marginMm ?? DEFAULT_PLATE_MARGIN_MM);

  const artHalfW = opts.artHalfW;
  const artHalfH = opts.artHalfH;

  let widthMm: number;
  let heightMm: number;
  let artCornerClipWarning = false;

  if (artHalfW != null && artHalfH != null) {
    const sized = sizeShapeBodyFromArt(
      artHalfW * 2,
      artHalfH * 2,
      marginMm,
      opts.roundness,
    );
    widthMm = Math.max(18, sized.widthMm);
    heightMm = Math.max(18, sized.heightMm);
  } else {
    widthMm = Math.max(18, opts.widthMm);
    heightMm = Math.max(18, opts.heightMm);
  }

  const radius = cornerRadiusFromRoundness(widthMm, heightMm, opts.roundness);

  if (artHalfW != null && artHalfH != null) {
    // Radial / AABB check: logo corner must stay ≥ margin inside the body.
    const cornerDist = Math.hypot(artHalfW, artHalfH);
    const plateCornerRoom = Math.hypot(
      Math.max(0, widthMm / 2 - marginMm),
      Math.max(0, heightMm / 2 - marginMm),
    );
    // Also compare against rounded-corner inscribed box at high roundness.
    const inset = cornerInsetForArt(radius);
    const axialOk =
      artHalfW + marginMm <= widthMm / 2 + 1e-3 &&
      artHalfH + marginMm <= heightMm / 2 + 1e-3;
    const radialOk = cornerDist <= plateCornerRoom + 1e-3;
    const arcOk =
      artHalfW <= widthMm / 2 - inset + 1e-3 &&
      artHalfH <= heightMm / 2 - inset + 1e-3;
    // Warn only if both the rect fit and the circle/oval fit fail.
    if (!axialOk && !radialOk) {
      artCornerClipWarning = true;
    } else if (opts.roundness > 0.85 && !arcOk && !radialOk) {
      artCornerClipWarning = true;
    }
  }

  const body = buildRoundedRectExterior(widthMm, heightMm, radius);
  const attached = attachIntegratedRing(body, loopSide, holeDiameterMm, wallMm);

  // Safe art box is the logo footprint (margin stays visible as plate fill).
  const artSafeHalfW =
    artHalfW != null ? Math.max(1, artHalfW) : Math.max(1, widthMm / 2 - marginMm);
  const artSafeHalfH =
    artHalfH != null ? Math.max(1, artHalfH) : Math.max(1, heightMm / 2 - marginMm);

  return {
    exterior: attached.exterior,
    holes: [],
    widthMm: attached.widthMm,
    heightMm: attached.heightMm,
    hole: attached.hole,
    cornerRadiusMm: radius,
    loopSide,
    shapeMode: "shape",
    artCornerClipWarning,
    artSafeHalfW,
    artSafeHalfH,
    artCenter: attached.artCenter,
  };
}

/**
 * Empty-state / placeholder plate for Contour or Shape mode.
 * Always includes an integrated ring tab — never a floating hole.
 */
export function buildEmptyStatePlate(opts: {
  mode: ShapeMode;
  /** For shape mode: 0 = square, 1 = circle (when box is square). */
  roundness?: number;
  loopSide?: LoopSide | string;
  sizeMm?: number;
  widthMm?: number;
  heightMm?: number;
  holeDiameterMm?: number;
  wallMm?: number;
}): PlatePath {
  const sizeMm = opts.sizeMm ?? 48;
  const widthMm = opts.widthMm ?? sizeMm;
  const heightMm = opts.heightMm ?? sizeMm;
  const loopSide = normalizeLoopSide(opts.loopSide ?? "top");
  const holeDiameterMm = opts.holeDiameterMm ?? 6;
  const wallMm = opts.wallMm ?? 3;
  const roundness = opts.roundness ?? DEFAULT_CORNER_ROUNDNESS;

  if (opts.mode === "shape") {
    return buildShapePlate({
      widthMm,
      heightMm,
      roundness,
      loopSide,
      holeDiameterMm,
      wallMm,
    });
  }

  // Contour placeholder: soft blob + integrated ring
  const body = buildContourPlaceholderExterior(Math.min(widthMm, heightMm));
  const attached = attachIntegratedRing(body, loopSide, holeDiameterMm, wallMm);
  return {
    exterior: attached.exterior,
    holes: [],
    widthMm: attached.widthMm,
    heightMm: attached.heightMm,
    hole: attached.hole,
    cornerRadiusMm: 0,
    loopSide,
    shapeMode: "contour",
    artCornerClipWarning: false,
    artSafeHalfW: attached.widthMm * 0.35,
    artSafeHalfH: attached.heightMm * 0.35,
    artCenter: attached.artCenter,
  };
}


/** Signed area of a possibly-closed ring (positive = CCW). */
export function ringSignedArea(pts: Point2[]): number {
  if (pts.length < 3) return 0;
  let area = 0;
  const n =
    pts[0] &&
    pts[pts.length - 1] &&
    distPoint(pts[0], pts[pts.length - 1]!) < 1e-6
      ? pts.length - 1
      : pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

function segmentsIntersect(
  a: Point2,
  b: Point2,
  c: Point2,
  d: Point2,
): boolean {
  const cross = (p: Point2, q: Point2, r: Point2) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

/**
 * True when exterior is one closed, non-self-intersecting polygon with area.
 * Used to catch radial-fan / garbage Contour outlines.
 */
export function isValidSimpleExterior(pts: Point2[]): boolean {
  if (pts.length < 8) return false;
  const closed =
    pts[0] &&
    pts[pts.length - 1] &&
    distPoint(pts[0], pts[pts.length - 1]!) < 1e-4;
  const ring = closed ? pts.slice(0, -1) : pts.slice();
  if (ring.length < 6) return false;
  const area = Math.abs(ringSignedArea(ring));
  if (area < 1e-3) return false;
  const b = boundsOf(ring);
  const bbox = Math.max(1e-6, (b.maxX - b.minX) * (b.maxY - b.minY));
  // Fan garbage often has tiny area vs bbox, or crosses itself heavily.
  if (area / bbox < 0.08) return false;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b1 = ring[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent via close
      const c = ring[j]!;
      const d = ring[(j + 1) % n]!;
      if (segmentsIntersect(a, b1, c, d)) return false;
    }
  }
  return true;
}

/** Assert hole is contained in exterior with positive wall — for tests. */
export function holeIsIntegrated(
  plate: { exterior: Point2[]; hole: { x: number; y: number; radiusMm: number } },
  minWallMm = 2.4,
): { ok: boolean; wallMm: number; holeInside: boolean } {
  const holeInside = pointInPoly(plate.hole, plate.exterior);
  // Sample points on hole circumference — all must be inside exterior
  let rimOk = true;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const p = {
      x: plate.hole.x + plate.hole.radiusMm * Math.cos(a),
      y: plate.hole.y + plate.hole.radiusMm * Math.sin(a),
    };
    if (!pointInPoly(p, plate.exterior)) {
      rimOk = false;
      break;
    }
  }
  const wallMm = minWallAroundHole(plate.exterior, plate.hole);
  return {
    ok: holeInside && rimOk && wallMm >= minWallMm - 0.15,
    wallMm,
    holeInside: holeInside && rimOk,
  };
}
