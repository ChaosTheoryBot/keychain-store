import { describe, expect, it } from "vitest";
import {
  configurationInputSchema,
  stripPersonalizationFields,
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
    shape: "shape",
    holePlacement: "top",
    cornerRoundness: 0.35,
    quantity: 1,
    nfc: { enabled: false, targetUrl: null, mountType: "none" },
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
    expect(result.snapshot.shape).toBe("shape");
    expect(result.snapshot.cornerRoundness).toBe(0.35);
    expect(result.snapshot.quantity).toBe(1);
    expect(result.snapshot.nozzleMm).toBe(0.2);
  });

  it("rejects any nozzle other than 0.2 mm", () => {
    const result = validateConfiguration(
      base({ nozzleMm: 0.4 }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "nozzle_unsupported")).toBe(
      true,
    );
  });

  it("accepts Army Green as a store color", () => {
    const result = validateConfiguration(
      base({
        palette: [{ hex: "#4B5320", filamentName: "Army Green" }],
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(true);
  });

  it("accepts the 75 mm spec size even when catalog constraints still say 60 mm", () => {
    const stale = {
      ...FALLBACK_CONSTRAINTS,
      max_width_mm: 60,
      max_height_mm: 60,
    };
    const ok = validateConfiguration(
      base({ size: { widthMm: 75, heightMm: 75, thicknessMm: 4 } }),
      stale,
    );
    expect(ok.ok).toBe(true);

    const tooBig = validateConfiguration(
      base({ size: { widthMm: 76, heightMm: 40, thicknessMm: 4 } }),
      stale,
    );
    expect(tooBig.ok).toBe(false);
    expect(tooBig.issues.some((i) => i.code === "width_out_of_range")).toBe(true);
  });

  it("accepts loop sides for shape/contour and persists corner roundness", () => {
    const result = validateConfiguration(
      base({
        shape: "shape",
        holePlacement: "left",
        cornerRoundness: 0.8,
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(true);
    expect(result.snapshot.holePlacement).toBe("left");
    expect(result.snapshot.cornerRoundness).toBe(0.8);

    const corner = validateConfiguration(
      base({ shape: "contour", holePlacement: "bottom_left" }),
      {
        ...FALLBACK_CONSTRAINTS,
        allowed_hole_placements: {
          contour: ["top", "left", "right", "bottom"],
          shape: ["top", "left", "right", "bottom"],
        },
      },
    );
    expect(corner.ok).toBe(true);
    expect(corner.snapshot.holePlacement).toBe("bottom_left");

    const topRight = validateConfiguration(
      base({ shape: "shape", holePlacement: "top_right" }),
      FALLBACK_CONSTRAINTS,
    );
    expect(topRight.ok).toBe(true);
    expect(topRight.snapshot.holePlacement).toBe("top_right");
  });

  it("blocks unsupported hole placement strings", () => {
    const result = validateConfiguration(
      base({ shape: "contour", holePlacement: "diagonal" }),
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

  it("rejects a seed color that the owner removed from the live store list", () => {
    const result = validateConfiguration(
      base({
        palette: [{ hex: "#EAB308", filamentName: "Yellow" }],
      }),
      FALLBACK_CONSTRAINTS,
      [
        { colorName: "Black", colorHex: "#1A1A1A" },
        { colorName: "White", colorHex: "#F5F5F0" },
      ],
    );
    expect(result.ok).toBe(false);
    expect(
      result.issues.some((i) => i.code === "filament_not_in_inventory"),
    ).toBe(true);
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
          mountType: "surface",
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

  it("rejects name / text personalization", () => {
    const stripped = stripPersonalizationFields({
      ...base(),
      text: "Alex",
      names: ["Alex", "Sam"],
    });
    expect(stripped.ok).toBe(false);
    if (!stripped.ok) {
      expect(
        stripped.issues.some((i) => i.code === "personalization_not_supported"),
      ).toBe(true);
    }

    const validated = validateConfiguration(
      base({ text: "Alex" }),
      FALLBACK_CONSTRAINTS,
    );
    expect(validated.ok).toBe(false);
    expect(
      validated.issues.some((i) => i.code === "personalization_not_supported"),
    ).toBe(true);
  });

  it("defaults font and palette when omitted (2D cart lines)", () => {
    const parsed = configurationInputSchema.parse({
      productId: DEFAULT_PRODUCT_ID,
      size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
      shape: "contour",
      holePlacement: "top",
      quantity: 2,
      nfc: { enabled: false, targetUrl: null, mountType: "none" },
    });
    expect(parsed.font).toBe("Outfit");
    expect(parsed.palette.length).toBeGreaterThanOrEqual(1);
    expect(parsed.text).toBe("");
  });
});
