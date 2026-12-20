/**
 * Spec §11 checks before a generated plate is shown to the customer.
 * Artwork preservation and structural failures are blocking.
 */

import { PNG } from "pngjs";
import { PRINT_LIMITS } from "@/config/print-defaults";
import { alphaBounds, subjectBounds } from "@/lib/preview/contour-margin";
import type { Point2 } from "@/lib/preview/plate-geometry";
import { runDeterministicContourChecks } from "@/lib/studio/ai-contour/checks";

export type DesignQualityResult = {
  ok: boolean;
  issues: string[];
  warnings: string[];
  score: number;
};

export function runDesignQualityChecks(opts: {
  png: Buffer;
  exterior: Point2[];
  hole: { x: number; y: number; radiusMm: number };
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  widthMm: number;
  heightMm: number;
  artCenter?: Point2;
  artHalfW?: number;
  artHalfH?: number;
  marginMm?: number;
  configuredSizeMm?: number;
}): DesignQualityResult {
  const issues: string[] = [];
  const warnings: string[] = [];
  const det = runDeterministicContourChecks(opts);
  for (const issue of det.issues) {
    if (
      /disconnected|hole is not inside|transparency is missing|clipped|outside the plate|empty/i.test(
        issue,
      )
    ) {
      issues.push(issue);
    } else {
      warnings.push(issue);
    }
  }

  const decoded = PNG.sync.read(opts.png);
  const { width, height, data } = decoded;

  const corners = [
    0,
    width - 1,
    (height - 1) * width,
    (height - 1) * width + (width - 1),
  ];
  if (corners.some((i) => (data[i * 4 + 3] ?? 0) > 16)) {
    issues.push("Exterior background is not transparent.");
  }

  const holeOpen = holeCenterIsOpen(
    data,
    width,
    height,
    opts.hole,
    opts.widthMm,
    opts.heightMm,
  );
  if (!holeOpen) {
    issues.push("Keyring hole is not open.");
  }

  const bounds = subjectBounds(opts.logoRgba, opts.logoWidth, opts.logoHeight);
  const logoAspect = bounds.w / Math.max(bounds.h, 1);
  const artW = (opts.artHalfW ?? 1) * 2;
  const artH = (opts.artHalfH ?? 1) * 2;
  const artAspect = artW / Math.max(artH, 1e-6);
  if (Math.abs(logoAspect - artAspect) / Math.max(logoAspect, 1e-6) > 0.08) {
    issues.push("Original logo appears stretched.");
  }

  const preservation = compareForegroundPixels({
    logoRgba: opts.logoRgba,
    logoWidth: opts.logoWidth,
    logoHeight: opts.logoHeight,
    plate: data,
    plateWidth: width,
    plateHeight: height,
    widthMm: opts.widthMm,
    heightMm: opts.heightMm,
    artCenter: opts.artCenter ?? { x: 0, y: 0 },
    artHalfW: opts.artHalfW ?? opts.widthMm * 0.35,
    artHalfH: opts.artHalfH ?? opts.heightMm * 0.35,
  });
  if (preservation.recolored) {
    issues.push("Original logo pixels were recolored.");
  }
  if (preservation.missing) {
    issues.push("Original foreground elements disappeared.");
  }

  // Configured size is the overall keychain size, including the keyring loop.
  if (opts.configuredSizeMm) {
    const overall = Math.max(opts.widthMm, opts.heightMm);
    if (
      overall > opts.configuredSizeMm + 0.75 ||
      overall < opts.configuredSizeMm - 1.5
    ) {
      issues.push("Final dimensions do not match the configured physical size.");
    }
  }
  if (
    opts.widthMm < PRINT_LIMITS.minWidthMm * 0.4 ||
    opts.heightMm < 8
  ) {
    warnings.push("Plate dimensions look unusually small.");
  }

  const alpha = alphaBounds(opts.logoRgba, opts.logoWidth, opts.logoHeight);
  if (alpha.w < 2 || alpha.h < 2) {
    issues.push("No original foreground remains to composite.");
  }

  const unique = new Set<string>();
  for (const issue of issues) unique.add(issue);
  const blocking = [...unique];
  return {
    ok: blocking.length === 0,
    issues: blocking,
    warnings,
    score: det.score,
  };
}

function holeCenterIsOpen(
  data: Buffer | Uint8Array,
  width: number,
  height: number,
  hole: { x: number; y: number; radiusMm: number },
  widthMm: number,
  heightMm: number,
): boolean {
  const pad = 2;
  const scale =
    Math.max(width, height) /
    Math.max(widthMm + pad * 2, heightMm + pad * 2);
  const px = Math.round((hole.x + widthMm / 2 + pad) * scale);
  const py = Math.round((heightMm / 2 + pad - hole.y) * scale);
  if (px < 1 || py < 1 || px >= width - 1 || py >= height - 1) return false;
  let clear = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const a = data[((py + dy) * width + (px + dx)) * 4 + 3] ?? 0;
      if (a < 32) clear++;
    }
  }
  return clear >= 5;
}

function compareForegroundPixels(opts: {
  logoRgba: Uint8Array;
  logoWidth: number;
  logoHeight: number;
  plate: Buffer | Uint8Array;
  plateWidth: number;
  plateHeight: number;
  widthMm: number;
  heightMm: number;
  artCenter: Point2;
  artHalfW: number;
  artHalfH: number;
}): { recolored: boolean; missing: boolean } {
  const bounds = alphaBounds(opts.logoRgba, opts.logoWidth, opts.logoHeight);
  const pad = 2;
  const scale =
    Math.max(opts.plateWidth, opts.plateHeight) /
    Math.max(opts.widthMm + pad * 2, opts.heightMm + pad * 2);
  let samples = 0;
  let matched = 0;
  let missing = 0;
  const step = Math.max(1, Math.floor(Math.min(bounds.w, bounds.h) / 48));
  for (let y = bounds.minY; y <= bounds.maxY; y += step) {
    for (let x = bounds.minX; x <= bounds.maxX; x += step) {
      const o = (y * opts.logoWidth + x) * 4;
      if ((opts.logoRgba[o + 3] ?? 0) < 200) continue;
      samples++;
      const u = (x - bounds.minX) / Math.max(bounds.w - 1, 1);
      const v = (y - bounds.minY) / Math.max(bounds.h - 1, 1);
      const mmX = opts.artCenter.x - opts.artHalfW + u * opts.artHalfW * 2;
      const mmY = opts.artCenter.y + opts.artHalfH - v * opts.artHalfH * 2;
      const px = Math.round((mmX + opts.widthMm / 2 + pad) * scale);
      const py = Math.round((opts.heightMm / 2 + pad - mmY) * scale);
      if (px < 0 || py < 0 || px >= opts.plateWidth || py >= opts.plateHeight) {
        missing++;
        continue;
      }
      const p = (py * opts.plateWidth + px) * 4;
      if ((opts.plate[p + 3] ?? 0) < 180) {
        missing++;
        continue;
      }
      const dr = Math.abs((opts.plate[p] ?? 0) - (opts.logoRgba[o] ?? 0));
      const dg = Math.abs((opts.plate[p + 1] ?? 0) - (opts.logoRgba[o + 1] ?? 0));
      const db = Math.abs((opts.plate[p + 2] ?? 0) - (opts.logoRgba[o + 2] ?? 0));
      if (dr + dg + db <= 12) matched++;
    }
  }
  if (samples < 8) return { recolored: false, missing: false };
  return {
    recolored: matched / samples < 0.82,
    missing: missing / samples > 0.18,
  };
}
