/**
 * Deterministic Contour quality checks (0.4 mm floor, connectivity, hole, coverage).
 */

import { PNG } from "pngjs";
import { MANUFACTURING_TOLERANCE_MM } from "@/config/manufacturing-tolerance";
import {
  maxUnbridgedShallowBayDepth,
  shallowConcaveDepthLimit,
} from "@/lib/preview/contour-smooth";
import {
  cropRgba,
  measureUniformLogoMargin,
  subjectBounds,
} from "@/lib/preview/contour-margin";
import {
  holeIsIntegrated,
  isValidSimpleExterior,
  type Point2,
} from "@/lib/preview/plate-geometry";

// Point2 re-used for optional art-box mapping in coverage checks.

export type DeterministicContourCheck = {
  ok: boolean;
  issues: string[];
  score: number;
};

export function runDeterministicContourChecks(opts: {
  png: Buffer;
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  widthMm: number;
  heightMm: number;
  /** Logo placement in plate mm (from composite). */
  artCenter?: Point2;
  artHalfW?: number;
  artHalfH?: number;
  marginMm?: number;
}): DeterministicContourCheck {
  const issues: string[] = [];
  let score = 100;

  if (!isValidSimpleExterior(opts.exterior)) {
    issues.push("Plate outline is not a simple valid polygon.");
    score -= 40;
  }

  const integ = holeIsIntegrated(
    { exterior: opts.exterior, hole: opts.hole },
    Math.max(MANUFACTURING_TOLERANCE_MM, 1.5),
  );
  if (!integ.holeInside) {
    issues.push("Hanging-loop hole is not inside the plate.");
    score -= 35;
  } else if (!integ.ok) {
    issues.push("Loop wall is thinner than manufacturing tolerance.");
    score -= 20;
  }

  const decoded = PNG.sync.read(opts.png);
  const { width, height, data } = decoded;
  let opaque = 0;
  let clear = 0;
  for (let i = 0; i < width * height; i++) {
    const a = data[i * 4 + 3] ?? 0;
    if (a > 200) opaque++;
    else clear++;
  }
  if (opaque < 200) {
    issues.push("Plate body is too small or empty.");
    score -= 40;
  }
  if (clear < 50) {
    issues.push("Background/hole transparency is missing.");
    score -= 15;
  }

  // Connected components on opaque pixels (4-connected)
  const comps = countOpaqueComponents(data, width, height);
  if (comps > 1) {
    issues.push("Plate has disconnected floating pieces.");
    score -= 30;
  } else if (comps < 1) {
    issues.push("No opaque plate body found.");
    score -= 50;
  }

  // Logo coverage: map logo into the art box (not the full plate incl. loop).
  const covBounds = subjectBounds(opts.logoRgba, opts.logoWidth, opts.logoHeight);
  const covLogo = cropRgba(opts.logoRgba, opts.logoWidth, covBounds);
  const coverage = logoCoverageOnPlate(
    covLogo,
    covBounds.w,
    covBounds.h,
    data,
    width,
    height,
    opts.widthMm,
    opts.heightMm,
    opts.artCenter,
    opts.artHalfW,
    opts.artHalfH,
  );
  if (coverage < 0.9) {
    issues.push("Logo appears clipped or outside the plate.");
    score -= 25;
  }

  const margin = measureUniformLogoMargin({
    exterior: opts.exterior,
    hole: opts.hole,
    logoRgba: opts.logoRgba,
    logoWidth: opts.logoWidth,
    logoHeight: opts.logoHeight,
    artCenter: opts.artCenter ?? { x: 0, y: 0 },
    artHalfW: opts.artHalfW ?? opts.widthMm * 0.35,
    artHalfH: opts.artHalfH ?? opts.heightMm * 0.35,
    marginMm: opts.marginMm ?? 1.5,
  });
  if (!margin.ok) {
    issues.push(...margin.issues);
    score -= margin.clipped ? 30 : 22;
  }

  // Rough min-feature: erode once at ~0.4mm scale in output pixels
  const pxPerMm = width / Math.max(opts.widthMm, 1);
  const r = Math.max(1, Math.round(MANUFACTURING_TOLERANCE_MM * pxPerMm * 0.5));
  if (!survivesErosion(data, width, height, r)) {
    issues.push("Some plate features are thinner than ~0.4 mm.");
    score -= 15;
  }

  // Shallow letter-opening notches (hex "G" right mouth) must be bridged.
  // Uses the same size-relative depth frac as geometric Contour bridging.
  // Ignore bays next to the hanging loop (crotch ≠ letter opening).
  // Depth limit from the body, not the loop-inflated AABB. Otherwise a
  // preserved icon–text valley can look "shallow" after the tab grows the
  // short side (hex G + KEYS, Baymont house + wordmark).
  const bodyPts = opts.exterior.filter(
    (p) =>
      Math.hypot(p.x - opts.hole.x, p.y - opts.hole.y) >
      opts.hole.radiusMm * 3 + 3,
  );
  const bayLimit = shallowConcaveDepthLimit(
    bodyPts.length >= 8 ? bodyPts : opts.exterior,
  );
  const shallowBay = maxUnbridgedShallowBayDepth(opts.exterior, bayLimit, {
    x: opts.hole.x,
    y: opts.hole.y,
    radius: opts.hole.radiusMm * 4 + 6,
  });
  // Flag only clear flat-side dents (depth near the size-relative limit).
  // Mild residual bays on wordmarks (Baymont, etc.) must not fail Contour.
  if (shallowBay > bayLimit * 0.86) {
    issues.push(
      "Shallow concave notch/opening should be bridged with a straight edge.",
    );
    score -= 20;
  } else if (shallowBay > bayLimit * 0.5) {
    score -= 5;
  }

  score = Math.max(0, Math.min(100, score));
  return { ok: issues.length === 0 && score >= 70, issues, score };
}

