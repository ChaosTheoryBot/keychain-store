import { describe, expect, it } from "vitest";
import {
  configurationInputSchema,
  validateConfiguration,
  validateNfcUrl,
  type ConfigurationInput,
} from "@/lib/checkout/configuration";
import { FALLBACK_CONSTRAINTS } from "@/config/product";
import { DEFAULT_PRODUCT_ID } from "@/config/product";

function base(overrides: Partial<ConfigurationInput> = {}): ConfigurationInput {
  return {
    productId: DEFAULT_PRODUCT_ID,
    font: "Outfit",
    palette: [{ hex: "#F5F5F0", filamentName: "White" }],
    size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
    shape: "rounded_rect",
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
    text: "",
    notes: "",
    ...overrides,
  };
}

describe("configuration validation", () => {
  it("parses the seeded catalog product id (Postgres uuid, not only RFC)", () => {
    expect(() => configurationInputSchema.parse(base())).not.toThrow();
  });

  it("accepts a supported configuration and snapshots it", () => {
    const result = validateConfiguration(base(), FALLBACK_CONSTRAINTS);
    expect(result.ok).toBe(true);
    expect(result.snapshot.shape).toBe("rounded_rect");
    expect(result.snapshot.quantity).toBe(1);
  });

  it("accepts left/top/right ring positions for every owner shape", () => {
    for (const shape of ["custom_contour", "circle", "square", "rectangle"]) {
      for (const holePlacement of ["left_side", "top_center", "right_side"]) {
        const result = validateConfiguration(
          base({ shape, holePlacement }),
          FALLBACK_CONSTRAINTS,
        );
        expect(result.ok).toBe(true);
      }
    }
  });

  it("stores finish and region overrides on the order snapshot", () => {
    for (const finish of ["flat", "embossed", "deep_embossed"] as const) {
      const result = validateConfiguration(
        base({
          finish,
          regionOverrides: { "#1A1A1A": true, "#F5F5F0": false },
        }),
        FALLBACK_CONSTRAINTS,
      );
      expect(result.ok).toBe(true);
      expect(result.snapshot.finish).toBe(finish);
      expect(result.snapshot.artworkHeightMm).toBe(
        finish === "flat" ? 0 : finish === "deep_embossed" ? 1.0 : 0.6,
      );
      expect(result.snapshot.regionOverrides).toEqual({
        "#1A1A1A": true,
        "#F5F5F0": false,
      });
    }
  });

  it("defaults finish to embossed when omitted", () => {
    const parsed = configurationInputSchema.parse(base());
    expect(parsed.finish).toBe("embossed");
  });

  it("blocks unknown hole placement", () => {
    const result = validateConfiguration(
      base({ shape: "circle", holePlacement: "bottom_center" }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "hole_placement_unsupported")).toBe(
      true,
    );
  });

  it("blocks too many colors", () => {
    const result = validateConfiguration(
      base({
        palette: [
          { hex: "#1A1A1A", filamentName: "Black" },
          { hex: "#F5F5F0", filamentName: "White" },
          { hex: "#1B2A4A", filamentName: "Navy" },
          { hex: "#2563EB", filamentName: "Blue" },
          { hex: "#DC2626", filamentName: "Red" },
        ],
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "too_many_colors")).toBe(true);
  });

  it("rejects colors outside the owner filament inventory", () => {
    const result = validateConfiguration(
      base({
        palette: [{ hex: "#00FF00", filamentName: "Neon Green" }],
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(
      result.issues.some((i) => i.code === "filament_not_in_inventory"),
    ).toBe(true);
  });

  it("requires HTTPS NFC URL when enabled", () => {
    expect(validateNfcUrl("http://insecure.example")?.code).toBe("nfc_url_invalid");
    expect(validateNfcUrl("https://ok.example/path")).toBeNull();

    const result = validateConfiguration(
      base({
        nfc: {
          enabled: true,
          targetUrl: "not-a-url",
          mountType: "embedded",
          contentType: "website",
          destinationMode: "same",
          destinations: [],
        },
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code.startsWith("nfc_url"))).toBe(true);
  });

  it("never adds multicolor complexity surcharge from palette length", () => {
    const result = validateConfiguration(
      base({
        palette: [
          { hex: "#1A1A1A", filamentName: "Black" },
          { hex: "#F5F5F0", filamentName: "White" },
          { hex: "#DC2626", filamentName: "Red" },
          { hex: "#2563EB", filamentName: "Blue" },
        ],
        size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(true);
    expect(result.complexity).toBe(false);
  });
});
