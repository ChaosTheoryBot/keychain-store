import { describe, expect, it } from "vitest";
import {
  MIN_ORDER_SUBTOTAL_CENTS,
  NFC_UPGRADE_SURCHARGE_CENTS,
  expandNamesForQuantity,
  nameSurchargePerUnitCents,
  parseNameCsv,
  parseNameListText,
} from "@/config/upgrades";
import {
  assertMinOrderSubtotal,
  quotePrice,
} from "@/lib/pricing/engine";
import type { PricingTierRow } from "@/lib/pricing/types";
import {
  validateConfiguration,
  type ConfigurationInput,
} from "@/lib/checkout/configuration";
import { DEFAULT_PRODUCT_ID, FALLBACK_CONSTRAINTS } from "@/config/product";

const PRODUCT = DEFAULT_PRODUCT_ID;

const tiers: PricingTierRow[] = [
  {
    id: "t1",
    product_id: PRODUCT,
    name: "Single",
    min_qty: 1,
    max_qty: 1,
    unit_price_cents: 1499,
    nfc_surcharge_cents: 399,
    complexity_surcharge_cents: 0,
    sort_order: 1,
    is_active: true,
  },
  {
    id: "t2",
    product_id: PRODUCT,
    name: "Small pack",
    min_qty: 2,
    max_qty: 9,
    unit_price_cents: 1399,
    nfc_surcharge_cents: 399,
    complexity_surcharge_cents: 0,
    sort_order: 2,
    is_active: true,
  },
  {
    id: "t3",
    product_id: PRODUCT,
    name: "Large pack",
    min_qty: 10,
    max_qty: 24,
    unit_price_cents: 1199,
    nfc_surcharge_cents: 399,
    complexity_surcharge_cents: 0,
    sort_order: 3,
    is_active: true,
  },
];

function base(overrides: Partial<ConfigurationInput> = {}): ConfigurationInput {
  return {
    productId: PRODUCT,
    font: "Outfit",
    palette: [{ hex: "#F5F5F0", filamentName: "White" }],
    size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
    shape: "circle",
    holePlacement: "top_center",
    quantity: 2,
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

describe("name surcharge bands", () => {
  it("matches owner quantity bands", () => {
    expect(nameSurchargePerUnitCents(1)).toBe(200);
    expect(nameSurchargePerUnitCents(9)).toBe(200);
    expect(nameSurchargePerUnitCents(10)).toBe(150);
    expect(nameSurchargePerUnitCents(24)).toBe(150);
    expect(nameSurchargePerUnitCents(25)).toBe(125);
    expect(nameSurchargePerUnitCents(50)).toBe(100);
    expect(nameSurchargePerUnitCents(100)).toBe(75);
  });

  it("parses bulk paste and CSV", () => {
    expect(parseNameListText("Ada\nBea, Cai")).toEqual(["Ada", "Bea", "Cai"]);
    expect(parseNameCsv("name\nAda\nBea")).toEqual(["Ada", "Bea"]);
  });

  it("expands same vs unique names", () => {
    expect(expandNamesForQuantity(3, "same", "Kai", [])).toEqual([
      "Kai",
      "Kai",
      "Kai",
    ]);
    expect(expandNamesForQuantity(3, "unique", "", ["A", "B"])).toEqual([
      "A",
      "B",
      "",
    ]);
  });
});

describe("quote with upgrades", () => {
  it("separates base, name, and NFC subtotals", () => {
    const result = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 2,
      nfcEnabled: true,
      namePersonalizationEnabled: true,
      complexity: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.nfcSurchargeCents).toBe(NFC_UPGRADE_SURCHARGE_CENTS);
    expect(result.quote.nameSurchargeCents).toBe(200);
    expect(result.quote.baseSubtotalCents).toBe(1399 * 2);
    expect(result.quote.nameSubtotalCents).toBe(400);
    expect(result.quote.nfcSubtotalCents).toBe(399 * 2);
    expect(result.quote.lineSubtotalCents).toBe(1399 * 2 + 400 + 798);
    expect(result.quote.meetsMinOrder).toBe(true);
  });

  it("flags qty 1 under $24.99 minimum", () => {
    const result = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 1,
      nfcEnabled: false,
      namePersonalizationEnabled: false,
      complexity: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.lineSubtotalCents).toBe(1499);
    expect(result.quote.meetsMinOrder).toBe(false);
    expect(assertMinOrderSubtotal(1499).ok).toBe(false);
    expect(assertMinOrderSubtotal(MIN_ORDER_SUBTOTAL_CENTS).ok).toBe(true);
  });
});

describe("configuration units snapshot", () => {
  it("validates unique name count vs quantity", () => {
    const bad = validateConfiguration(
      base({
        quantity: 3,
        namePersonalization: {
          enabled: true,
          mode: "unique",
          sharedName: "",
          names: ["A", "B"],
          font: "Outfit",
          textColorHex: "#1A1A1A",
          nameplateBgHex: "#F5F5F0",
        },
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => i.code === "name_count_mismatch")).toBe(true);
  });

  it("stores per-unit name + NFC destinations in snapshot", () => {
    const ok = validateConfiguration(
      base({
        quantity: 2,
        namePersonalization: {
          enabled: true,
          mode: "unique",
          sharedName: "",
          names: ["Ada", "Bea"],
          font: "Outfit",
          textColorHex: "#1A1A1A",
          nameplateBgHex: "#F5F5F0",
        },
        nfc: {
          enabled: true,
          targetUrl: null,
          mountType: "embedded",
          contentType: "website",
          destinationMode: "individual",
          destinations: [
            "https://example.com/a",
            "https://example.com/b",
          ],
        },
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(ok.ok).toBe(true);
    const units = ok.snapshot.units as Array<{
      name: string;
      nfcDestination: string | null;
    }>;
    expect(units).toHaveLength(2);
    expect(units[0]?.name).toBe("Ada");
    expect(units[1]?.nfcDestination).toBe("https://example.com/b");
  });

  it("allows blank NFC without URL", () => {
    const ok = validateConfiguration(
      base({
        nfc: {
          enabled: true,
          targetUrl: null,
          mountType: "embedded",
          contentType: "blank",
          destinationMode: "same",
          destinations: [],
        },
      }),
      FALLBACK_CONSTRAINTS,
    );
    expect(ok.ok).toBe(true);
  });
});
