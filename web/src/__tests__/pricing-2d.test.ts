import { describe, expect, it } from "vitest";
import {
  CUSTOM_QUOTE_MIN_QTY,
  NFC_SURCHARGE_CENTS,
  catalogTierRows,
  quotePrice,
} from "@/lib/pricing/engine";
import { DEFAULT_PRODUCT_ID } from "@/config/product";

const PRODUCT = DEFAULT_PRODUCT_ID;
const tiers = catalogTierRows(PRODUCT);

describe("2D pivot pricing", () => {
  it("uses Shock quantity tiers", () => {
    const q1 = quotePrice(tiers, { productId: PRODUCT, quantity: 1, nfcEnabled: false, complexity: false });
    expect(q1.ok && q1.quote.unitPriceCents).toBe(1499);
    const q2 = quotePrice(tiers, { productId: PRODUCT, quantity: 2, nfcEnabled: false, complexity: false });
    expect(q2.ok && q2.quote.unitPriceCents).toBe(999);
    const q5 = quotePrice(tiers, { productId: PRODUCT, quantity: 5, nfcEnabled: false, complexity: false });
    expect(q5.ok && q5.quote.unitPriceCents).toBe(799);
    const q10 = quotePrice(tiers, { productId: PRODUCT, quantity: 10, nfcEnabled: false, complexity: false });
    expect(q10.ok && q10.quote.unitPriceCents).toBe(599);
    const q20 = quotePrice(tiers, { productId: PRODUCT, quantity: 20, nfcEnabled: false, complexity: false });
    expect(q20.ok && q20.quote.unitPriceCents).toBe(499);
    const q50 = quotePrice(tiers, { productId: PRODUCT, quantity: 50, nfcEnabled: false, complexity: false });
    expect(q50.ok && q50.quote.unitPriceCents).toBe(449);
    const q100 = quotePrice(tiers, { productId: PRODUCT, quantity: 100, nfcEnabled: false, complexity: false });
    expect(q100.ok && q100.quote.unitPriceCents).toBe(399);
  });

  it("applies flat $2 NFC regardless of tier column", () => {
    const q = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 1,
      nfcEnabled: true,
      complexity: false,
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote.nfcSurchargeCents).toBe(NFC_SURCHARGE_CENTS);
    expect(q.quote.totalCents).toBe(1499 + 200);
  });

  it("requires custom quote at 250+", () => {
    const q = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: CUSTOM_QUOTE_MIN_QTY,
      nfcEnabled: false,
      complexity: false,
    });
    expect(q.ok).toBe(false);
    if (q.ok) return;
    expect(q.code).toBe("custom_quote_required");
  });

  it("falls back to built-in 2D tiers when DB tiers empty", () => {
    const q = quotePrice([], {
      productId: PRODUCT,
      quantity: 3,
      nfcEnabled: false,
      complexity: false,
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote.unitPriceCents).toBe(999);
  });

  it("ignores stale DB unit prices for the store product", () => {
    const stale = [
      {
        ...tiers[0]!,
        min_qty: 1,
        max_qty: 4,
        unit_price_cents: 1499,
        nfc_surcharge_cents: 300,
      },
    ];
    const q = quotePrice(stale, {
      productId: PRODUCT,
      quantity: 2,
      nfcEnabled: true,
      complexity: false,
    });
    expect(q.ok && q.quote.unitPriceCents).toBe(999);
    expect(q.ok && q.quote.totalCents).toBe(2 * (999 + 200));
  });
});
