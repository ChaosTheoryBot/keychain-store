/**
 * 2D pivot pricing (Shock 2026-12).
 * Authoritative amounts should live in DB `pricing_tiers`; these constants
 * drive client live breakdown + server fallback when tiers are missing.
 */

export const DEFAULT_PRODUCT_ID = "11111111-1111-1111-1111-111111111111";

/** NFC upcharge: flat $3 per keychain, any quantity. */
export const NFC_SURCHARGE_CENTS = 300;

/** Quantities at or above this require a custom quote (no Stripe checkout). */
export const CUSTOM_QUOTE_MIN_QTY = 100;

export type QtyTier = {
  id: string;
  name: string;
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
  sort_order: number;
};

export const FALLBACK_2D_TIERS: QtyTier[] = [
  { id: "2d-1-4", name: "1–4", min_qty: 1, max_qty: 4, unit_price_cents: 1499, sort_order: 1 },
  { id: "2d-5-9", name: "5–9", min_qty: 5, max_qty: 9, unit_price_cents: 1299, sort_order: 2 },
  { id: "2d-10-24", name: "10–24", min_qty: 10, max_qty: 24, unit_price_cents: 999, sort_order: 3 },
  { id: "2d-25-49", name: "25–49", min_qty: 25, max_qty: 49, unit_price_cents: 799, sort_order: 4 },
  { id: "2d-50-99", name: "50–99", min_qty: 50, max_qty: 99, unit_price_cents: 649, sort_order: 5 },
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

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
