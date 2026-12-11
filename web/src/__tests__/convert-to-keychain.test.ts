import { describe, expect, it } from "vitest";
import { convertApprovedImageToKeychain } from "@/lib/studio/convert-to-keychain";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { validateConfiguration } from "@/lib/checkout/configuration";
import { DEFAULT_PRODUCT_ID, FALLBACK_CONSTRAINTS } from "@/config/product";

function paintSubject(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const onEdge = x < 4 || y < 4 || x >= w - 4 || y >= h - 4;
      if (onEdge) {
        rgba[i] = 250;
        rgba[i + 1] = 250;
        rgba[i + 2] = 250;
        rgba[i + 3] = 255;
        continue;
      }
      const band = Math.floor((x / w) * 6);
      // Colors near owner inventory (red/blue/yellow/purple/navy/gray).
      const palette = [
        [220, 38, 38],
        [37, 99, 235],
        [234, 179, 8],
        [124, 58, 237],
        [27, 42, 74],
        [107, 114, 128],
      ];
      const c = palette[band % palette.length]!;
      rgba[i] = c[0]!;
      rgba[i + 1] = c[1]!;
      rgba[i + 2] = c[2]!;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe("automatic image-to-keychain conversion", () => {
  it("reduces to AMS hard limit of 4 total colors and sets print defaults", () => {
    const rgba = paintSubject(64, 64);
    const result = convertApprovedImageToKeychain({
      rgba,
      width: 64,
      height: 64,
      maxColors: 99, // must clamp
      inventory: DEFAULT_FILAMENT_INVENTORY,
    });
    expect(result.colors.length).toBeLessThanOrEqual(AMS_MAX_FILAMENT_COLORS);
    expect(result.maxColors).toBeLessThanOrEqual(AMS_MAX_FILAMENT_COLORS);
    expect(result.backgroundRemoved).toBe(true);
    expect(result.print.shape).toBe("silhouette");
    expect(result.snapshot.maxColors).toBe(AMS_MAX_FILAMENT_COLORS);
    expect(result.png.byteLength).toBeGreaterThan(0);
    // Every mapped color must be an owner inventory filament.
    for (const c of result.colors) {
      expect(c.filamentId).toBeTruthy();
      expect(DEFAULT_FILAMENT_INVENTORY.some((f) => f.id === c.filamentId)).toBe(
        true,
      );
    }
  });

  it("honors keep-background when removeBackground is false", () => {
    const rgba = paintSubject(32, 32);
    const kept = prepareManufacturableArtwork({
      rgba,
      width: 32,
      height: 32,
      maxColors: 4,
      removeBackground: false,
    });
    expect(kept.backgroundRemoved).toBe(false);
  });

  it("rejects configure palettes above the AMS hard limit of 4", () => {
    const result = validateConfiguration(
      {
        productId: DEFAULT_PRODUCT_ID,
        font: "Outfit",
        palette: [
          { hex: "#1A1A1A", filamentName: "Black" },
          { hex: "#F5F5F0", filamentName: "White" },
          { hex: "#1B2A4A", filamentName: "Navy" },
          { hex: "#2563EB", filamentName: "Blue" },
          { hex: "#DC2626", filamentName: "Red" },
        ],
        size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
        shape: "silhouette",
        holePlacement: "top_center",
        quantity: 1,
        nfc: {
          enabled: false,
          targetUrl: null,
          mountType: "none",
          contentType: "website",
          destinationMode: "same",
          destinations: [],
        },
        text: "MAX",
        notes: "",
      },
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "too_many_colors")).toBe(true);
    expect(
      result.issues.find((i) => i.code === "too_many_colors")?.message,
    ).toMatch(/base, border, artwork, and text/i);
  });
});
