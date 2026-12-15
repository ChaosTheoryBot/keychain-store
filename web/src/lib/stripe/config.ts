/**
 * Stripe env helpers. Never invent keys. Test-mode only until owner supplies live keys.
 *
 * Hosted Checkout Sessions only need STRIPE_SECRET_KEY server-side.
 * Publishable key is optional (Elements / future client SDK). Cursor Apps
 * cannot bind NEXT_PUBLIC_* — use STRIPE_PUBLISHABLE_KEY there.
 */

export type StripeEnv = {
  secretKey: string | null;
  webhookSecret: string | null;
  publishableKey: string | null;
  configured: boolean;
  mode: "test" | "live" | "unset";
};

function clean(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().replace(/^['"]|['"]$/g, "").trim();
  return value || null;
}

export function getStripeEnv(): StripeEnv {
  const secretKey = clean(process.env.STRIPE_SECRET_KEY);
  const webhookSecret = clean(process.env.STRIPE_WEBHOOK_SECRET);
  // Prefer bindable App Secret alias, then local NEXT_PUBLIC_ for Next.js.
  const publishableKey =
    clean(process.env.STRIPE_PUBLISHABLE_KEY) ||
    clean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

  let mode: StripeEnv["mode"] = "unset";
  if (secretKey?.startsWith("sk_live_")) mode = "live";
  else if (secretKey?.startsWith("sk_test_")) mode = "test";
  else if (secretKey) mode = "live"; // unknown prefix — treat cautiously as live-shaped

  return {
    secretKey,
    webhookSecret,
    publishableKey,
    // Hosted Checkout needs the secret key only.
    configured: Boolean(secretKey),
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
        "Stripe is not configured. Set STRIPE_SECRET_KEY (test mode: sk_test_…). Optional: STRIPE_PUBLISHABLE_KEY / NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.",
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
