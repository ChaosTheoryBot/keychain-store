/**
 * Customer pricing (Shock 2026-12).
 * Integer cents only. NFC is a flat surcharge and is never discounted by quantity.
 * Bulk tiers apply to identical designs only; 250+ of one design is a custom quote.
 */

import { DEFAULT_PRODUCT_ID } from "@/config/product";
import type { PricingTierRow } from "@/lib/pricing/types";

export { DEFAULT_PRODUCT_ID };

/** NFC upcharge: flat $2.00 per keychain, any quantity. Not subject to bulk discounts. */
export const NFC_SURCHARGE_CENTS = 200;

/** Quantities at or above this for one identical design require a custom quote. */
export const CUSTOM_QUOTE_MIN_QTY = 250;

/** Rush manufacturing: +25%, subject to approval. Not charged at self-serve checkout. */
export const RUSH_MANUFACTURING_PERCENT = 25;

export type QtyTier = {
  id: string;
  name: string;
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
  sort_order: number;
};

export const FALLBACK_2D_TIERS: QtyTier[] = [
  { id: "2d-1", name: "1", min_qty: 1, max_qty: 1, unit_price_cents: 1499, sort_order: 1 },
  { id: "2d-2-4", name: "2–4", min_qty: 2, max_qty: 4, unit_price_cents: 999, sort_order: 2 },
  { id: "2d-5-9", name: "5–9", min_qty: 5, max_qty: 9, unit_price_cents: 799, sort_order: 3 },
  { id: "2d-10-19", name: "10–19", min_qty: 10, max_qty: 19, unit_price_cents: 599, sort_order: 4 },
  { id: "2d-20-49", name: "20–49", min_qty: 20, max_qty: 49, unit_price_cents: 499, sort_order: 5 },
  { id: "2d-50-99", name: "50–99", min_qty: 50, max_qty: 99, unit_price_cents: 449, sort_order: 6 },
  { id: "2d-100-249", name: "100–249", min_qty: 100, max_qty: 249, unit_price_cents: 399, sort_order: 7 },
];

export function pickFallbackTier(quantity: number): QtyTier | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  if (quantity >= CUSTOM_QUOTE_MIN_QTY) return null;
  return (
    FALLBACK_2D_TIERS.find(
      (t) =>
        quantity >= t.min_qty &&
        (t.max_qty === null || quantity <= t.max_qty),
    ) ?? null
  );
}

/** Catalog rows used by the server quote and checkout. Client prices are ignored. */
export function catalogTierRows(
  productId: string = DEFAULT_PRODUCT_ID,
): PricingTierRow[] {
  return FALLBACK_2D_TIERS.map((t) => ({
    id: t.id,
    product_id: productId,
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

export function nfcEnabledUnitPriceCents(unitPriceCents: number): number {
  return unitPriceCents + NFC_SURCHARGE_CENTS;
}

export function formatTierRange(tier: Pick<QtyTier, "min_qty" | "max_qty" | "name">): string {
  if (tier.max_qty == null) return `${tier.min_qty}+`;
  if (tier.min_qty === tier.max_qty) return String(tier.min_qty);
  return `${tier.min_qty}–${tier.max_qty}`;
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
