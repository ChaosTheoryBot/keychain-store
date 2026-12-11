import type { SessionUser } from "@/lib/auth/guards";

export type DesignAttachResult =
  | { ok: true }
  | { ok: false; code: string; error: string; status: number };

/**
 * Guests must not attach another user's design. When a designId is present,
 * require an authenticated caller who owns that design.
 */
export function canAttachDesignToCheckout(opts: {
  designId: string | null | undefined;
  user: SessionUser | null;
  designOwnerId: string | null | undefined;
}): DesignAttachResult {
  if (!opts.designId) return { ok: true };

  if (!opts.user?.id) {
    return {
      ok: false,
      code: "design_auth_required",
      error: "Sign in to checkout with a saved design.",
      status: 401,
    };
  }

  if (!opts.designOwnerId || opts.designOwnerId !== opts.user.id) {
    // Owners may attach any design for support/testing.
    if (opts.user.role === "owner" && opts.designOwnerId) {
      return { ok: true };
    }
    return {
      ok: false,
      code: "design_not_found",
      error: "Design not found.",
      status: 404,
    };
  }

  return { ok: true };
}

const CLIENT_PRICE_KEYS = new Set([
  "unitPriceCents",
  "totalCents",
  "subtotalCents",
  "basePriceCents",
  "lineSubtotalCents",
  "price",
  "amount",
  "amountCents",
  "quoteTotalCents",
  "shippingCents",
  "taxCents",
]);

/**
 * Strip client-supplied money fields. Server quotes from DB tiers only.
 */
export function ignoreClientPriceFields(
  configuration: unknown,
): Record<string, unknown> {
  if (!configuration || typeof configuration !== "object") {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(
    configuration as Record<string, unknown>,
  )) {
    if (CLIENT_PRICE_KEYS.has(key)) continue;
    out[key] = value;
  }
  return out;
}
