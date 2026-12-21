import { describe, expect, it } from "vitest";
import {
  applyDiscount,
  formatUsd,
  quotePrice,
  selectTier,
} from "@/lib/pricing/engine";
import { catalogTierRows } from "@/config/pricing-2d";
import type { PricingDiscountRow } from "@/lib/pricing/types";
import { DEFAULT_PRODUCT_ID } from "@/config/product";

const PRODUCT = DEFAULT_PRODUCT_ID;
const tiers = catalogTierRows(PRODUCT);

describe("pricing engine (2D tiers)", () => {
  it("selects quantity tiers", () => {
    expect(selectTier(tiers, PRODUCT, 1)?.name).toBe("1");
    expect(selectTier(tiers, PRODUCT, 3)?.name).toBe("2–4");
    expect(selectTier(tiers, PRODUCT, 7)?.name).toBe("5–9");
    expect(selectTier(tiers, PRODUCT, 15)?.name).toBe("10–19");
    expect(selectTier(tiers, PRODUCT, 40)?.name).toBe("20–49");
    expect(selectTier(tiers, PRODUCT, 80)?.name).toBe("50–99");
    expect(selectTier(tiers, PRODUCT, 120)?.name).toBe("100–249");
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
    expect(q.quote.nfcSurchargeCents).toBe(200);
    expect(q.quote.totalCents).toBe((999 + 200) * 2);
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
