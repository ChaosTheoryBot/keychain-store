/**
 * Pricing types. Authoritative base tier amounts live in DB `pricing_tiers`.
 * Name + NFC upgrade surcharges are owner-locked constants recomputed server-side.
 * Frontend never hardcodes checkout totals.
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
  /** Individual name personalization enabled → apply qty-band name surcharge. */
  namePersonalizationEnabled?: boolean;
  /** When true, apply the tier's complexity surcharge (legacy; always $0 for AMS). */
  complexity: boolean;
  /** Optional discount code (admin-configured in DB). */
  discountCode?: string | null;
};

export type QuoteBreakdown = {
  tierId: string;
  tierName: string;
  quantity: number;
  /** Base unit price from DB tier (no upgrades). */
  unitPriceCents: number;
  /** Per-unit NFC surcharge (0 if disabled). */
  nfcSurchargeCents: number;
  /** Per-unit name personalization surcharge (0 if disabled). */
  nameSurchargeCents: number;
  complexitySurchargeCents: number;
  /** Base line only: unitPrice × qty */
  baseSubtotalCents: number;
  /** Name surcharge × qty */
  nameSubtotalCents: number;
  /** NFC surcharge × qty */
  nfcSubtotalCents: number;
  /** base + name + nfc (before discount) */
  lineSubtotalCents: number;
  /** Effective unit after upgrades (before discount): base + name + nfc + complexity */
  effectiveUnitCents: number;
  discountCents: number;
  discountName: string | null;
  totalCents: number;
  minOrderSubtotalCents: number;
  meetsMinOrder: boolean;
  currency: "usd";
};

export type QuoteResult =
  | { ok: true; quote: QuoteBreakdown }
  | { ok: false; error: string; code: string };
