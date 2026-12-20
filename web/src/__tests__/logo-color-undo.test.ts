import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  pushLogoColorHistory,
  snapshotLogoColors,
  undoLogoColorHistory,
} from "@/lib/studio/logo-color-history";
import {
  analyzeLogoElements,
  recolorLogoElement,
} from "@/lib/studio/logo-colors";
import {
  clampLogoPreviewZoom,
  logoPreviewPixelFromClick,
} from "@/lib/studio/logo-preview-hit";

function paintLogo() {
  const width = 20;
  const height = 10;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const left = x < 10;
      rgba[o] = left ? 220 : 20;
      rgba[o + 1] = left ? 20 : 40;
      rgba[o + 2] = left ? 20 : 200;
      rgba[o + 3] = 255;
    }
  }
  return { rgba, width, height };
}

describe("logo color undo", () => {
  it("restores the previous assignment and can step back through earlier ones", () => {
    const { rgba, width, height } = paintLogo();
    const original = analyzeLogoElements(rgba, width, height);
    expect(original.elements.length).toBeGreaterThanOrEqual(2);
    const first = original.elements[0]!;
    const second = original.elements[1]!;

    let currentRgba = rgba;
    let current = original;
    let history: ReturnType<typeof snapshotLogoColors>[] = [];

    history = pushLogoColorHistory(
      history,
      snapshotLogoColors(currentRgba, current),
    );
    currentRgba = recolorLogoElement(
      currentRgba,
      current.labels,
      first.id,
      "#DC2626",
    );
    current = analyzeLogoElements(currentRgba, width, height);

    history = pushLogoColorHistory(
      history,
      snapshotLogoColors(currentRgba, current),
    );
    currentRgba = recolorLogoElement(
      currentRgba,
      current.labels,
      current.elements.find((element) => element.hex === second.hex)?.id ??
        second.id,
      "#7C3AED",
    );
    current = analyzeLogoElements(currentRgba, width, height);
    expect(current.elements.some((element) => element.hex === "#7C3AED")).toBe(
      true,
    );

    const firstUndo = undoLogoColorHistory(history);
    expect(firstUndo.restored).not.toBeNull();
    history = firstUndo.history;
    currentRgba = firstUndo.restored!.rgba;
    current = firstUndo.restored!.analysis;
    expect(current.elements.some((element) => element.hex === "#DC2626")).toBe(
      true,
    );
    expect(current.elements.some((element) => element.hex === "#7C3AED")).toBe(
      false,
    );

    const secondUndo = undoLogoColorHistory(history);
    history = secondUndo.history;
    currentRgba = secondUndo.restored!.rgba;
    current = secondUndo.restored!.analysis;
    expect(Array.from(currentRgba)).toEqual(Array.from(rgba));
    expect(history).toHaveLength(0);

    const emptyUndo = undoLogoColorHistory(history);
    expect(emptyUndo.restored).toBeNull();
    expect(emptyUndo.history).toEqual([]);
  });

  it("keeps Baymont words as whole elements after a recolor that can be undone", () => {
    const png = PNG.sync.read(
      readFileSync(join(__dirname, "fixtures/logos/baymont-input.png")),
    );
    const rgba = Uint8Array.from(png.data);
    const analysis = analyzeLogoElements(rgba, png.width, png.height);
    const words = analysis.elements.filter((element) => element.hex === "#000000");
    expect(words).toHaveLength(2);
    const history = pushLogoColorHistory(
      [],
      snapshotLogoColors(rgba, analysis),
    );
    const recolored = recolorLogoElement(
      rgba,
      analysis.labels,
      words[0]!.id,
      "#1B2A4A",
    );
    const next = analyzeLogoElements(recolored, png.width, png.height);
    expect(
      next.elements.filter((element) => element.hex === "#000000"),
    ).toHaveLength(1);
    const undone = undoLogoColorHistory(history);
    expect(
      undone.restored!.analysis.elements.filter(
        (element) => element.hex === "#000000",
      ),
    ).toHaveLength(2);
  });
});

describe("logo preview zoom hit testing", () => {
  it("maps clicks on a zoomed, letterboxed canvas back to the same pixel", () => {
    const width = 100;
    const height = 50;
    const fitted = logoPreviewPixelFromClick({
      clientX: 60,
      clientY: 40,
      rect: { left: 10, top: 10, width: 100, height: 80 },
      width,
      height,
    });
    expect(fitted).toEqual({ x: 50, y: 15 });

    const zoomed = logoPreviewPixelFromClick({
      clientX: 10 + 200,
      clientY: 20 + 100,
      rect: { left: 10, top: 20, width: 400, height: 200 },
      width,
      height,
    });
    expect(zoomed).toEqual({ x: 50, y: 25 });
  });

  it("clamps zoom between fit and 4x", () => {
    expect(clampLogoPreviewZoom(0)).toBe(1);
    expect(clampLogoPreviewZoom(2)).toBe(2);
    expect(clampLogoPreviewZoom(9)).toBe(4);
  });
});
