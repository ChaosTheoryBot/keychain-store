import { describe, expect, it } from "vitest";
import {
  applyDiscount,
  formatUsd,
  quotePrice,
  selectTier,
} from "@/lib/pricing/engine";
import type { PricingDiscountRow, PricingTierRow } from "@/lib/pricing/types";

const PRODUCT = "11111111-1111-1111-1111-111111111111";

const tiers: PricingTierRow[] = [
  {
    id: "t1",
    product_id: PRODUCT,
    name: "Single",
    min_qty: 1,
    max_qty: 1,
    unit_price_cents: 1499,
    nfc_surcharge_cents: 500,
    complexity_surcharge_cents: 0,
    sort_order: 1,
    is_active: true,
  },
  {
    id: "t2",
    product_id: PRODUCT,
    name: "Small pack",
    min_qty: 2,
    max_qty: 4,
    unit_price_cents: 1399,
    nfc_surcharge_cents: 500,
    complexity_surcharge_cents: 0,
    sort_order: 2,
    is_active: true,
  },
  {
    id: "t3",
    product_id: PRODUCT,
    name: "Medium pack",
    min_qty: 5,
    max_qty: 9,
    unit_price_cents: 1299,
    nfc_surcharge_cents: 450,
    complexity_surcharge_cents: 0,
    sort_order: 3,
    is_active: true,
  },
  {
    id: "t4",
    product_id: PRODUCT,
    name: "Large pack",
    min_qty: 10,
    max_qty: 24,
    unit_price_cents: 1199,
    nfc_surcharge_cents: 400,
    complexity_surcharge_cents: 0,
    sort_order: 4,
    is_active: true,
  },
  {
    id: "t5",
    product_id: PRODUCT,
    name: "Bulk",
    min_qty: 25,
    max_qty: null,
    unit_price_cents: 1099,
    nfc_surcharge_cents: 350,
    complexity_surcharge_cents: 0,
    sort_order: 5,
    is_active: true,
  },
];

describe("pricing engine (DB-tier driven)", () => {
  it("selects quantity tiers 1 / 2-4 / 5-9 / 10-24 / 25+", () => {
    expect(selectTier(tiers, PRODUCT, 1)?.name).toBe("Single");
    expect(selectTier(tiers, PRODUCT, 3)?.name).toBe("Small pack");
    expect(selectTier(tiers, PRODUCT, 7)?.name).toBe("Medium pack");
    expect(selectTier(tiers, PRODUCT, 15)?.name).toBe("Large pack");
    expect(selectTier(tiers, PRODUCT, 40)?.name).toBe("Bulk");
  });

  it("quotes single from $14.99 without surcharges", () => {
    const result = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 1,
      nfcEnabled: false,
      complexity: false,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.quote.unitPriceCents).toBe(1499);
      expect(result.quote.totalCents).toBe(1499);
      expect(formatUsd(result.quote.totalCents)).toBe("$14.99");
      expect(result.quote.complexitySurchargeCents).toBe(0);
    }
  });

  it("adds Embedded NFC $3.99 only — multicolor has no complexity fee", () => {
    const result = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 2,
      nfcEnabled: true,
      // Even if a caller passed complexity, seeded surcharge is $0.
      complexity: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      // Owner lock: NFC is $3.99 even if tier rows still say 500.
      expect(result.quote.nfcSurchargeCents).toBe(399);
      expect(result.quote.totalCents).toBe((1399 + 399) * 2);
      expect(result.quote.complexitySurchargeCents).toBe(0);
      expect(result.quote.meetsMinOrder).toBe(true);
    }
  });

  it("applies admin percent discount from DB rows", () => {
    const discounts: PricingDiscountRow[] = [
      {
        id: "d1",
        product_id: PRODUCT,
        code: "SAVE10",
        name: "Ten percent",
        percent_off: 10,
        amount_off_cents: null,
        is_active: true,
        starts_at: null,
        ends_at: null,
      },
    ];
    const result = quotePrice(
      tiers,
      {
        productId: PRODUCT,
        quantity: 1,
        nfcEnabled: false,
        complexity: false,
        discountCode: "save10",
      },
      discounts,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.quote.discountCents).toBe(150);
      expect(result.quote.totalCents).toBe(1349);
    }
  });

  it("applyDiscount caps at subtotal", () => {
    const { discountCents } = applyDiscount(1000, {
      id: "d",
      product_id: null,
      code: "BIG",
      name: "Big",
      percent_off: null,
      amount_off_cents: 5000,
      is_active: true,
      starts_at: null,
      ends_at: null,
    });
    expect(discountCents).toBe(1000);
  });

  it("rejects invalid quantity", () => {
    const result = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 0,
      nfcEnabled: false,
      complexity: false,
    });
    expect(result.ok).toBe(false);
  });
});
