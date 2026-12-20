/**
 * Logo-agnostic upload quality gate.
 * Outcomes: accept | accept_with_warning | reject.
 * Checks use measurable image stats only — never brand/logo names.
 * Min feature / gap defaults to 0.4 mm (nozzle width) at print size.
 */

import { MANUFACTURING_TOLERANCE_MM } from "@/config/manufacturing-tolerance";
import { analyzeBackgroundRemoval } from "@/lib/image-pipeline/background-mask";
import { looksLikePhotoOrGradient } from "@/lib/image-pipeline/flatten-logo";

export type QualityOutcome = "accept" | "accept_with_warning" | "reject";

export type QualityReason = {
  code: string;
  severity: "info" | "warning" | "reject";
  message: string;
  /** Optional measured value for UI/debug */
  detail?: Record<string, number | string | boolean>;
};

export type QualityAssessment = {
  outcome: QualityOutcome;
  /** 0–100 composite score (higher = better for keychain conversion) */
  score: number;
  reasons: QualityReason[];
  metrics: {
    width: number;
    height: number;
    shortSidePx: number;
    aspectRatio: number;
    opaqueRatio: number;
    uniqueColorsApprox: number;
    laplacianVariance: number;
    blockiness: number;
    edgeWidthPx: number;
    contrastVsBg: number;
    estimatedMinStrokeMm: number;
  };
};

export type QualityGateInput = {
  rgba: Uint8Array;
  width: number;
  height: number;
  /** Target print width in mm (default 40) */
  targetWidthMm?: number;
  /** Printable min stroke / feature (default 0.4 mm nozzle) */
  minStrokeMm?: number;
};

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function approxUniqueColors(
  rgba: Uint8Array,
  width: number,
  height: number,
): { count: number; opaque: number } {
  const buckets = new Set<number>();
  let opaque = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < 32) continue;
    opaque++;
    // 5-bit/channel buckets — compression/noise resistant
    const key =
      ((rgba[o]! >> 3) << 10) |
      ((rgba[o + 1]! >> 3) << 5) |
      (rgba[o + 2]! >> 3);
    buckets.add(key);
  }
  return { count: buckets.size, opaque };
}

function laplacianVariance(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  // Downsample for speed
  const step = Math.max(1, Math.floor(Math.min(width, height) / 128));
  const vals: number[] = [];
  for (let y = step; y < height - step; y += step) {
    for (let x = step; x < width - step; x += step) {
      const i = (y * width + x) * 4;
      if ((rgba[i + 3] ?? 0) < 32) continue;
      const c = luminance(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
      const n =
        luminance(
          rgba[((y - step) * width + x) * 4]!,
          rgba[((y - step) * width + x) * 4 + 1]!,
          rgba[((y - step) * width + x) * 4 + 2]!,
        ) +
        luminance(
          rgba[((y + step) * width + x) * 4]!,
          rgba[((y + step) * width + x) * 4 + 1]!,
          rgba[((y + step) * width + x) * 4 + 2]!,
        ) +
        luminance(
          rgba[(y * width + x - step) * 4]!,
          rgba[(y * width + x - step) * 4 + 1]!,
          rgba[(y * width + x - step) * 4 + 2]!,
        ) +
        luminance(
          rgba[(y * width + x + step) * 4]!,
          rgba[(y * width + x + step) * 4 + 1]!,
          rgba[(y * width + x + step) * 4 + 2]!,
        );
      vals.push(4 * c - n);
    }
  }
  if (vals.length < 16) return 0;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const v =
    vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
  return v;
}

function jpegBlockiness(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  // Mean absolute difference across 8-pixel boundaries vs inside blocks
  let boundary = 0;
  let inside = 0;
  let nb = 0;
  let ni = 0;
  const stepY = Math.max(1, Math.floor(height / 64));
  for (let y = 8; y < height - 1; y += stepY) {
    for (let x = 0; x < width - 1; x++) {
      const i0 = (y * width + x) * 4;
      const i1 = (y * width + x + 1) * 4;
      if ((rgba[i0 + 3] ?? 0) < 32 || (rgba[i1 + 3] ?? 0) < 32) continue;
      const d = Math.abs(
        luminance(rgba[i0]!, rgba[i0 + 1]!, rgba[i0 + 2]!) -
          luminance(rgba[i1]!, rgba[i1 + 1]!, rgba[i1 + 2]!),
      );
      if (x % 8 === 7) {
        boundary += d;
        nb++;
      } else {
        inside += d;
        ni++;
      }
    }
  }
  if (nb < 8 || ni < 8) return 0;
  const b = boundary / nb;
  const inn = inside / ni || 1e-6;
  return b / inn;
}

function meanEdgeWidthPx(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  // Sample gradient magnitude; estimate transition width on subject edges
  let sum = 0;
  let n = 0;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 96));
  for (let y = 2; y < height - 2; y += step) {
    for (let x = 2; x < width - 2; x += step) {
      const i = (y * width + x) * 4;
      if ((rgba[i + 3] ?? 0) < 128) continue;
      const c = luminance(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
      const r = luminance(
        rgba[(y * width + x + 1) * 4]!,
        rgba[(y * width + x + 1) * 4 + 1]!,
        rgba[(y * width + x + 1) * 4 + 2]!,
      );
      const d = Math.abs(c - r);
      if (d > 18) {
        // Walk until flat
        let w = 1;
        for (let k = 2; k < 8; k++) {
          if (x + k >= width) break;
          const ck = luminance(
            rgba[(y * width + x + k) * 4]!,
            rgba[(y * width + x + k) * 4 + 1]!,
            rgba[(y * width + x + k) * 4 + 2]!,
          );
          if (Math.abs(ck - c) < 12) break;
          w = k;
        }
        sum += w;
        n++;
      }
    }
  }
  return n ? sum / n : 1;
}

