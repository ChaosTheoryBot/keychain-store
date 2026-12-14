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
    name: "1–4",
    min_qty: 1,
    max_qty: 4,
    unit_price_cents: 1499,
    nfc_surcharge_cents: 300,
    complexity_surcharge_cents: 0,
    sort_order: 1,
    is_active: true,
  },
  {
    id: "t2",
    product_id: PRODUCT,
    name: "5–9",
    min_qty: 5,
    max_qty: 9,
    unit_price_cents: 1299,
    nfc_surcharge_cents: 300,
    complexity_surcharge_cents: 0,
    sort_order: 2,
    is_active: true,
  },
  {
    id: "t3",
    product_id: PRODUCT,
    name: "10–24",
    min_qty: 10,
    max_qty: 24,
    unit_price_cents: 999,
    nfc_surcharge_cents: 300,
    complexity_surcharge_cents: 0,
    sort_order: 3,
    is_active: true,
  },
  {
    id: "t4",
    product_id: PRODUCT,
    name: "25–49",
    min_qty: 25,
    max_qty: 49,
    unit_price_cents: 799,
    nfc_surcharge_cents: 300,
    complexity_surcharge_cents: 0,
    sort_order: 4,
    is_active: true,
  },
  {
    id: "t5",
    product_id: PRODUCT,
    name: "50–99",
    min_qty: 50,
    max_qty: 99,
    unit_price_cents: 649,
    nfc_surcharge_cents: 300,
    complexity_surcharge_cents: 0,
    sort_order: 5,
    is_active: true,
  },
];

describe("pricing engine (2D tiers)", () => {
  it("selects quantity tiers", () => {
    expect(selectTier(tiers, PRODUCT, 1)?.name).toBe("1–4");
    expect(selectTier(tiers, PRODUCT, 3)?.name).toBe("1–4");
    expect(selectTier(tiers, PRODUCT, 7)?.name).toBe("5–9");
    expect(selectTier(tiers, PRODUCT, 15)?.name).toBe("10–24");
    expect(selectTier(tiers, PRODUCT, 40)?.name).toBe("25–49");
    expect(selectTier(tiers, PRODUCT, 80)?.name).toBe("50–99");
  });

  it("quotes with flat NFC", () => {
    const q = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 2,
      nfcEnabled: true,
      complexity: false,
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote.nfcSurchargeCents).toBe(300);
    expect(q.quote.totalCents).toBe((1499 + 300) * 2);
  });

  it("formats usd", () => {
    expect(formatUsd(1499)).toBe("$14.99");
  });

  it("applies percent discount", () => {
    const discounts: PricingDiscountRow[] = [
      {
        id: "d1",
        product_id: PRODUCT,
        code: "SAVE10",
        name: "Save 10",
        percent_off: 10,
        amount_off_cents: null,
        is_active: true,
        starts_at: null,
        ends_at: null,
      },
    ];
    const q = quotePrice(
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
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote.discountCents).toBe(150);
    expect(applyDiscount(1000, discounts[0]!).discountCents).toBe(100);
  });
});
