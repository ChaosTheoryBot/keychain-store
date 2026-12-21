import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  composeStudioInstructions,
  customerShapeToEditor,
  hasLogoOrWords,
  resolveCustomerLoopSide,
  resolveStoreColor,
  studioLogoKey,
  studioDesignInputsChanged,
  studioLogoOrWordsChanged,
} from "@/lib/studio/customer-flow";
import { fitRgbaToMaxEdge } from "@/lib/image-pipeline/fit-rgba";
import { buildMaskReviewPayload } from "@/lib/studio/logo-artwork";
import { readStudioJson } from "@/lib/studio/read-json";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { analyzeBackgroundRemoval } from "@/lib/image-pipeline/background-mask";

describe("customer studio settings flow", () => {
  it("turns settings into the first AI instructions without a free prompt", () => {
    const instructions = composeStudioInstructions({
      hasLogo: true,
      words: "Go Team",
      shape: "rounded",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      wordColorName: "White",
      wordColorHex: "#F5F5F0",
    });
    expect(instructions).toMatch(/uploaded logo/i);
    expect(instructions).toMatch(/whole uploaded file is the logo/i);
    expect(instructions).toContain('Include these additional words exactly: "Go Team"');
    expect(instructions).toMatch(/rounded rectangle/i);
    expect(instructions).toContain("Navy #1B2A4A");
    expect(instructions).toContain("White #F5F5F0");
    expect(instructions).toMatch(/Do not add a separate border/i);
    expect(instructions).toMatch(/hanging loop/i);
    expect(instructions).toContain("Loop side: top");
    expect(instructions).toMatch(/about 6 mm across/i);
    expect(instructions).toMatch(/Do not let the border shrink the hole/i);
    expect(instructions).not.toMatch(/Loop diameter/i);
    expect(instructions).toMatch(/at most 4 colors/i);
    expect(instructions).not.toMatch(/Describe the keychain/i);
  });

  it("keeps words that are already in an uploaded logo when no extra words are typed", () => {
    const instructions = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "contour",
      backgroundName: "Black",
      backgroundHex: "#1A1A1A",
    });
    expect(instructions).toMatch(/whole uploaded file is the logo/i);
    expect(instructions).toMatch(/Keep every word, letter, and graphic/i);
    expect(instructions).toMatch(/small accent areas such as window panes/i);
    expect(instructions).toMatch(/Do not replace it with the plate or body color/i);
    expect(instructions).toMatch(/keep every word that is already in the uploaded logo/i);
    expect(instructions).not.toMatch(/Do not add lettering/i);
  });

  it("puts the chosen loop side in the AI instructions and leaves diameter to the owner", () => {
    const instructions = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "contour",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      loopSide: "left",
      borderEnabled: true,
      borderName: "White",
      borderHex: "#F5F5F0",
      designColors: ["#1B2A4A", "#F5F5F0"],
    });
    expect(instructions).toContain("Loop side: left");
    expect(instructions).toMatch(/about 6 mm across/i);
    expect(instructions).toMatch(/Keep the hole the same size/i);
    expect(instructions).not.toMatch(/Loop diameter/i);
    expect(instructions).toContain("Add a border in White #F5F5F0");
    expect(instructions).toContain("Use only these design colors: #1B2A4A, #F5F5F0");
    expect(instructions).toMatch(/must include one integrated hanging loop/i);
    expect(resolveCustomerLoopSide("right")).toBe("right");
    expect(resolveCustomerLoopSide("top_left")).toBe("top_left");
    expect(resolveCustomerLoopSide("bottom_right")).toBe("bottom_right");
    expect(resolveCustomerLoopSide("corner")).toBe("top_right");
    expect(resolveCustomerLoopSide("diagonal")).toBe("top");

    const corner = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "rounded",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      loopSide: "bottom_left",
    });
    expect(corner).toContain("Loop side: bottom_left");
    expect(corner).toMatch(/bottom-left corner/i);
    expect(corner).toMatch(/must include one integrated hanging loop/i);
    expect(corner).not.toMatch(/Loop diameter/i);
  });

  it("allows words without a logo, and blocks a blank keychain", () => {
    expect(hasLogoOrWords(false, "")).toBe(false);
    expect(hasLogoOrWords(false, "   ")).toBe(false);
    expect(hasLogoOrWords(true, "")).toBe(true);
    expect(hasLogoOrWords(false, "Ace")).toBe(true);
    expect(hasLogoOrWords(true, "Ace")).toBe(true);

    const instructions = composeStudioInstructions({
      hasLogo: false,
      words: "Ace",
      shape: "corner",
      backgroundName: "Black",
      backgroundHex: "#1A1A1A",
      wordColorName: "White",
      wordColorHex: "#F5F5F0",
    });
    expect(instructions).toMatch(/No logo was uploaded/i);
    expect(instructions).toContain('Include these additional words exactly: "Ace"');
    expect(instructions).toMatch(/sharp corners/i);
    expect(instructions).not.toMatch(/square plate/i);
    expect(instructions).toMatch(/sized to the requested words/i);

    const client = readFileSync(
      join(__dirname, "../components/studio/studio-client.tsx"),
      "utf8",
    );
    expect(client).toMatch(/disabled=\{busy \|\| !signedIn \|\| !canGenerate\}/);
    expect(client).toMatch(/Add a logo, words, or both to generate/);
    expect(client).toMatch(
      /<textarea[\s\S]*placeholder="Add words if you want them on the keychain"/,
    );
    expect(client).toMatch(/rows=\{6\}/);
    expect(client).toMatch(/min-h-40/);
    expect(client).toMatch(/Remove logo/);
    expect(client).toMatch(/logoInputRef\.current\.value = ""/);
    expect(client).toMatch(/setLogoFile\(null\)/);
    expect(client).toMatch(/Loop side/);
    expect(client).toMatch(/CUSTOMER_LOOP_SIDE_OPTIONS/);
    expect(client).not.toMatch(/Loop diameter/);
    expect(client).toMatch(/form\.set\("loopSide", loopSide\)/);
    expect(client).not.toMatch(/loopDiameterMm, String\(loopDiameterMm\)/);
    expect(client).toMatch(/Border/);
    expect(client).toMatch(/form\.set\("borderEnabled"/);
    expect(client).toMatch(/NFC tag/);
    expect(client).toMatch(/form\.set\("nfcEnabled"/);
    expect(client).toMatch(/LogoColorPreview/);
    expect(client).toMatch(/more than 4 colors/);
    expect(client).toMatch(/!overColorLimit/);
    expect(client).toMatch(/recolorLogoElement/);
    expect(client).toMatch(/onUndoLogoColor/);
    expect(client).toMatch(/canUndo=\{logoColorHistory\.length > 0\}/);

    const preview = readFileSync(
      join(__dirname, "../components/studio/logo-color-preview.tsx"),
      "utf8",
    );
    expect(preview).toMatch(/Undo color/);
    expect(preview).toMatch(/Zoom in/);
    expect(preview).toMatch(/Zoom out/);
    expect(preview).toMatch(/logoPreviewPixelFromClick/);
    expect(preview).toMatch(/Selected element is highlighted/);

    const route = readFileSync(
      join(__dirname, "../app/api/studio/generate/route.ts"),
      "utf8",
    );
    expect(route).toMatch(/logo_or_words_required/);
    expect(route).toMatch(/hasLogoOrWords/);
  });

  it("offers generate again when the logo or words change after a result", () => {
    const firstLogo = studioLogoKey({
      name: "logo.png",
      size: 1200,
      lastModified: 10,
    });
    const nextLogo = studioLogoKey({
      name: "other.png",
      size: 1400,
      lastModified: 11,
    });
    const generated = { logoKey: firstLogo, words: "Ace" };

    expect(
      studioLogoOrWordsChanged(generated, { logoKey: firstLogo, words: "Ace" }),
    ).toBe(false);
    expect(
      studioLogoOrWordsChanged(generated, { logoKey: nextLogo, words: "Ace" }),
    ).toBe(true);
    expect(
      studioLogoOrWordsChanged(generated, { logoKey: firstLogo, words: "Go" }),
    ).toBe(true);
    expect(
      studioLogoOrWordsChanged(
        { logoKey: "", words: "" },
        { logoKey: firstLogo, words: "" },
      ),
    ).toBe(true);
    expect(
      studioLogoOrWordsChanged(
        { logoKey: firstLogo, words: "" },
        { logoKey: firstLogo, words: "New words" },
      ),
    ).toBe(true);

    const client = readFileSync(
      join(__dirname, "../components/studio/studio-client.tsx"),
      "utf8",
    );
    expect(client).toMatch(/Generate again/);
    expect(client).toMatch(/canGenerateAgain/);
    expect(client).toMatch(/studioDesignInputsChanged/);
  });

  it("offers generate again after any design setting changes", () => {
    const generated = {
      logoKey: "logo.png:1200:10:0",
      words: "Ace",
      shape: "contour",
      loopSide: "top",
      backgroundColor: "#1A1A1A",
      wordColor: "#F5F5F0",
      borderEnabled: false,
      borderColor: "#F5F5F0",
    };
    expect(studioDesignInputsChanged(generated, generated)).toBe(false);
    expect(
      studioDesignInputsChanged(generated, { ...generated, shape: "rounded" }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, { ...generated, loopSide: "left" }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, {
        ...generated,
        backgroundColor: "#F5F5F0",
      }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, {
        ...generated,
        borderEnabled: true,
      }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, {
        ...generated,
        logoKey: "logo.png:1200:10:1",
      }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, { ...generated, words: "Go" }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, {
        ...generated,
        wordColor: "#1B2A4A",
      }),
    ).toBe(true);
    expect(
      studioDesignInputsChanged(generated, {
        ...generated,
        borderColor: "#1B2A4A",
      }),
    ).toBe(true);

    const client = readFileSync(
      join(__dirname, "../components/studio/studio-client.tsx"),
      "utf8",
    );
    expect(client).toMatch(/onGenerate\(false\)/);
    expect(client).toMatch(/setBorderEnabled\(true\)/);
    expect(client).toMatch(/setWordColor\(filament.colorHex\)/);
  });

  it("appends change requests only after generation", () => {
    const instructions = composeStudioInstructions({
      hasLogo: false,
      words: "Ace",
      shape: "contour",
      backgroundName: "White",
      backgroundHex: "#F5F5F0",
      wordColorName: "Red",
      wordColorHex: "#DC2626",
      changes: "make the letters bigger",
    });
    expect(instructions).toContain(
      "Customer changes after the last generation: make the letters bigger",
    );
  });

  it("maps customer shapes onto plate settings", () => {
    expect(customerShapeToEditor("corner")).toEqual({
      shapeStyle: "square",
      cornerRoundness: 0,
      plateShape: "shape",
    });
    expect(customerShapeToEditor("rounded").shapeStyle).toBe("rounded_rectangle");
    expect(customerShapeToEditor("contour").plateShape).toBe("contour");
  });

  it("sizes a corner plate from the uploaded logo instead of forcing a square", () => {
    const instructions = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "corner",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      logoWidthPx: 320,
      logoHeightPx: 80,
    });
    expect(instructions).toMatch(/sharp corners/i);
    expect(instructions).toMatch(/sized to the uploaded logo's width, height, and proportions/i);
    expect(instructions).toContain("320 by 80 pixels");
    expect(instructions).toMatch(/wide logo needs a wide plate/i);
    expect(instructions).toMatch(/Do not make the plate square unless the logo itself is square/i);
    expect(instructions).not.toMatch(/square plate/i);

    const rounded = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "rounded",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      logoWidthPx: 320,
      logoHeightPx: 80,
    });
    expect(rounded).toMatch(/rounded rectangle plate/i);
    expect(rounded).not.toMatch(/square plate/i);

    const contour = composeStudioInstructions({
      hasLogo: true,
      words: "",
      shape: "contour",
      backgroundName: "Navy",
      backgroundHex: "#1B2A4A",
      logoWidthPx: 320,
      logoHeightPx: 80,
    });
    expect(contour).toMatch(/contour plate that follows the subject outline/i);
    expect(contour).not.toMatch(/square plate/i);
  });

  it("snaps an unlisted background onto a store color", () => {
    const snapped = resolveStoreColor("#00FF00", DEFAULT_FILAMENT_INVENTORY);
    expect(
      DEFAULT_FILAMENT_INVENTORY.some(
        (f) => f.colorHex.toUpperCase() === snapped.hex,
      ),
    ).toBe(true);
    expect(snapped.hex).not.toBe("#00FF00");
  });
});

