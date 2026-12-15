import { describe, expect, it } from "vitest";
import {
  isCheckoutPaymentFulfilled,
  shouldProcessStripeEvent,
} from "@/lib/orders/fulfillment";
import { amountsFromCheckoutSession } from "@/lib/stripe/session-amounts";
import { getCheckoutShippingOptions } from "@/config/shipping-rates";
import type Stripe from "stripe";

describe("checkout payment_status gate", () => {
  it("fulfills only paid / no_payment_required", () => {
    expect(isCheckoutPaymentFulfilled("paid")).toBe(true);
    expect(isCheckoutPaymentFulfilled("no_payment_required")).toBe(true);
    expect(isCheckoutPaymentFulfilled("unpaid")).toBe(false);
    expect(isCheckoutPaymentFulfilled(null)).toBe(false);
  });
});

describe("session amount extraction", () => {
  it("reads shipping and tax from total_details", () => {
    const session = {
      amount_total: 2098,
      amount_subtotal: 1500,
      currency: "usd",
      payment_intent: "pi_x",
      total_details: {
        amount_shipping: 599,
        amount_tax: 0,
      },
    } as unknown as Stripe.Checkout.Session;

    expect(amountsFromCheckoutSession(session)).toEqual({
      amountTotalCents: 2098,
      amountSubtotalCents: 1500,
      shippingCents: 599,
      taxCents: 0,
      currency: "usd",
      paymentIntentId: "pi_x",
    });
  });
});

describe("shipping rate config", () => {
  it("exposes US and CA flat options", () => {
    const opts = getCheckoutShippingOptions();
    expect(opts.map((o) => o.id).sort()).toEqual(["ca_standard", "us_standard"]);
    expect(opts.every((o) => o.amountCents >= 0)).toBe(true);
  });
});

describe("event idempotency helper", () => {
  it("dedupes by event id", () => {
    const seen = new Set<string>();
    expect(shouldProcessStripeEvent(seen, "evt_a")).toBe(true);
    expect(shouldProcessStripeEvent(seen, "evt_a")).toBe(false);
  });
});
