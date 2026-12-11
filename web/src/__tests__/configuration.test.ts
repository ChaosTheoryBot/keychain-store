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
    palette: [{ hex: "#F5F5F0" }],
    size: { widthMm: 40, heightMm: 40, thicknessMm: 3 },
    shape: "rounded_rect",
    holePlacement: "top_center",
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
    expect(result.snapshot.shape).toBe("rounded_rect");
    expect(result.snapshot.quantity).toBe(1);
  });

  it("blocks unsupported hole placement for circle", () => {
    const result = validateConfiguration(
      base({ shape: "circle", holePlacement: "top_left" }),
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
          { hex: "#111111" },
          { hex: "#222222" },
          { hex: "#333333" },
          { hex: "#444444" },
          { hex: "#555555" },
        ],
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "too_many_colors")).toBe(true);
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

  it("infers complexity from palette length", () => {
    const result = validateConfiguration(
      base({
        palette: [{ hex: "#111111" }, { hex: "#222222" }, { hex: "#333333" }],
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(result.ok).toBe(true);
    expect(result.complexity).toBe(true);
  });
});