function countOpaqueComponents(
  data: Buffer | Uint8Array,
  width: number,
  height: number,
): number {
  const n = width * height;
  const seen = new Uint8Array(n);
  let comps = 0;
  for (let i = 0; i < n; i++) {
    if (seen[i] || (data[i * 4 + 3] ?? 0) <= 200) continue;
    comps++;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % width;
      const y = (j / width) | 0;
      const nbs = [
        x > 0 ? j - 1 : -1,
        x + 1 < width ? j + 1 : -1,
        y > 0 ? j - width : -1,
        y + 1 < height ? j + width : -1,
      ];
      for (const nb of nbs) {
        if (nb < 0 || seen[nb] || (data[nb * 4 + 3] ?? 0) <= 200) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return comps;
}

function logoCoverageOnPlate(
  logo: Uint8Array,
  lw: number,
  lh: number,
  plate: Buffer | Uint8Array,
  pw: number,
  ph: number,
  widthMm: number,
  heightMm: number,
  artCenter?: Point2,
  artHalfW?: number,
  artHalfH?: number,
): number {
  const pad = 2;
  const scale = pw / Math.max(widthMm + pad * 2, heightMm + pad * 2);
  const cx = artCenter?.x ?? 0;
  const cy = artCenter?.y ?? 0;
  const halfW = artHalfW ?? widthMm * 0.35;
  const halfH = artHalfH ?? heightMm * 0.35;

  let logoOpaque = 0;
  let covered = 0;
  const step = Math.max(1, Math.floor(Math.min(lw, lh) / 64));
  for (let y = 0; y < lh; y += step) {
    for (let x = 0; x < lw; x += step) {
      const a = logo[(y * lw + x) * 4 + 3] ?? 0;
      if (a < 32) continue;
      logoOpaque++;
      const u = x / Math.max(lw - 1, 1);
      const v = y / Math.max(lh - 1, 1);
      const mmX = cx - halfW + u * halfW * 2;
      const mmY = cy + halfH - v * halfH * 2; // v=0 top → +Y
      const px = Math.round((mmX + widthMm / 2 + pad) * scale);
      const py = Math.round((heightMm / 2 + pad - mmY) * scale);
      if (px < 0 || py < 0 || px >= pw || py >= ph) continue;
      if ((plate[(py * pw + px) * 4 + 3] ?? 0) > 180) covered++;
    }
  }
  if (logoOpaque < 8) return 1;
  return covered / logoOpaque;
}

function survivesErosion(
  data: Buffer | Uint8Array,
  width: number,
  height: number,
  radius: number,
): boolean {
  let kept = 0;
  for (let y = radius; y < height - radius; y++) {
    for (let x = radius; x < width - radius; x++) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) <= 200) continue;
      let ok = true;
      for (let dy = -radius; dy <= radius && ok; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > radius * radius) continue;
          if ((data[((y + dy) * width + (x + dx)) * 4 + 3] ?? 0) <= 200) {
            ok = false;
            break;
          }
        }
      }
      if (ok) kept++;
    }
  }
  return kept > 40;
}
