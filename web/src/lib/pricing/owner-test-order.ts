import { isOwnerRole } from "@/lib/auth/roles";
import type { QuoteBreakdown } from "@/lib/pricing/types";

/** Stripe’s lowest USD card charge. Owner test orders use this total. */
export const OWNER_TEST_ORDER_CENTS = 50;

export function isOwnerTestCheckout(
  role: string | null | undefined,
): boolean {
  return isOwnerRole(role);
}

/** Rewrite one checkout quote so owner line amounts can sum to $0.50. */
export function applyOwnerTestQuote(
  quote: QuoteBreakdown,
  lineTotalCents: number,
): QuoteBreakdown {
  return {
    ...quote,
    tierName: "Owner test order",
    unitPriceCents: lineTotalCents,
    nfcSurchargeCents: 0,
    complexitySurchargeCents: 0,
    lineSubtotalCents: lineTotalCents,
    discountCents: 0,
    discountName: null,
    totalCents: lineTotalCents,
  };
}

/**
 * Put the $0.50 charge on the first payable line and $0 on the rest.
 * Call only after customer catalog quoting.
 */
export function ownerTestLineTotals(payableLineCount: number): number[] {
  if (payableLineCount <= 0) return [];
  return Array.from({ length: payableLineCount }, (_, index) =>
    index === 0 ? OWNER_TEST_ORDER_CENTS : 0,
  );
}