function contrastVsBackground(
  rgba: Uint8Array,
  width: number,
  height: number,
): number {
  let subLum = 0;
  let subN = 0;
  let bgLum = 0;
  let bgN = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 0;
    const l = luminance(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!);
    if (a >= 128) {
      subLum += l;
      subN++;
    } else {
      bgLum += l;
      bgN++;
    }
  }
  if (bgN > width * height * 0.02) {
    if (subN < 8) return 0;
    return Math.abs(subLum / subN - bgLum / bgN);
  }

  // Opaque uploads: corners are the background, not every opaque pixel.
  const corners = [
    0,
    width - 1,
    (height - 1) * width,
    (height - 1) * width + (width - 1),
  ];
  let cr = 0;
  let cg = 0;
  let cb = 0;
  for (const i of corners) {
    const o = i * 4;
    cr += rgba[o] ?? 0;
    cg += rgba[o + 1] ?? 0;
    cb += rgba[o + 2] ?? 0;
  }
  cr /= 4;
  cg /= 4;
  cb /= 4;
  const cornerLum = luminance(cr, cg, cb);
  subLum = 0;
  subN = 0;
  bgLum = 0;
  bgN = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if ((rgba[o + 3] ?? 0) < 128) continue;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    const dist = Math.hypot(r - cr, g - cg, b - cb);
    const l = luminance(r, g, b);
    if (dist > 36) {
      subLum += l;
      subN++;
    } else {
      bgLum += l;
      bgN++;
    }
  }
  if (subN < 8) return 0;
  const backgroundLum = bgN > 0 ? bgLum / bgN : cornerLum;
  return Math.abs(subLum / subN - backgroundLum);
}

function estimateMinStrokeMm(
  rgba: Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
): number {
  // Ridge width from a distance transform. Silhouette-edge pixels are always
  // close to transparency, so the old min half-width treated thick logos as
  // hairlines. Image borders are not stroke edges.
  const pxPerMm = width / Math.max(targetWidthMm, 1);
  const n = width * height;
  let transparent = 0;
  const dist = new Float32Array(n);
  const inf = width + height;
  for (let i = 0; i < n; i++) {
    if ((rgba[i * 4 + 3] ?? 0) < 32) {
      dist[i] = 0;
      transparent++;
    } else {
      dist[i] = inf;
    }
  }
  if (transparent === 0) return targetWidthMm;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x > 0) d = Math.min(d, dist[i - 1]! + 1);
      if (y > 0) d = Math.min(d, dist[i - width]! + 1);
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x + 1 < width) d = Math.min(d, dist[i + 1]! + 1);
      if (y + 1 < height) d = Math.min(d, dist[i + width]! + 1);
      dist[i] = d;
    }
  }

  // Percentile of interior distance, not the minimum. Convex corners are
  // close to two background edges even when the shape itself is thick.
  const opaqueDist: number[] = [];
  for (let i = 0; i < n; i++) {
    if ((rgba[i * 4 + 3] ?? 0) < 128) continue;
    opaqueDist.push(dist[i]!);
  }
  if (opaqueDist.length === 0) return targetWidthMm;
  opaqueDist.sort((a, b) => a - b);
  const idx = Math.min(
    opaqueDist.length - 1,
    Math.floor(opaqueDist.length * 0.35),
  );
  const widthPx = Math.max(1, 2 * (opaqueDist[idx] ?? 1) - 1);
  return widthPx / pxPerMm;
}

