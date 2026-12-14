import {
  CUSTOM_QUOTE_MIN_QTY,
  FALLBACK_2D_TIERS,
  NFC_SURCHARGE_CENTS,
  pickFallbackTier,
} from "@/config/pricing-2d";
import type {
  PricingDiscountRow,
  PricingTierRow,
  QuoteInput,
  QuoteResult,
} from "./types";

/**
 * Pure pricing engine. Prefer DB tiers; fall back to Shock 2D tiers.
 * NFC is a flat $3/keychain. Qty ≥100 requires a custom quote (no checkout).
 * Shipping is separate and not included here.
 */
export function selectTier(
  tiers: PricingTierRow[],
  productId: string,
  quantity: number,
): PricingTierRow | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;

  const matching = tiers
    .filter(
      (t) =>
        t.is_active &&
        t.product_id === productId &&
        quantity >= t.min_qty &&
        (t.max_qty === null || quantity <= t.max_qty),
    )
    .sort((a, b) => a.sort_order - b.sort_order || a.min_qty - b.min_qty);

  return matching[0] ?? null;
}

export function isDiscountActive(
  discount: PricingDiscountRow,
  now: Date = new Date(),
): boolean {
  if (!discount.is_active) return false;
  if (discount.starts_at && new Date(discount.starts_at) > now) return false;
  if (discount.ends_at && new Date(discount.ends_at) < now) return false;
  return true;
}

export function applyDiscount(
  subtotalCents: number,
  discount: PricingDiscountRow | null,
): { discountCents: number; discountName: string | null } {
  if (!discount || !isDiscountActive(discount)) {
    return { discountCents: 0, discountName: null };
  }
  let discountCents = 0;
  if (discount.percent_off != null) {
    discountCents = Math.round((subtotalCents * Number(discount.percent_off)) / 100);
  } else if (discount.amount_off_cents != null) {
    discountCents = discount.amount_off_cents;
  }
  discountCents = Math.min(Math.max(0, discountCents), subtotalCents);
  return { discountCents, discountName: discount.name };
}

export function findDiscount(
  discounts: PricingDiscountRow[],
  productId: string,
  code: string | null | undefined,
  now: Date = new Date(),
): PricingDiscountRow | null {
  if (!code?.trim()) return null;
  const normalized = code.trim().toLowerCase();
  return (
    discounts.find(
      (d) =>
        d.code?.toLowerCase() === normalized &&
        (d.product_id === null || d.product_id === productId) &&
        isDiscountActive(d, now),
    ) ?? null
  );
}

export function quotePrice(
  tiers: PricingTierRow[],
  input: QuoteInput,
  discounts: PricingDiscountRow[] = [],
  now: Date = new Date(),
): QuoteResult {
  if (!Number.isInteger(input.quantity) || input.quantity < 1) {
    return { ok: false, error: "Quantity must be a positive integer.", code: "invalid_quantity" };
  }

  if (input.quantity >= CUSTOM_QUOTE_MIN_QTY) {
    return {
      ok: false,
      error:
        "Orders of 100+ keychains need a custom quote. Submit a request — no checkout.",
      code: "custom_quote_required",
    };
  }

  let tier = selectTier(tiers, input.productId, input.quantity);
  if (!tier) {
    const fb = pickFallbackTier(input.quantity);
    if (fb) {
      tier = {
        id: fb.id,
        product_id: input.productId,
        name: fb.name,
        min_qty: fb.min_qty,
        max_qty: fb.max_qty,
        unit_price_cents: fb.unit_price_cents,
        nfc_surcharge_cents: NFC_SURCHARGE_CENTS,
        complexity_surcharge_cents: 0,
        sort_order: fb.sort_order,
        is_active: true,
      };
    }
  }
  if (!tier) {
    return {
      ok: false,
      error: "No pricing tier covers this quantity for the product.",
      code: "no_tier",
    };
  }

  // Flat NFC $3/keychain (Shock) — ignore per-tier variance.
  const nfcSurchargeCents = input.nfcEnabled ? NFC_SURCHARGE_CENTS : 0;
  const complexitySurchargeCents = 0;

  const perUnit =
    tier.unit_price_cents + nfcSurchargeCents + complexitySurchargeCents;
  const lineSubtotalCents = perUnit * input.quantity;

  const discount = findDiscount(
    discounts,
    input.productId,
    input.discountCode,
    now,
  );
  const { discountCents, discountName } = applyDiscount(lineSubtotalCents, discount);
  const totalCents = lineSubtotalCents - discountCents;

  return {
    ok: true,
    quote: {
      tierId: tier.id,
      tierName: tier.name,
      quantity: input.quantity,
      unitPriceCents: tier.unit_price_cents,
      nfcSurchargeCents,
      complexitySurchargeCents,
      lineSubtotalCents,
      discountCents,
      discountName,
      totalCents,
      currency: "usd",
    },
  };
}

/** Exported for tests / admin docs. */
export { FALLBACK_2D_TIERS, CUSTOM_QUOTE_MIN_QTY, NFC_SURCHARGE_CENTS };

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
