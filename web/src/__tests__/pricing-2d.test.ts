import { describe, expect, it } from "vitest";
import {
  CUSTOM_QUOTE_MIN_QTY,
  NFC_SURCHARGE_CENTS,
  quotePrice,
} from "@/lib/pricing/engine";
import type { PricingTierRow } from "@/lib/pricing/types";

const PRODUCT = "11111111-1111-1111-1111-111111111111";

const tiers: PricingTierRow[] = [
  {
    id: "a",
    product_id: PRODUCT,
    name: "1–4",
    min_qty: 1,
    max_qty: 4,
    unit_price_cents: 1499,
    nfc_surcharge_cents: 999,
    complexity_surcharge_cents: 0,
    sort_order: 1,
    is_active: true,
  },
  {
    id: "b",
    product_id: PRODUCT,
    name: "5–9",
    min_qty: 5,
    max_qty: 9,
    unit_price_cents: 1299,
    nfc_surcharge_cents: 999,
    complexity_surcharge_cents: 0,
    sort_order: 2,
    is_active: true,
  },
  {
    id: "c",
    product_id: PRODUCT,
    name: "10–24",
    min_qty: 10,
    max_qty: 24,
    unit_price_cents: 999,
    nfc_surcharge_cents: 999,
    complexity_surcharge_cents: 0,
    sort_order: 3,
    is_active: true,
  },
  {
    id: "d",
    product_id: PRODUCT,
    name: "25–49",
    min_qty: 25,
    max_qty: 49,
    unit_price_cents: 799,
    nfc_surcharge_cents: 999,
    complexity_surcharge_cents: 0,
    sort_order: 4,
    is_active: true,
  },
  {
    id: "e",
    product_id: PRODUCT,
    name: "50–99",
    min_qty: 50,
    max_qty: 99,
    unit_price_cents: 649,
    nfc_surcharge_cents: 999,
    complexity_surcharge_cents: 0,
    sort_order: 5,
    is_active: true,
  },
];

describe("2D pivot pricing", () => {
  it("uses Shock quantity tiers", () => {
    expect(quotePrice(tiers, { productId: PRODUCT, quantity: 1, nfcEnabled: false, complexity: false }).ok).toBe(true);
    const q5 = quotePrice(tiers, { productId: PRODUCT, quantity: 5, nfcEnabled: false, complexity: false });
    expect(q5.ok && q5.quote.unitPriceCents).toBe(1299);
    const q10 = quotePrice(tiers, { productId: PRODUCT, quantity: 10, nfcEnabled: false, complexity: false });
    expect(q10.ok && q10.quote.unitPriceCents).toBe(999);
    const q25 = quotePrice(tiers, { productId: PRODUCT, quantity: 25, nfcEnabled: false, complexity: false });
    expect(q25.ok && q25.quote.unitPriceCents).toBe(799);
    const q50 = quotePrice(tiers, { productId: PRODUCT, quantity: 50, nfcEnabled: false, complexity: false });
    expect(q50.ok && q50.quote.unitPriceCents).toBe(649);
  });

  it("applies flat $3 NFC regardless of tier column", () => {
    const q = quotePrice(tiers, {
      productId: PRODUCT,
      quantity: 2,
      nfcEnabled: true,
      complexity: false,
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote.nfcSurchargeCents).toBe(NFC_SURCHARGE_CENTS);
    expect(q.quote.totalCents).toBe((1499 + 300) * 2);
  });

  it("requires custom quote at 100+", () => {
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
    expect(q.quote.unitPriceCents).toBe(1499);
  });
});
