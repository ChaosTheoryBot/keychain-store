import type {
  ShippingLabelProvider,
  ShippingLabelRequest,
  ShippingLabelResult,
  TrackingResult,
} from "./types";

/**
 * Placeholder provider. Phase 4 prepares the interface only.
 * Creating labels / fetching tracking throws until a real carrier is wired.
 */
export class UnconfiguredShippingProvider implements ShippingLabelProvider {
  readonly name = "unconfigured";
  readonly configured = false;

  async createLabel(request: ShippingLabelRequest): Promise<ShippingLabelResult> {
    void request;
    throw new Error(
      "Shipping labels are not configured. Phase 5 will wire a carrier provider with real credentials.",
    );
  }

  async getTracking(
    carrier: string,
    trackingNumber: string,
  ): Promise<TrackingResult> {
    void carrier;
    void trackingNumber;
    throw new Error(
      "Tracking is not configured. Phase 5 will wire a carrier provider with real credentials.",
    );
  }
}

let singleton: ShippingLabelProvider | null = null;

export function getShippingProvider(): ShippingLabelProvider {
  if (!singleton) singleton = new UnconfiguredShippingProvider();
  return singleton;
}

/** Test helper / future DI. */
export function setShippingProviderForTests(
  provider: ShippingLabelProvider | null,
): void {
  singleton = provider;
}
