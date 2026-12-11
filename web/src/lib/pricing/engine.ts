import {
  MIN_ORDER_SUBTOTAL_CENTS,
  NFC_UPGRADE_SURCHARGE_CENTS,
  nameSurchargePerUnitCents,
} from "@/config/upgrades";
import type {
  PricingDiscountRow,
  PricingTierRow,
  QuoteInput,
  QuoteResult,
} from "./types";

/**
 * Pure pricing engine. Call with tiers loaded from the DB — never hardcode
 * base unit prices in the frontend. Name + NFC upgrade surcharges are
 * owner-locked constants applied server-side. Shipping is separate.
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

/**
 * Resolve NFC per-unit cents. Owner lock: $3.99. Prefer constant over stale
 * tier rows so checkout stays correct even before SQL is applied.
 */
export function resolveNfcSurchargeCents(
  nfcEnabled: boolean,
  _tier?: PricingTierRow | null,
): number {
  if (!nfcEnabled) return 0;
  return NFC_UPGRADE_SURCHARGE_CENTS;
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

  const tier = selectTier(tiers, input.productId, input.quantity);
  if (!tier) {
    return {
      ok: false,
      error: "No pricing tier covers this quantity for the product.",
      code: "no_tier",
    };
  }

  const nfcSurchargeCents = resolveNfcSurchargeCents(input.nfcEnabled, tier);
  const nameSurchargeCents = input.namePersonalizationEnabled
    ? nameSurchargePerUnitCents(input.quantity)
    : 0;
  const complexitySurchargeCents = input.complexity
    ? tier.complexity_surcharge_cents
    : 0;

  const qty = input.quantity;
  const baseSubtotalCents = tier.unit_price_cents * qty;
  const nameSubtotalCents = nameSurchargeCents * qty;
  const nfcSubtotalCents = nfcSurchargeCents * qty;
  const lineSubtotalCents =
    baseSubtotalCents +
    nameSubtotalCents +
    nfcSubtotalCents +
    complexitySurchargeCents * qty;

  const effectiveUnitCents =
    tier.unit_price_cents +
    nameSurchargeCents +
    nfcSurchargeCents +
    complexitySurchargeCents;

  const meetsMinOrder = lineSubtotalCents >= MIN_ORDER_SUBTOTAL_CENTS;

  const discount = findDiscount(
    discounts,
    input.productId,
    input.discountCode,
    now,
  );
  const { discountCents, discountName } = applyDiscount(lineSubtotalCents, discount);
  const totalCents = lineSubtotalCents - discountCents;

  // Quotes always return the breakdown so the UI can show live totals.
  // Checkout must reject when meetsMinOrder is false (never trust client).
  return {
    ok: true,
    quote: {
      tierId: tier.id,
      tierName: tier.name,
      quantity: qty,
      unitPriceCents: tier.unit_price_cents,
      nfcSurchargeCents,
      nameSurchargeCents,
      complexitySurchargeCents,
      baseSubtotalCents,
      nameSubtotalCents,
      nfcSubtotalCents,
      lineSubtotalCents,
      effectiveUnitCents,
      discountCents,
      discountName,
      totalCents,
      minOrderSubtotalCents: MIN_ORDER_SUBTOTAL_CENTS,
      meetsMinOrder,
      currency: "usd",
    },
  };
}

/** Hard gate for checkout / order create — backend only. */
export function assertMinOrderSubtotal(lineSubtotalCents: number): {
  ok: boolean;
  error?: string;
  code?: string;
} {
  if (lineSubtotalCents >= MIN_ORDER_SUBTOTAL_CENTS) return { ok: true };
  return {
    ok: false,
    code: "min_order_subtotal",
    error: `Minimum order subtotal is $${(MIN_ORDER_SUBTOTAL_CENTS / 100).toFixed(2)} before shipping (current $${(lineSubtotalCents / 100).toFixed(2)}).`,
  };
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
