import { describe, expect, it } from "vitest";
import {
  normalizeShippingAddress,
  shippingFromStripeCheckout,
} from "@/lib/orders/shipping-address";

describe("shipping address normalize", () => {
  it("maps Stripe postal_code to postal for labels", () => {
    const n = shippingFromStripeCheckout({
      name: "Alex Buyer",
      address: {
        line1: "1 Main St",
        line2: null,
        city: "Austin",
        state: "TX",
        postal_code: "78701",
        country: "US",
      },
    });
    expect(n.postal).toBe("78701");
    expect(n.line1).toBe("1 Main St");
    expect(n.name).toBe("Alex Buyer");
  });

  it("keeps cart-shaped postal fields", () => {
    const n = normalizeShippingAddress({
      name: "Alex",
      line1: "2 Oak",
      city: "Austin",
      state: "TX",
      postal: "78702",
      country: "US",
    });
    expect(n.postal).toBe("78702");
  });
});
