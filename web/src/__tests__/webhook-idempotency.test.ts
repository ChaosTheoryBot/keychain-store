import { describe, expect, it } from "vitest";
import { verifyWithConstructor } from "@/lib/stripe/webhook";
import { shouldProcessStripeEvent } from "@/lib/orders/fulfillment";
import type Stripe from "stripe";

describe("Stripe webhook signature verification", () => {
  it("rejects missing signature", () => {
    const result = verifyWithConstructor(
      () => ({ id: "evt_1" }) as Stripe.Event,
      "{}",
      null,
      "whsec_test",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
  });

  it("rejects missing webhook secret", () => {
    const result = verifyWithConstructor(
      () => ({ id: "evt_1" }) as Stripe.Event,
      "{}",
      "t=1,v1=abc",
      null,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(503);
  });

  it("rejects constructor failures (bad signature)", () => {
    const result = verifyWithConstructor(
      () => {
        throw new Error("No signatures found matching the expected signature");
      },
      "{}",
      "t=1,v1=bad",
      "whsec_test",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.error).toMatch(/signature/i);
    }
  });

  it("accepts a verified event", () => {
    const result = verifyWithConstructor(
      () =>
        ({
          id: "evt_ok",
          type: "checkout.session.completed",
        }) as Stripe.Event,
      "{}",
      "t=1,v1=good",
      "whsec_test",
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.event.id).toBe("evt_ok");
  });
});

describe("webhook event idempotency", () => {
  it("processes an event only once", () => {
    const seen = new Set<string>();
    expect(shouldProcessStripeEvent(seen, "evt_1")).toBe(true);
    expect(shouldProcessStripeEvent(seen, "evt_1")).toBe(false);
    expect(shouldProcessStripeEvent(seen, "evt_2")).toBe(true);
  });
});
