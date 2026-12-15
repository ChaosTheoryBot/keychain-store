import type Stripe from "stripe";

/**
 * Extract paid totals from a Checkout Session for order sync.
 * Shipping/tax may be 0 when options/Tax are disabled or not yet calculated.
 */
export function amountsFromCheckoutSession(session: Stripe.Checkout.Session): {
  amountTotalCents: number;
  amountSubtotalCents: number | null;
  shippingCents: number;
  taxCents: number;
  currency: string;
  paymentIntentId: string | null;
} {
  const amountTotalCents = session.amount_total ?? 0;
  const amountSubtotalCents =
    typeof session.amount_subtotal === "number" ? session.amount_subtotal : null;

  const details = session.total_details;
  const shippingFromDetails =
    typeof details?.amount_shipping === "number" ? details.amount_shipping : null;
  const taxFromDetails =
    typeof details?.amount_tax === "number" ? details.amount_tax : null;

  const shippingCost = (
    session as Stripe.Checkout.Session & {
      shipping_cost?: { amount_total?: number | null } | null;
    }
  ).shipping_cost;
  const shippingFromCost =
    typeof shippingCost?.amount_total === "number"
      ? shippingCost.amount_total
      : null;

  const shippingCents = Math.max(
    0,
    shippingFromDetails ?? shippingFromCost ?? 0,
  );
  const taxCents = Math.max(0, taxFromDetails ?? 0);

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  return {
    amountTotalCents,
    amountSubtotalCents,
    shippingCents,
    taxCents,
    currency: session.currency ?? "usd",
    paymentIntentId,
  };
}

export function orderIdFromCheckoutSession(
  session: Stripe.Checkout.Session,
): string | null {
  return session.metadata?.order_id ?? session.client_reference_id ?? null;
}