/** Smallest transparent run sandwiched between opaque pixels (horizontal). */
function estimateMinGapMm(
  rgba: Uint8Array,
  width: number,
  height: number,
  targetWidthMm: number,
): number {
  const pxPerMm = width / Math.max(targetWidthMm, 1);
  let minGap = Infinity;
  const step = Math.max(1, Math.floor(height / 64));
  for (let y = 0; y < height; y += step) {
    let x = 0;
    while (x < width) {
      while (x < width && (rgba[(y * width + x) * 4 + 3] ?? 0) < 128) x++;
      if (x >= width) break;
      while (x < width && (rgba[(y * width + x) * 4 + 3] ?? 0) >= 128) x++;
      if (x >= width) break;
      let gap = 0;
      while (x < width && (rgba[(y * width + x) * 4 + 3] ?? 0) < 128) {
        gap++;
        x++;
      }
      if (x < width && gap > 0 && gap < minGap) minGap = gap;
    }
  }
  if (!Number.isFinite(minGap)) return targetWidthMm;
  return minGap / pxPerMm;
}

/**
 * Assess artwork for keychain conversion quality.
 */
export function assessArtworkQuality(input: QualityGateInput): QualityAssessment {
  const { rgba, width, height } = input;
  const targetWidthMm = input.targetWidthMm ?? 40;
  const minStrokeMm = input.minStrokeMm ?? MANUFACTURING_TOLERANCE_MM;
  const reasons: QualityReason[] = [];

  const shortSide = Math.min(width, height);
  const aspect = Math.max(width, height) / Math.max(1, shortSide);
  const { count: uniqueColorsApprox, opaque } = approxUniqueColors(
    rgba,
    width,
    height,
  );
  const opaqueRatio = opaque / Math.max(1, width * height);
  const lapVar = laplacianVariance(rgba, width, height);
  const blockiness = jpegBlockiness(rgba, width, height);
  const edgeWidthPx = meanEdgeWidthPx(rgba, width, height);
  const contrast = contrastVsBackground(rgba, width, height);
  const strokeMm = estimateMinStrokeMm(rgba, width, height, targetWidthMm);
  const background = analyzeBackgroundRemoval(rgba, width, height);

  // Minimum effective resolution: ~8 px/mm on short side for 40 mm → 320 px
  const minPx = Math.max(180, Math.round((targetWidthMm / 40) * 280));
  if (shortSide < minPx * 0.55) {
    reasons.push({
      code: "resolution_too_low",
      severity: "reject",
      message: `Image is too small (${shortSide}px on the short side). Upload a sharper logo at least ~${minPx}px on the short side.`,
      detail: { shortSidePx: shortSide, minPx },
    });
  } else if (shortSide < minPx) {
    reasons.push({
      code: "resolution_low",
      severity: "warning",
      message: `Resolution is a bit low (${shortSide}px). A larger, sharper file will print cleaner edges.`,
      detail: { shortSidePx: shortSide, minPx },
    });
  }

  if (lapVar < 12) {
    reasons.push({
      code: "too_blurry",
      severity: "reject",
      message:
        "Image looks too blurry for a clean keychain outline. Upload a sharp, high-contrast logo (PNG preferred).",
      detail: { laplacianVariance: Math.round(lapVar * 10) / 10 },
    });
  } else if (lapVar < 35) {
    reasons.push({
      code: "soft_focus",
      severity: "warning",
      message: "Edges look a little soft. A sharper file will improve the outline.",
      detail: { laplacianVariance: Math.round(lapVar * 10) / 10 },
    });
  }

  if (blockiness > 2.4) {
    reasons.push({
      code: "jpeg_artifacts",
      severity: "warning",
      message:
        "JPEG compression artifacts detected. A PNG or less-compressed file prints cleaner.",
      detail: { blockiness: Math.round(blockiness * 100) / 100 },
    });
  }
  if (blockiness > 3.8 && lapVar < 40) {
    reasons.push({
      code: "jpeg_artifacts_severe",
      severity: "reject",
      message:
        "Heavy JPEG compression makes this hard to convert. Please upload a clearer PNG of your logo.",
      detail: { blockiness: Math.round(blockiness * 100) / 100 },
    });
  }

  if (opaqueRatio < 0.02) {
    reasons.push({
      code: "mostly_empty",
      severity: "reject",
      message:
        "Almost no artwork was found. Upload a logo with a clear subject on a plain or transparent background.",
      detail: { opaqueRatio: Math.round(opaqueRatio * 1000) / 1000 },
    });
  } else if (opaqueRatio < 0.05) {
    reasons.push({
      code: "sparse_subject",
      severity: "warning",
      message: "The subject fills only a small part of the image. Crop tighter if you can.",
      detail: { opaqueRatio: Math.round(opaqueRatio * 1000) / 1000 },
    });
  }

  if (aspect > 8) {
    reasons.push({
      code: "extreme_aspect",
      severity: "reject",
      message:
        "This image is extremely wide or tall and won’t fit a keychain well. Crop to a more compact logo.",
      detail: { aspectRatio: Math.round(aspect * 10) / 10 },
    });
  } else if (aspect > 4.5) {
    reasons.push({
      code: "wide_aspect",
      severity: "warning",
      message:
        "Very wide/tall art may need a large keychain or simplified layout.",
      detail: { aspectRatio: Math.round(aspect * 10) / 10 },
    });
  }

  // Photos/gradients: too many color buckets, or a smooth ramp with fewer buckets
  if (uniqueColorsApprox > 120 || looksLikePhotoOrGradient(rgba, width, height)) {
    reasons.push({
      code: "photo_like",
      severity: "reject",
      message:
        "This looks like a photo or gradient, not a flat logo. Upload a simple logo with a few solid colors.",
      detail: { uniqueColorsApprox },
    });
  } else if (uniqueColorsApprox > 48) {
    reasons.push({
      code: "many_colors",
      severity: "warning",
      message:
        "Many colors detected — we’ll simplify to max 4 colors. Flat logo art converts best.",
      detail: { uniqueColorsApprox },
    });
  } else if (uniqueColorsApprox < 2 && opaqueRatio > 0.05) {
    reasons.push({
      code: "too_few_colors",
      severity: "warning",
      message:
        "Artwork is nearly a single flat color. That’s printable, but details may be limited.",
      detail: { uniqueColorsApprox },
    });
  }

  if (contrast < 18 && opaqueRatio > 0.05) {
    reasons.push({
      code: "low_contrast",
      severity: "reject",
      message:
        "Subject doesn’t contrast enough with the background. Use a clear cutout or stronger colors.",
      detail: { contrastVsBg: Math.round(contrast) },
    });
  } else if (contrast < 35) {
    reasons.push({
      code: "moderate_contrast",
      severity: "warning",
      message: "Contrast is modest — a cleaner cutout will help background removal.",
      detail: { contrastVsBg: Math.round(contrast) },
    });
  }

  if (background.ambiguous) {
    reasons.push({
      code: "background_ambiguous",
      severity: "warning",
      message:
        background.reasons[0] ??
        "Background removal is uncertain. Review the foreground mask after upload.",
      detail: {
        keptRatio:
          Math.round(
            (background.opaqueAfter / Math.max(1, background.opaqueBefore)) * 100,
          ) / 100,
      },
    });
  }

  if (strokeMm < minStrokeMm * 0.55 && opaque > 100) {
    reasons.push({
      code: "strokes_too_thin",
      severity: "reject",
      message: `Some lines look thinner than the ${minStrokeMm} mm nozzle minimum at print size and will not survive printing. Use bolder strokes or a larger keychain.`,
      detail: {
        estimatedMinStrokeMm: Math.round(strokeMm * 100) / 100,
        manufacturingToleranceMm: MANUFACTURING_TOLERANCE_MM,
      },
    });
  } else if (strokeMm < minStrokeMm && opaque > 100) {
    reasons.push({
      code: "strokes_thin",
      severity: "warning",
      message: `Fine strokes (~${strokeMm.toFixed(2)} mm) are under the ${minStrokeMm} mm nozzle minimum — we'll thicken them on convert, but bolder art prints cleaner.`,
      detail: {
        estimatedMinStrokeMm: Math.round(strokeMm * 100) / 100,
        manufacturingToleranceMm: MANUFACTURING_TOLERANCE_MM,
      },
    });
  }

  // Narrow gap heuristic: very thin transparent corridors between opaque runs.
  const gapMm = estimateMinGapMm(rgba, width, height, targetWidthMm);
  if (gapMm < minStrokeMm && gapMm > 0 && opaque > 100) {
    reasons.push({
      code: "gaps_narrow",
      severity: "warning",
      message: `Some gaps look narrower than ~${minStrokeMm} mm and may fuse when printed. We'll merge the tightest gaps on convert.`,
      detail: {
        estimatedMinGapMm: Math.round(gapMm * 100) / 100,
        manufacturingToleranceMm: MANUFACTURING_TOLERANCE_MM,
      },
    });
  }

  if (edgeWidthPx > 5.5 && lapVar < 50) {
    reasons.push({
      code: "soft_edges",
      severity: "warning",
      message: "Edges look soft or anti-aliased. A crisp PNG outline converts better.",
      detail: { edgeWidthPx: Math.round(edgeWidthPx * 10) / 10 },
    });
  }

  // Heuristic watermark-like: small high-contrast text block in a corner
  // (cheap proxy — not OCR). Soft warning only.
  const cornerOpaque = (() => {
    const cw = Math.floor(width * 0.22);
    const ch = Math.floor(height * 0.18);
    let o = 0;
    let t = 0;
    for (let y = 0; y < ch; y++) {
      for (let x = width - cw; x < width; x++) {
        t++;
        if ((rgba[(y * width + x) * 4 + 3] ?? 0) >= 128) o++;
      }
    }
    return t ? o / t : 0;
  })();
  if (cornerOpaque > 0.08 && cornerOpaque < 0.35 && uniqueColorsApprox > 20) {
    reasons.push({
      code: "possible_watermark",
      severity: "warning",
      message:
        "A small mark in the corner might be a watermark. Remove watermarks before uploading.",
      detail: { cornerOpaqueRatio: Math.round(cornerOpaque * 100) / 100 },
    });
  }

  // White-on-white and other uncertain cutouts fail contrast/blur checks
  // because the field has almost no edges. Let those uploads through so
  // the customer can review the foreground mask.
  if (background.ambiguous) {
    const reviewable = new Set(["low_contrast", "too_blurry"]);
    for (const reason of reasons) {
      if (reason.severity === "reject" && reviewable.has(reason.code)) {
        reason.severity = "warning";
      }
    }
  }

  let score = 100;
  for (const r of reasons) {
    if (r.severity === "reject") score -= 28;
    else if (r.severity === "warning") score -= 10;
    else score -= 2;
  }
  score = Math.max(0, Math.min(100, score));

  const hasReject = reasons.some((r) => r.severity === "reject");
  const hasWarn = reasons.some((r) => r.severity === "warning");
  const outcome: QualityOutcome = hasReject
    ? "reject"
    : hasWarn
      ? "accept_with_warning"
      : "accept";

  return {
    outcome,
    score,
    reasons,
    metrics: {
      width,
      height,
      shortSidePx: shortSide,
      aspectRatio: Math.round(aspect * 100) / 100,
      opaqueRatio: Math.round(opaqueRatio * 1000) / 1000,
      uniqueColorsApprox,
      laplacianVariance: Math.round(lapVar * 10) / 10,
      blockiness: Math.round(blockiness * 100) / 100,
      edgeWidthPx: Math.round(edgeWidthPx * 10) / 10,
      contrastVsBg: Math.round(contrast * 10) / 10,
      estimatedMinStrokeMm: Math.round(strokeMm * 100) / 100,
    },
  };
}
