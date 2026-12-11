/**
 * Env helpers. Never invent credentials. Missing values mean "not configured".
 *
 * Public browser names (NEXT_PUBLIC_*) work for local Next.js.
 * Hosted preview (Cursor Apps) cannot bind NEXT_PUBLIC_* as secrets, so also
 * accept server-runtime aliases: SUPABASE_URL, SUPABASE_ANON_KEY,
 * SUPABASE_PUBLISHABLE_KEY, SITE_URL. Keep aliases in sync with App Secrets.
 */

function firstEnv(...names: string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

/** Prefer ANON_KEY; accept PUBLISHABLE_KEY (Supabase Connect / new dashboard name). */
export function getSupabaseAnonOrPublishableKey(): string | null {
  return firstEnv(
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_PUBLISHABLE_KEY",
  );
}

export function getPublicSupabaseEnv(): {
  url: string | null;
  anonKey: string | null;
  configured: boolean;
} {
  const url = firstEnv("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL");
  const anonKey = getSupabaseAnonOrPublishableKey();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

/**
 * Public site origin for auth email redirects.
 * Prefer configured SITE_URL / NEXT_PUBLIC_SITE_URL; otherwise use the
 * browser Origin header (required on Cursor Apps where Host is rewritten).
 */
export function getConfiguredSiteUrl(): string | null {
  return firstEnv("NEXT_PUBLIC_SITE_URL", "SITE_URL");
}

export function resolveSiteOrigin(originHeader: string | null): string {
  const configured = getConfiguredSiteUrl();
  if (configured) return configured.replace(/\/$/, "");
  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    return originHeader.replace(/\/$/, "");
  }
  return "http://localhost:3000";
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
