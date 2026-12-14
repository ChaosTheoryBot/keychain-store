/**
 * Preview plate geometry: rounded-rectangle Shape mode + integrated ring tab.
 * The ring hole must always sit inside the exterior (boss overlaps the plate)
 * so ExtrudeGeometry never produces a floating torus.
 */

export type Point2 = { x: number; y: number };

export type LoopSide = "top" | "left" | "right" | "bottom";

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
export const DEFAULT_PLATE_MARGIN_MM = 3;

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
  const maxBodyMm = opts?.maxBodyMm ?? 60;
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

/** Fit artwork aspect into a max footprint (mm) for Shape / Contour targets. */
export function sizePlateFromArtAspect(
  artW: number,
  artH: number,
  maxMm = 60,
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

/** Map legacy hole placements → loop side. */
export function normalizeLoopSide(placement: string | undefined | null): LoopSide {
  const key = (placement ?? "top").toLowerCase().replace(/[\s-]/g, "_");
  if (key === "left" || key === "left_center" || key === "middle_left") return "left";
  if (key === "right" || key === "right_center" || key === "middle_right") return "right";
  if (key === "bottom" || key === "bottom_center" || key === "bottom_middle") {
    return "bottom";
  }
  // top_center / top_left / top_right / top → top (corners still use top edge)
  return "top";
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
 * Union body exterior with a circular boss and place the hole inside the boss.
 * Dense body edges + boss points outside the body, ordered around body center.
 */
export function attachIntegratedRing(
  bodyExterior: Point2[],
  loopSide: LoopSide,
  holeDiameterMm: number,
  wallMm: number,
  bossSegments = 48,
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
  } else {
    hx = b.maxX + protrude;
    hy = cy;
  }

  const hole = { x: hx, y: hy, radiusMm: holeR };

  const keptBody = body.filter((p) => distPoint(p, hole) >= bossR - 0.02);
  const bossOut: Point2[] = [];
  for (let i = 0; i < bossSegments; i++) {
    const a = (i / bossSegments) * Math.PI * 2;
    const p = { x: hx + bossR * Math.cos(a), y: hy + bossR * Math.sin(a) };
    if (!pointInPoly(p, body)) bossOut.push(p);
  }

  const merged = keptBody.concat(bossOut);
  merged.sort(
    (a, c) =>
      Math.atan2(a.y - cy, a.x - cx) - Math.atan2(c.y - cy, c.x - cx),
  );
  // Dedup near-identical consecutive points
  const cleaned: Point2[] = [];
  for (const p of merged) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || distPoint(prev, p) > 0.05) cleaned.push(p);
  }
  if (cleaned.length < 8) {
    cleaned.length = 0;
    cleaned.push(...body, ...bossOut);
    cleaned.sort(
      (a, c) =>
        Math.atan2(a.y - cy, a.x - cx) - Math.atan2(c.y - cy, c.x - cx),
    );
  }
  const f0 = cleaned[0]!;
  const exterior = cleaned.concat([{ x: f0.x, y: f0.y }]);

  if (!pointInPoly(hole, exterior)) {
    // Nudge farther out and rebuild once
    if (loopSide === "top") hy = b.maxY + bossR * 0.7;
    else if (loopSide === "bottom") hy = b.minY - bossR * 0.7;
    else if (loopSide === "left") hx = b.minX - bossR * 0.7;
    else hx = b.maxX + bossR * 0.7;
    hole.x = hx;
    hole.y = hy;
    const kept2 = body.filter((p) => distPoint(p, hole) >= bossR - 0.02);
    const boss2: Point2[] = [];
    for (let i = 0; i < bossSegments; i++) {
      const a = (i / bossSegments) * Math.PI * 2;
      const p = { x: hx + bossR * Math.cos(a), y: hy + bossR * Math.sin(a) };
      if (!pointInPoly(p, body)) boss2.push(p);
    }
    const m2 = kept2.concat(boss2);
    m2.sort(
      (a, c) =>
        Math.atan2(a.y - cy, a.x - cx) - Math.atan2(c.y - cy, c.x - cx),
    );
    const g0 = m2[0]!;
    const ext2 = m2.concat([{ x: g0.x, y: g0.y }]);
    const recentered = recenter(ext2);
    const bb = boundsOf(ext2);
    const ox = -(bb.minX + bb.maxX) / 2;
    const oy = -(bb.minY + bb.maxY) / 2;
    return {
      exterior: recentered.pts,
      hole: {
        x: hole.x + ox,
        y: hole.y + oy,
        radiusMm: holeR,
      },
      widthMm: recentered.widthMm,
      heightMm: recentered.heightMm,
      artCenter: { x: cx + ox, y: cy + oy },
    };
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
  const holeDiameterMm = opts.holeDiameterMm ?? 5;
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
  const holeDiameterMm = opts.holeDiameterMm ?? 5;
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
