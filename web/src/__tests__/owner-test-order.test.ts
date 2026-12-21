import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { quoteCart, quoteCartLine } from "@/lib/cart/quote-lines";
import type { CartLine } from "@/lib/cart/types";
import {
  OWNER_TEST_ORDER_CENTS,
  applyOwnerTestQuote,
  isOwnerTestCheckout,
  ownerTestLineTotals,
} from "@/lib/pricing/owner-test-order";
import { quotePrice } from "@/lib/pricing/engine";
import type { PricingTierRow } from "@/lib/pricing/types";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { FALLBACK_2D_TIERS, NFC_SURCHARGE_CENTS } from "@/config/pricing-2d";

const SRC = join(__dirname, "..");

function line(partial: Partial<CartLine> & { id: string; quantity: number }): CartLine {
  return {
    designId: "11111111-1111-1111-1111-111111111101",
    previewUrl: null,
    nfcEnabled: false,
    nfcUrl: "",
    notes: "",
    shape: "contour",
    cornerRoundness: 0.35,
    holePlacement: "top",
    addedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

function fallbackTiers(): PricingTierRow[] {
  return FALLBACK_2D_TIERS.map((t) => ({
    id: t.id,
    product_id: DEFAULT_PRODUCT_ID,
    name: t.name,
    min_qty: t.min_qty,
    max_qty: t.max_qty,
    unit_price_cents: t.unit_price_cents,
    nfc_surcharge_cents: NFC_SURCHARGE_CENTS,
    complexity_surcharge_cents: 0,
    sort_order: t.sort_order,
    is_active: true,
  }));
}

describe("owner test checkout identity", () => {
  it("uses the same owner role check as the rest of the app", () => {
    expect(isOwnerTestCheckout("owner")).toBe(true);
    expect(isOwnerTestCheckout("customer")).toBe(false);
    expect(isOwnerTestCheckout(null)).toBe(false);
    expect(isOwnerTestCheckout(undefined)).toBe(false);
  });

  it("prices every owner order at $0.50, including extra lines", () => {
    expect(OWNER_TEST_ORDER_CENTS).toBe(50);
    expect(ownerTestLineTotals(1)).toEqual([50]);
    expect(ownerTestLineTotals(3)).toEqual([50, 0, 0]);
  });
});

describe("customer catalog prices stay unchanged", () => {
  it("keeps a one-keychain customer total at $14.99", () => {
    const quoted = quotePrice(fallbackTiers(), {
      productId: DEFAULT_PRODUCT_ID,
      quantity: 1,
      nfcEnabled: false,
      complexity: false,
    });
    expect(quoted.ok && quoted.quote.totalCents).toBe(1499);

    const cartLine = quoteCartLine({ quantity: 1, nfcEnabled: false });
    expect(cartLine.ok && !cartLine.needsQuote && cartLine.lineTotalCents).toBe(
      1499,
    );

    const cart = quoteCart([line({ id: "a", quantity: 1 })]);
    expect(cart.subtotalCents).toBe(1499);
  });

  it("does not apply owner pricing unless the owner flag is set", () => {
    const cart = quoteCart([
      line({ id: "a", quantity: 1, nfcEnabled: true }),
      line({
        id: "b",
        designId: "11111111-1111-1111-1111-111111111102",
        quantity: 3,
      }),
    ]);
    expect(cart.subtotalCents).toBe(1499 + NFC_SURCHARGE_CENTS + 3 * 999);
  });
});

describe("owner cart display", () => {
  it("shows $0.50 for one owner keychain, including NFC", () => {
    const plain = quoteCartLine(
      { quantity: 1, nfcEnabled: false },
      { ownerTest: true },
    );
    const nfc = quoteCartLine(
      { quantity: 1, nfcEnabled: true },
      { ownerTest: true },
    );
    expect(plain.ok && !plain.needsQuote && plain.lineTotalCents).toBe(50);
    expect(nfc.ok && !nfc.needsQuote && nfc.lineTotalCents).toBe(50);
  });

  it("keeps a multi-line owner cart at $0.50", () => {
    const cart = quoteCart(
      [
        line({ id: "a", quantity: 2, nfcEnabled: true }),
        line({ id: "b", quantity: 5 }),
      ],
      { ownerTest: true },
    );
    expect(cart.checkoutOk).toBe(true);
    expect(cart.subtotalCents).toBe(50);
    expect(
      cart.lines.map((row) =>
        row.quote.ok && !row.quote.needsQuote ? row.quote.lineTotalCents : null,
      ),
    ).toEqual([50, 0]);
  });
});

describe("owner checkout rewrite", () => {
  it("rewrites a catalog quote without changing quantity", () => {
    const quoted = quotePrice(fallbackTiers(), {
      productId: DEFAULT_PRODUCT_ID,
      quantity: 1,
      nfcEnabled: true,
      complexity: false,
    });
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    const rewritten = applyOwnerTestQuote(quoted.quote, 50);
    expect(rewritten.quantity).toBe(1);
    expect(rewritten.totalCents).toBe(50);
    expect(rewritten.nfcSurchargeCents).toBe(0);
    expect(quoted.quote.totalCents).toBe(1499 + NFC_SURCHARGE_CENTS);
  });

  it("applies owner pricing on the server from session role, not the client", () => {
    const source = readFileSync(
      join(SRC, "lib/checkout/create-session.ts"),
      "utf8",
    );
    expect(source).toMatch(/isOwnerTestCheckout\(opts\.user\?\.role\)/);
    expect(source).toMatch(/applyOwnerTestQuote/);
    expect(source).toMatch(/automatic_tax: \{ enabled: !ownerTest \}/);
    expect(source).toMatch(/amount: ownerTest \? 0 : opt\.amountCents/);
    expect(source).not.toMatch(/input\.ownerTest/);
    expect(source).not.toMatch(/body\.owner/);
  });
});
