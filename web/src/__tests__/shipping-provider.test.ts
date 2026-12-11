import { describe, expect, it } from "vitest";
import {
  getShippingProvider,
  UnconfiguredShippingProvider,
} from "@/lib/shipping/provider";

describe("shipping interfaces (Phase 4 prepare-only)", () => {
  it("exposes an unconfigured provider that refuses labels", async () => {
    const provider = getShippingProvider();
    expect(provider.configured).toBe(false);
    expect(provider.name).toBe("unconfigured");
    await expect(
      provider.createLabel({
        orderId: "ord",
        to: {
          name: "A",
          line1: "1 Main",
          city: "Austin",
          postalCode: "78701",
          country: "US",
        },
        from: {
          name: "Shop",
          line1: "2 Main",
          city: "Austin",
          postalCode: "78701",
          country: "US",
        },
        weightOz: 2,
      }),
    ).rejects.toThrow(/not configured/i);
  });

  it("refuses tracking until a carrier is wired", async () => {
    const provider = new UnconfiguredShippingProvider();
    await expect(provider.getTracking("usps", "x")).rejects.toThrow(
      /not configured/i,
    );
  });
});
