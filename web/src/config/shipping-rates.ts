/**
 * Flat Checkout shipping options (USD cents).
 * Override with SHIPPING_US_CENTS / SHIPPING_CA_CENTS env vars — never invent live rates
 * without owner confirmation; defaults are placeholders for small domestic parcels.
 */

export type CheckoutShippingOption = {
  /** Stable id for logs / metadata */
  id: "us_standard" | "ca_standard";
  displayName: string;
  amountCents: number;
  /** Rough delivery estimate shown on Stripe Checkout */
  minBusinessDays: number;
  maxBusinessDays: number;
};

function parseCents(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

/** Defaults: US ~$5.99, Canada ~$14.99 — owner should confirm before relying on them. */
export function getCheckoutShippingOptions(): CheckoutShippingOption[] {
  return [
    {
      id: "us_standard",
      displayName: "US Standard shipping",
      amountCents: parseCents(process.env.SHIPPING_US_CENTS, 599),
      minBusinessDays: 3,
      maxBusinessDays: 7,
    },
    {
      id: "ca_standard",
      displayName: "Canada Standard shipping",
      amountCents: parseCents(process.env.SHIPPING_CA_CENTS, 1499),
      minBusinessDays: 5,
      maxBusinessDays: 12,
    },
  ];
}
