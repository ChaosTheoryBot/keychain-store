import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHORD_TOLERANCE_MM,
  densifyChordTolerance,
  gaussianBlurThresholdMask,
  maxChordDeviationFromCircle,
  maxStraightRunDeviation,
  prepareMaskSupersampled,
  radialSubpixelContour,
  smoothContourFromMask,
  snapCollinearRuns,
  upsampleFactor,
} from "@/lib/preview/contour-smooth";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";

/** Filled circle mask (pixel coords, y down). */
function circleMask(
  width: number,
  height: number,
  cx: number,
  cy: number,
  r: number,
): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x - cx, y - cy) <= r) mask[y * width + x] = 1;
    }
  }
  return mask;
}

function paintCircleRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  r: number,
) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x - cx, y - cy) <= r) {
        const i = (y * width + x) * 4;
        rgba[i] = 198;
        rgba[i + 1] = 40;
        rgba[i + 2] = 40;
        rgba[i + 3] = 255;
      }
    }
  }
}

describe("contour smooth / chord tolerance", () => {
  it("keeps max chord deviation under 0.05 mm on a circle badge", () => {
    const width = 512;
    const height = 512;
    const cx = 256;
    const cy = 256;
    const rPx = 200;
    const widthMm = 50;
    const mmPerPx = widthMm / width;
    const radiusMm = rPx * mmPerPx;
    const mask = circleMask(width, height, cx, cy, rPx);

    const chordTolPx = (DEFAULT_CHORD_TOLERANCE_MM * width) / widthMm;
    const ring = smoothContourFromMask(mask, width, height, chordTolPx);
    expect(ring).not.toBeNull();
    expect(ring!.length).toBeGreaterThan(64);

    // Pixel → mm, centered (Y flipped like silhouette)
    const pts = ring!.map((p) => ({
      x: p.x * mmPerPx - widthMm / 2,
      y: (height - p.y) * mmPerPx - widthMm / 2,
    }));

    const maxDev = maxChordDeviationFromCircle(pts, 0, 0, radiusMm);
    expect(maxDev).toBeLessThanOrEqual(0.05);
    // Prefer ~0.035 mm design target
    expect(maxDev).toBeLessThanOrEqual(DEFAULT_CHORD_TOLERANCE_MM + 0.015);
  });

  it("radial subpixel contour beats coarse 96-spoke flats on a circle", () => {
    const width = 256;
    const height = 256;
    const cx = 128;
    const cy = 128;
    const r = 100;
    const mask = circleMask(width, height, cx, cy, r);
    const fine = radialSubpixelContour(mask, width, height, 720);
    const coarse = radialSubpixelContour(mask, width, height, 96);
    expect(fine).not.toBeNull();
    expect(coarse).not.toBeNull();
    const fineDev = maxChordDeviationFromCircle(fine!, cx, cy, r);
    const coarseDev = maxChordDeviationFromCircle(coarse!, cx, cy, r);
    expect(fineDev).toBeLessThan(coarseDev);
    expect(fineDev).toBeLessThan(0.05); // pixels of local chord sagitta
  });

  it("densifyChordTolerance shortens long edges", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const dense = densifyChordTolerance(square, 2);
    expect(dense.length).toBeGreaterThan(square.length);
  });

  it("extractSilhouetteFromRgba circle badge stays within chord budget after mm scale", () => {
    const w = 400;
    const h = 400;
    const rgba = new Uint8ClampedArray(w * h * 4);
    paintCircleRgba(rgba, w, h, 200, 200, 160);
    const path = extractSilhouetteFromRgba(rgba, w, h, 50, 50, 5, 0, 3);
    expect(path).not.toBeNull();

    // Fit circle to exterior (centroid + mean radius)
    let sx = 0;
    let sy = 0;
    const ring =
      path!.exterior[0]!.x === path!.exterior[path!.exterior.length - 1]!.x &&
      path!.exterior[0]!.y === path!.exterior[path!.exterior.length - 1]!.y
        ? path!.exterior.slice(0, -1)
        : path!.exterior;
    for (const p of ring) {
      sx += p.x;
      sy += p.y;
    }
    const ox = sx / ring.length;
    const oy = sy / ring.length;
    let rSum = 0;
    for (const p of ring) rSum += Math.hypot(p.x - ox, p.y - oy);
    const r = rSum / ring.length;
    // Chord sagitta only (faceting), not vertex fit error from discrete mask.
    const maxDev = maxChordDeviationFromCircle(ring, ox, oy, r);
    expect(maxDev).toBeLessThanOrEqual(0.05);
    expect(ring.length).toBeGreaterThan(48);
  });

  it("supersample + blur keeps a filled disk connected and larger", () => {
    expect(upsampleFactor(200, 200)).toBeGreaterThanOrEqual(2);
    const w = 64;
    const h = 64;
    const mask = circleMask(w, h, 32, 32, 18);
    const prepared = prepareMaskSupersampled(mask, w, h, {
      targetMinPx: 180,
      maxUp: 2,
      sigma: 0.35,
    });
    expect(prepared.scale).toBeGreaterThanOrEqual(2);
    expect(prepared.width).toBe(w * prepared.scale);
    let opaque = 0;
    for (let i = 0; i < prepared.mask.length; i++) if (prepared.mask[i]) opaque++;
    expect(opaque).toBeGreaterThan(200);
    const soft = gaussianBlurThresholdMask(mask, w, h, 0.8, 0.5);
    let softOpaque = 0;
    for (let i = 0; i < soft.length; i++) if (soft[i]) softOpaque++;
    expect(softOpaque).toBeGreaterThan(100);
  });

  it("snapCollinearRuns collapses a noisy straight edge", () => {
    const noisy = [
      { x: 0, y: 0 },
      { x: 1, y: 0.02 },
      { x: 2, y: -0.01 },
      { x: 3, y: 0.015 },
      { x: 4, y: 0 },
      { x: 4, y: 3 },
      { x: 0, y: 3 },
    ];
    const snapped = snapCollinearRuns(noisy, 15, 3);
    expect(snapped.length).toBeLessThan(noisy.length);
    expect(maxStraightRunDeviation(snapped, 15)).toBeLessThan(
      maxStraightRunDeviation(noisy, 15) + 0.01,
    );
  });

  it("offset hex silhouette keeps flats nearly straight", () => {
    const w = 200;
    const h = 200;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const cx = 100;
    const cy = 100;
    const apothem = 70;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let inside = true;
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          if ((x - cx) * Math.cos(a) + (y - cy) * Math.sin(a) > apothem) {
            inside = false;
            break;
          }
        }
        if (!inside) continue;
        const i = (y * w + x) * 4;
        rgba[i] = 30;
        rgba[i + 1] = 100;
        rgba[i + 2] = 200;
        rgba[i + 3] = 255;
      }
    }
    const path = extractSilhouetteFromRgba(rgba, w, h, 40, 40, 5, 3, 3, "top");
    expect(path).not.toBeNull();
    // Exclude loop tab (top) when scoring flats
    const body = path!.exterior.filter((p) => p.y < path!.hole.y - 6);
    const sample = body.length >= 12 ? body : path!.exterior;
    const dev = maxStraightRunDeviation(sample, 20);
    expect(dev).toBeLessThan(0.55);
  });
});
