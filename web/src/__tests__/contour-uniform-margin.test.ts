import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { existsSync, readFileSync } from "node:fs";
import { bakeKeychainPlatePng } from "@/lib/preview/bake-plate-png";
import {
  cropRgba,
  measureUniformLogoMargin,
  subjectBounds,
} from "@/lib/preview/contour-margin";
import { extractSilhouetteFromRgba } from "@/lib/preview/silhouette";
import { sizeArtMmForPlate } from "@/lib/preview/plate-geometry";
import {
  contourMaskPrompt,
  contourVisionUserPrompt,
} from "@/lib/studio/ai-contour/prompts";
import { runDeterministicContourChecks } from "@/lib/studio/ai-contour/checks";

const HEX =
  "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/contour-straight-right/hex-g-input.png";

function load(path: string) {
  const png = PNG.sync.read(readFileSync(path));
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
  };
}

function measureBake(rgba: Uint8Array, width: number, height: number) {
  const bounds = subjectBounds(rgba, width, height);
  const cropped = cropRgba(rgba, width, bounds);
  const art = sizeArtMmForPlate(bounds.w, bounds.h, {
    maxBodyMm: 60,
    marginMm: 3,
    roundness: 0.35,
    mode: "contour",
  });
  const sil = extractSilhouetteFromRgba(
    cropped,
    bounds.w,
    bounds.h,
    art.artWidthMm,
    art.artHeightMm,
    5,
    3,
    3,
    "top",
  );
  expect(sil).not.toBeNull();
  return measureUniformLogoMargin({
    exterior: sil!.exterior,
    hole: sil!.hole,
    logoRgba: rgba,
    logoWidth: width,
    logoHeight: height,
    artCenter: sil!.artCenter,
    artHalfW: art.artWidthMm / 2,
    artHalfH: art.artHeightMm / 2,
    marginMm: 3,
  });
}

describe("uniform Contour margins", () => {
  it("puts the uniform-margin rule in generation and vision prompts", () => {
    const gen = contourMaskPrompt("top");
    expect(gen).toMatch(/UNIFORM margin on every side/i);
    expect(gen).toMatch(/No side may be tighter/i);
    const vision = contourVisionUserPrompt({ loopSide: "top", attempt: 1 });
    expect(vision).toMatch(/UNIFORM margin around the whole design/i);
    expect(vision).toMatch(/clipped or flush/i);
  });

  it("hex G KEYS keeps a uniform inset and is not clipped on the right", () => {
    if (!existsSync(HEX)) return;
    const logo = load(HEX);
    const m = measureBake(logo.rgba, logo.width, logo.height);
    expect(m.clipped).toBe(false);
    expect(m.ok).toBe(true);
    expect(m.sides.right).toBeGreaterThan(2);
    expect(Math.abs(m.sides.left - m.sides.right)).toBeLessThan(1.2);

    const baked = bakeKeychainPlatePng({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      shape: "contour",
      holePlacement: "top",
      outSizePx: 320,
    });
    expect(baked.png.byteLength).toBeGreaterThan(100);
  }, 60_000);

  it("rejects a plate whose right side clips the artwork", () => {
    if (!existsSync(HEX)) return;
    const logo = load(HEX);
    const bounds = subjectBounds(logo.rgba, logo.width, logo.height);
    const cropped = cropRgba(logo.rgba, logo.width, bounds);
    const art = sizeArtMmForPlate(bounds.w, bounds.h, {
      maxBodyMm: 60,
      marginMm: 3,
      roundness: 0.35,
      mode: "contour",
    });
    const sil = extractSilhouetteFromRgba(
      cropped,
      bounds.w,
      bounds.h,
      art.artWidthMm,
      art.artHeightMm,
      5,
      3,
      3,
      "top",
    )!;
    // Squash the right edge inward so KEYS sits on the outline.
    const maxX = Math.max(...sil.exterior.map((p) => p.x));
    const clipped = sil.exterior.map((p) =>
      p.x > maxX - 3.2 ? { x: maxX - 3.2, y: p.y } : p,
    );
    const m = measureUniformLogoMargin({
      exterior: clipped,
      hole: sil.hole,
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      artCenter: sil.artCenter,
      artHalfW: art.artWidthMm / 2,
      artHalfH: art.artHeightMm / 2,
      marginMm: 3,
    });
    expect(m.ok).toBe(false);
    expect(m.issues.join(" ")).toMatch(/clipped|tighter|uniform/i);

    const baked = bakeKeychainPlatePng({
      rgba: logo.rgba,
      width: logo.width,
      height: logo.height,
      shape: "contour",
      holePlacement: "top",
      outSizePx: 256,
    });
    const det = runDeterministicContourChecks({
      png: baked.png,
      exterior: clipped,
      hole: sil.hole,
      logoRgba: logo.rgba,
      logoWidth: logo.width,
      logoHeight: logo.height,
      widthMm: baked.widthMm,
      heightMm: baked.heightMm,
      artCenter: sil.artCenter,
      artHalfW: art.artWidthMm / 2,
      artHalfH: art.artHeightMm / 2,
      marginMm: 3,
    });
    expect(det.ok).toBe(false);
  }, 60_000);
});
