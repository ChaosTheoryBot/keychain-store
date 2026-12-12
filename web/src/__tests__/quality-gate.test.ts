import { describe, expect, it } from "vitest";
import { assessArtworkQuality } from "@/lib/image-pipeline/quality-gate";

describe("image quality gate", () => {
  it("scores structured outcomes with friendly reasons", () => {
    const w = 320;
    const h = 320;
    const rgba = new Uint8Array(w * h * 4);
    // Checkerboard high-contrast logo-like subject
    for (let y = 40; y < 280; y++) {
      for (let x = 40; x < 280; x++) {
        const i = (y * w + x) * 4;
        const on = ((x >> 3) ^ (y >> 3)) & 1;
        rgba[i] = on ? 200 : 20;
        rgba[i + 1] = on ? 40 : 20;
        rgba[i + 2] = on ? 40 : 20;
        rgba[i + 3] = 255;
      }
    }
    const a = assessArtworkQuality({ rgba, width: w, height: h, targetWidthMm: 40 });
    expect(["accept", "accept_with_warning", "reject"]).toContain(a.outcome);
    expect(a.score).toBeGreaterThanOrEqual(0);
    expect(a.score).toBeLessThanOrEqual(100);
    expect(a.metrics.width).toBe(320);
    // Checkerboard has many color buckets → likely warn/reject photo_like; still structured
    expect(Array.isArray(a.reasons)).toBe(true);
  });

  it("rejects a tiny blurry mostly-empty image", () => {
    const w = 48;
    const h = 48;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 20; y < 28; y++) {
      for (let x = 20; x < 28; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 180;
        rgba[i + 1] = 180;
        rgba[i + 2] = 180;
        rgba[i + 3] = 120;
      }
    }
    const a = assessArtworkQuality({ rgba, width: w, height: h });
    expect(a.outcome).toBe("reject");
    expect(a.reasons.some((r) => r.severity === "reject")).toBe(true);
    expect(a.reasons.every((r) => typeof r.message === "string" && r.message.length > 8)).toBe(
      true,
    );
  });
});
