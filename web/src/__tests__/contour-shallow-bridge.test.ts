import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  SHALLOW_CONCAVITY_DEPTH_FRAC,
  bridgeShallowConcavities,
  maxUnbridgedShallowBayDepth,
  shallowConcaveDepthLimit,
  snapCollinearRuns,
} from "@/lib/preview/contour-smooth";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";

const HEX =
  "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/contour-smooth-v2/hex-input.png";
const FIXTURES = join(__dirname, "fixtures/logos");

/** Synthetic hex ring with a right-side V notch (like a G mouth). */
function notchedHexRing(): { x: number; y: number }[] {
  // Regular hex (pixel y-down), flat-top, then dent the right side inward.
  const cx = 100;
  const cy = 100;
  const r = 60;
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  // Insert a notch on the rightmost edge (between vertices ~0 and 1 for flat-top).
  // Find the rightmost edge and push a midpoint inward.
  let best = 0;
  let bestX = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const midX = (a.x + b.x) / 2;
    if (midX > bestX) {
      bestX = midX;
      best = i;
    }
  }
  const a = pts[best]!;
  const b = pts[(best + 1) % pts.length]!;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const notch = { x: mid.x - 14, y: mid.y }; // 14px inward (~12% of ~120 span)
  const out = [
    ...pts.slice(0, best + 1),
    { x: mid.x - 2, y: mid.y - 8 },
    notch,
    { x: mid.x - 2, y: mid.y + 8 },
    ...pts.slice(best + 1),
  ];
  return out;
}

describe("shallow concavity bridging", () => {
  it("exposes SHALLOW_CONCAVITY_DEPTH_FRAC in the letter-opening band", () => {
    expect(SHALLOW_CONCAVITY_DEPTH_FRAC).toBeGreaterThanOrEqual(0.1);
    expect(SHALLOW_CONCAVITY_DEPTH_FRAC).toBeLessThanOrEqual(0.2);
  });

  it("bridges a shallow right-side notch into a straight chord", () => {
    const notched = notchedHexRing();
    const limit = shallowConcaveDepthLimit(notched);
    expect(maxUnbridgedShallowBayDepth(notched, limit)).toBeGreaterThan(5);

    let bridged = bridgeShallowConcavities(notched, limit);
    bridged = snapCollinearRuns(bridged, 12, 3);
    expect(maxUnbridgedShallowBayDepth(bridged, limit)).toBeLessThan(1);

    // Rightmost edge should be nearly vertical (small x spread).
    let maxX = -Infinity;
    for (const p of bridged) maxX = Math.max(maxX, p.x);
    const rightPts = bridged.filter((p) => p.x > maxX - 3);
    const xs = rightPts.map((p) => p.x);
    const xSpread = Math.max(...xs) - Math.min(...xs);
    expect(xSpread).toBeLessThan(2.5);
  });

  it("does not fill a deep intentional bay", () => {
    // Deep C: left-open crescent-like polygon with depth >> 14% of size.
    const deep = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: 0, y: 80 },
      { x: 70, y: 50 }, // deep inward point (~70% of width)
      { x: 0, y: 20 },
    ];
    const limit = shallowConcaveDepthLimit(deep);
    const bridged = bridgeShallowConcavities(deep, limit);
    // Deep bay must remain (still an unbridged bay above the shallow limit,
    // or the inward point still present).
    const stillHasInward = bridged.some((p) => p.x > 50 && p.y > 30 && p.y < 70);
    expect(stillHasInward).toBe(true);
  });

  it("hex G silhouette right side is straighter after Contour extract", () => {
    if (!existsSync(HEX)) return;
    const buf = readFileSync(HEX);
    const png = PNG.sync.read(buf);
    const rgba = Uint8Array.from(png.data);
    const sil = extractSilhouetteFromRgba(
      rgba,
      png.width,
      png.height,
      40,
      40,
      5,
      1.2,
      3,
      "top",
    );
    expect(sil).not.toBeNull();
    // Body without the hanging loop (loop is the highest +Y protrusion).
    const maxY = Math.max(...sil!.exterior.map((p) => p.y));
    const body = sil!.exterior.filter((p) => p.y < maxY - 5);
    let maxX = -Infinity;
    for (const p of body) maxX = Math.max(maxX, p.x);
    const rightBand = body.filter((p) => p.x > maxX - 1.2);
    expect(rightBand.length).toBeGreaterThan(2);
    const xs = rightBand.map((p) => p.x);
    const xSpread = Math.max(...xs) - Math.min(...xs);
    // Straight vertical: after bridging, right-band x spread stays tight.
    expect(xSpread).toBeLessThan(1.5);

    const bayLimit = shallowConcaveDepthLimit(sil!.exterior);
    expect(
      maxUnbridgedShallowBayDepth(sil!.exterior, bayLimit, {
        x: sil!.hole.x,
        y: sil!.hole.y,
        radius: sil!.hole.radiusMm * 4 + 6,
      }),
    ).toBeLessThan(0.5);
  }, 60_000);

  it("bakes Contour plates for fixture logos without throwing", () => {
    for (const name of [
      "baymont-input.png",
      "exxonmobil-real.png",
      "marathon-style.png",
    ]) {
      const path = join(FIXTURES, name);
      if (!existsSync(path)) continue;
      const png = PNG.sync.read(readFileSync(path));
      const baked = bakeKeychainPlatePng({
        rgba: Uint8Array.from(png.data),
        width: png.width,
        height: png.height,
        shape: "contour",
        holePlacement: "top",
        outSizePx: 256,
      });
      expect(baked.png.byteLength).toBeGreaterThan(100);
      expect(baked.shape).toBe("contour");
    }
  }, 120_000);
});
