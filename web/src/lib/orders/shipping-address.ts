/**
 * Normalize shipping addresses from cart forms and Stripe Checkout into one shape
 * used by admin Orders / printable labels (postal, not postal_code).
 */

export type NormalizedShippingAddress = {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postal: string | null;
  country: string | null;
  phone?: string | null;
};

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function normalizeShippingAddress(
  raw: Record<string, unknown> | null | undefined,
): NormalizedShippingAddress {
  const src = raw ?? {};
  return {
    name: asString(src.name),
    line1: asString(src.line1 ?? src.address1 ?? src.address_line1),
    line2: asString(src.line2 ?? src.address2 ?? src.address_line2),
    city: asString(src.city),
    state: asString(src.state),
    postal: asString(src.postal ?? src.postal_code ?? src.zip),
    country: asString(src.country) ?? "US",
    phone: asString(src.phone),
  };
}

/** Map Stripe Checkout shipping_details (+ optional customer phone) → our shape. */
export function shippingFromStripeCheckout(details: {
  name?: string | null;
  phone?: string | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
}): NormalizedShippingAddress {
  return normalizeShippingAddress({
    name: details.name ?? null,
    line1: details.address?.line1 ?? null,
    line2: details.address?.line2 ?? null,
    city: details.address?.city ?? null,
    state: details.address?.state ?? null,
    postal: details.address?.postal_code ?? null,
    country: details.address?.country ?? null,
    phone: details.phone ?? null,
  });
}
