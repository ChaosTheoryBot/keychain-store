/**
 * Shipping label + tracking interfaces (Phase 4 prepare only).
 * Real carrier integrations land in Phase 5+. Do not invent API keys.
 */

export type ShippingAddress = {
  name: string;
  line1: string;
  line2?: string | null;
  city: string;
  state?: string | null;
  postalCode: string;
  country: string;
  phone?: string | null;
};

export type ShippingLabelRequest = {
  orderId: string;
  to: ShippingAddress;
  from: ShippingAddress;
  weightOz: number;
  serviceLevel?: string;
};

export type ShippingLabelResult = {
  carrier: string;
  trackingNumber: string;
  labelUrl: string;
  labelFormat: "pdf" | "png" | "zpl";
  costCents: number;
  raw?: unknown;
};

export type TrackingEvent = {
  occurredAt: string;
  status: string;
  description: string;
  location?: string | null;
};

export type TrackingResult = {
  carrier: string;
  trackingNumber: string;
  status: string;
  estimatedDelivery?: string | null;
  events: TrackingEvent[];
};

/**
 * Carrier provider contract. Implementations must refuse to run without
 * real credentials and must never silently fake production labels.
 */
export interface ShippingLabelProvider {
  readonly name: string;
  readonly configured: boolean;
  createLabel(request: ShippingLabelRequest): Promise<ShippingLabelResult>;
  getTracking(carrier: string, trackingNumber: string): Promise<TrackingResult>;
}
