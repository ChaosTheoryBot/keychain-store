import { describe, expect, it } from "vitest";
import {
  buildEmptyStatePlate,
  holeIsIntegrated,
  type LoopSide,
} from "@/lib/preview/plate-geometry";
import { demoNeutralSilhouette } from "@/lib/preview/silhouette";

const LOOP_SIDES: LoopSide[] = [
  "top",
  "left",
  "right",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
];

describe("empty-state plate with integrated ring", () => {
  it("contour empty state keeps the ring attached for every loop side", () => {
    for (const side of LOOP_SIDES) {
      const plate = buildEmptyStatePlate({
        mode: "contour",
        loopSide: side,
        sizeMm: 48,
      });
      const check = holeIsIntegrated(plate, 2.4);
      expect(check.holeInside, `contour/${side} hole inside`).toBe(true);
      expect(check.ok, `contour/${side} wall=${check.wallMm}`).toBe(true);
      expect(plate.exterior.length).toBeGreaterThan(12);
      // Hole must not float above the plate AABB without overlapping body
      expect(Math.abs(plate.hole.y)).toBeLessThan(plate.heightMm / 2 + 8);
      expect(Math.abs(plate.hole.x)).toBeLessThan(plate.widthMm / 2 + 8);
    }
  });

  it("square (roundness 0) empty state keeps the ring attached for every loop side", () => {
    for (const side of LOOP_SIDES) {
      const plate = buildEmptyStatePlate({
        mode: "shape",
        roundness: 0,
        loopSide: side,
        widthMm: 48,
        heightMm: 48,
      });
      expect(plate.cornerRadiusMm).toBe(0);
      const check = holeIsIntegrated(plate, 2.4);
      expect(check.holeInside, `square/${side}`).toBe(true);
      expect(check.ok, `square/${side} wall=${check.wallMm}`).toBe(true);
    }
  });

  it("circle (roundness 1 on square plate) empty state keeps the ring attached", () => {
    for (const side of LOOP_SIDES) {
      const plate = buildEmptyStatePlate({
        mode: "shape",
        roundness: 1,
        loopSide: side,
        widthMm: 48,
        heightMm: 48,
      });
      expect(plate.cornerRadiusMm).toBeCloseTo(24, 0);
      const check = holeIsIntegrated(plate, 2.4);
      expect(check.holeInside, `circle/${side}`).toBe(true);
      expect(check.ok, `circle/${side} wall=${check.wallMm}`).toBe(true);
    }
  });

  it("demoNeutralSilhouette no longer places a floating hole", () => {
    const demo = demoNeutralSilhouette(60, { mode: "contour", loopSide: "top" });
    const check = holeIsIntegrated(demo, 2.4);
    expect(check.holeInside).toBe(true);
    expect(check.ok).toBe(true);
    // Old bug: hole.y ≈ 0.88 * halfSize outside the squircle body
    expect(demo.hole.y).toBeLessThan(demo.heightMm / 2);
  });

  it("places each corner loop on the chosen corner instead of an edge", () => {
    const top = buildEmptyStatePlate({
      mode: "shape",
      roundness: 0,
      loopSide: "top",
      widthMm: 48,
      heightMm: 48,
    });
    const topRight = buildEmptyStatePlate({
      mode: "shape",
      roundness: 0,
      loopSide: "top_right",
      widthMm: 48,
      heightMm: 48,
    });
    const topLeft = buildEmptyStatePlate({
      mode: "shape",
      roundness: 0,
      loopSide: "top_left",
      widthMm: 48,
      heightMm: 48,
    });
    const bottomLeft = buildEmptyStatePlate({
      mode: "shape",
      roundness: 0,
      loopSide: "bottom_left",
      widthMm: 48,
      heightMm: 48,
    });
    const bottomRight = buildEmptyStatePlate({
      mode: "shape",
      roundness: 0,
      loopSide: "bottom_right",
      widthMm: 48,
      heightMm: 48,
    });
    expect(topRight.loopSide).toBe("top_right");
    expect(topRight.hole.x).toBeGreaterThan(top.hole.x + 4);
    expect(topRight.hole.y).toBeGreaterThan(0);
    expect(topLeft.hole.x).toBeLessThan(top.hole.x - 4);
    expect(topLeft.hole.y).toBeGreaterThan(0);
    expect(bottomLeft.hole.x).toBeLessThan(0);
    expect(bottomLeft.hole.y).toBeLessThan(0);
    expect(bottomRight.hole.x).toBeGreaterThan(0);
    expect(bottomRight.hole.y).toBeLessThan(0);
    expect(holeIsIntegrated(topRight, 2.4).ok).toBe(true);
    expect(holeIsIntegrated(topLeft, 2.4).ok).toBe(true);
    expect(holeIsIntegrated(bottomLeft, 2.4).ok).toBe(true);
    expect(holeIsIntegrated(bottomRight, 2.4).ok).toBe(true);
  });
});
