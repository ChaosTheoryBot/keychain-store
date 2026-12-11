/**
 * Stripe env helpers. Never invent keys. Test-mode only until owner supplies live keys.
 */

export type StripeEnv = {
  secretKey: string | null;
  webhookSecret: string | null;
  publishableKey: string | null;
  configured: boolean;
  mode: "test" | "live" | "unset";
};

export function getStripeEnv(): StripeEnv {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim() || null;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || null;
  const publishableKey =
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;

  let mode: StripeEnv["mode"] = "unset";
  if (secretKey?.startsWith("sk_live_")) mode = "live";
  else if (secretKey?.startsWith("sk_test_")) mode = "test";
  else if (secretKey) mode = "live"; // unknown prefix — treat cautiously as live-shaped

  return {
    secretKey,
    webhookSecret,
    publishableKey,
    configured: Boolean(secretKey && publishableKey),
    mode: secretKey ? mode : "unset",
  };
}

/**
 * Production must not run fake Stripe mocks that look real.
 * Checkout requires real keys; without them the API returns "not configured".
 * Live keys (`sk_live_`) are refused outside NODE_ENV=production unless
 * ALLOW_STRIPE_LIVE=true is set deliberately (still never invents keys).
 */
export function assertStripeSafeForEnvironment(): {
  ok: boolean;
  error?: string;
} {
  const env = getStripeEnv();
  if (!env.secretKey) {
    return {
      ok: false,
      error:
        "Stripe is not configured. Set STRIPE_SECRET_KEY and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY (test mode).",
    };
  }
  if (env.mode === "unset") {
    return { ok: false, error: "Stripe secret key is invalid or unset." };
  }
  if (env.mode === "live" && process.env.NODE_ENV !== "production") {
    const allowLive = process.env.ALLOW_STRIPE_LIVE === "true";
    if (!allowLive) {
      return {
        ok: false,
        error:
          "Live Stripe keys are blocked outside production. Use sk_test_ keys, or set ALLOW_STRIPE_LIVE=true only if intentional.",
      };
    }
  }
  return { ok: true };
}

export function isStripeTestMode(): boolean {
  return getStripeEnv().mode === "test";
}