describe("background cutout warning copy", () => {
  it("explains mixed corner colors in plain language", () => {
    const width = 64;
    const height = 64;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const corner = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
        rgba[i] = corner && x < width / 2 ? 20 : 240;
        rgba[i + 1] = corner && y < height / 2 ? 20 : 240;
        rgba[i + 2] = 240;
        rgba[i + 3] = 255;
      }
    }
    const analysis = analyzeBackgroundRemoval(rgba, width, height);
    expect(analysis.reasons.join(" ")).toMatch(
      /corners of this image are different colors/i,
    );
    expect(analysis.reasons.join(" ")).not.toMatch(/Corner colors disagree/i);
  });
});

describe("studio generate memory guards", () => {
  it("downscales oversized rasters before pipeline work", () => {
    const width = 2000;
    const height = 1000;
    const rgba = new Uint8Array(width * height * 4);
    const fitted = fitRgbaToMaxEdge(rgba, width, height, 1280);
    expect(fitted.width).toBe(1280);
    expect(fitted.height).toBe(640);
  });

  it("does not encode mask review images unless review is required", () => {
    const width = 32;
    const height = 32;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const edge = i < width || i >= width * (height - 1);
      rgba[i * 4] = edge ? 255 : 20;
      rgba[i * 4 + 1] = edge ? 255 : 20;
      rgba[i * 4 + 2] = edge ? 255 : 20;
      rgba[i * 4 + 3] = 255;
    }
    const payload = buildMaskReviewPayload({ rgba, width, height });
    if (!payload.required) {
      expect(payload.originalDataUrl).toBeNull();
      expect(payload.overlayDataUrl).toBeNull();
      expect(payload.maskDataUrl).toBeNull();
    }
  });

  it("turns a non-JSON worker error into a readable generate message", async () => {
    const res = new Response("Worker exceeded memory limit.", { status: 503 });
    const data = await readStudioJson(res);
    expect(String(data.error)).toMatch(/memory/i);
  });
});
