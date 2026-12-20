import Stripe from "stripe";
import { assertStripeSafeForEnvironment, getStripeEnv } from "./config";

let stripeSingleton: Stripe | null = null;

/**
 * Server-only Stripe client. Returns null when keys are missing.
 * Never invents credentials or fabricates successful charges.
 */
export function getStripe(): Stripe | null {
  const safety = assertStripeSafeForEnvironment();
  if (!safety.ok) return null;

  const { secretKey } = getStripeEnv();
  if (!secretKey) return null;

  if (!stripeSingleton) {
    stripeSingleton = new Stripe(secretKey, {
      // Pinned; bump deliberately when upgrading the stripe SDK / reviewing changelogs.
      apiVersion: "2026-02-25.clover",
      typescript: true,
      appInfo: { name: "keychain-store", version: "0.4.1" },
      // Default Node HTTP hangs on Cloudflare Workers and the runtime cancels
      // the request ("code had hung and would never generate a response").
      httpClient: Stripe.createFetchHttpClient(),
    });
  }
  return stripeSingleton;
}

export function resetStripeClientForTests(): void {
  stripeSingleton = null;
}
