/**
 * Pricing types. Authoritative customer amounts live in the centralized catalog.
 * DB `pricing_tiers` is kept in sync for admin display.
 */

export type PricingTierRow = {
  id: string;
  product_id: string | null;
  name: string;
  min_qty: number;
  max_qty: number | null;
  unit_price_cents: number;
  nfc_surcharge_cents: number;
  complexity_surcharge_cents: number;
  sort_order: number;
  is_active: boolean;
};

export type PricingDiscountRow = {
  id: string;
  product_id: string | null;
  code: string | null;
  name: string;
  percent_off: number | null;
  amount_off_cents: number | null;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
};

export type QuoteInput = {
  productId: string;
  quantity: number;
  nfcEnabled: boolean;
  /** When true, apply the tier's complexity surcharge (e.g. many colors / fine detail). */
  complexity: boolean;
  /** Optional discount code (admin-configured in DB). */
  discountCode?: string | null;
};

export type QuoteBreakdown = {
  tierId: string;
  tierName: string;
  quantity: number;
  unitPriceCents: number;
  nfcSurchargeCents: number;
  complexitySurchargeCents: number;
  lineSubtotalCents: number;
  discountCents: number;
  discountName: string | null;
  totalCents: number;
  currency: "usd";
};

export type QuoteResult =
  | { ok: true; quote: QuoteBreakdown }
  | { ok: false; error: string; code: string };
