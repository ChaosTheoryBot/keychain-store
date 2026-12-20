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

  it("lets white-on-white uploads through for foreground mask review", () => {
    const w = 320;
    const h = 320;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
      rgba[o + 3] = 255;
    }
    const a = assessArtworkQuality({
      rgba,
      width: w,
      height: h,
      targetWidthMm: 40,
    });
    expect(a.outcome).not.toBe("reject");
    expect(a.reasons.some((r) => r.code === "background_ambiguous")).toBe(true);
    expect(
      a.reasons.some(
        (r) =>
          (r.code === "low_contrast" || r.code === "too_blurry") &&
          r.severity === "reject",
      ),
    ).toBe(false);
  });

  it("does not reject a thick transparent logo as a hairline stroke", () => {
    const w = 320;
    const h = 320;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 40; y < 280; y++) {
      for (let x = 40; x < 280; x++) {
        const o = (y * w + x) * 4;
        rgba[o] = 12;
        rgba[o + 1] = 160;
        rgba[o + 2] = 72;
        rgba[o + 3] = 255;
      }
    }
    const a = assessArtworkQuality({
      rgba,
      width: w,
      height: h,
      targetWidthMm: 40,
    });
    expect(a.reasons.some((r) => r.code === "strokes_too_thin")).toBe(false);
    expect(a.outcome).not.toBe("reject");
  });

  it("measures contrast of a navy logo against an opaque white background", () => {
    const w = 320;
    const h = 320;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
      rgba[o + 3] = 255;
    }
    for (let y = 80; y < 240; y++) {
      for (let x = 80; x < 240; x++) {
        const o = (y * w + x) * 4;
        rgba[o] = 18;
        rgba[o + 1] = 42;
        rgba[o + 2] = 92;
      }
    }
    const a = assessArtworkQuality({
      rgba,
      width: w,
      height: h,
      targetWidthMm: 40,
    });
    expect(a.reasons.some((r) => r.code === "low_contrast" && r.severity === "reject")).toBe(
      false,
    );
    expect(a.outcome).not.toBe("reject");
    expect(a.metrics.contrastVsBg).toBeGreaterThan(40);
  });
});
