/**
 * Env helpers. Never invent credentials. Missing values mean "not configured".
 */

/** Prefer ANON_KEY; accept PUBLISHABLE_KEY (Supabase Connect / new dashboard name). */
export function getSupabaseAnonOrPublishableKey(): string | null {
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || null;
  const publishable =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || null;
  return anon || publishable;
}

export function getPublicSupabaseEnv(): {
  url: string | null;
  anonKey: string | null;
  configured: boolean;
} {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || null;
  const anonKey = getSupabaseAnonOrPublishableKey();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

export function getOwnerEmails(): string[] {
  const raw = process.env.OWNER_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isDevOnlyMocksAllowed(): boolean {
  return (
    process.env.ALLOW_DEV_ONLY_MOCKS === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

/** OpenAI key presence only — never invent or log the value. */
export function hasOpenAIApiKey(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/** Stripe key presence only — never invent or log the value. */
export function hasStripeSecretKey(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export function hasStripeWebhookSecret(): boolean {
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
}
