/**
 * Env helpers. Never invent credentials. Missing values mean "not configured".
 *
 * Priority for Supabase (hosted Cursor Apps):
 * 1. Runtime App Secret aliases (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY)
 *    when they pass validation (real https://*.supabase.co + non-placeholder key)
 * 2. NEXT_PUBLIC_* (local Next.js / build-time)
 * 3. Committed public defaults in config/supabase-public.ts
 *
 * NEXT_PUBLIC_* cannot be bound as App Secrets. .env files are stripped on
 * publish. Invalid/placeholder secret values are ignored so they cannot
 * override the known-good public project URL.
 */

import {
  PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  PUBLIC_SUPABASE_URL,
} from "@/config/supabase-public";

function cleanEnvValue(raw: string | undefined): string | null {
  if (!raw) return null;
  // Strip accidental wrapping quotes from secret forms / .env pastes.
  const value = raw.trim().replace(/^['"]|['"]$/g, "").trim();
  return value || null;
}

/**
 * Prefer static `process.env.NAME` reads (Next may not expose dynamic
 * `process.env[name]` for every runtime secret in production).
 */
function firstEnv(...names: string[]): string | null {
  const staticMap: Record<string, string | undefined> = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    SITE_URL: process.env.SITE_URL,
  };
  for (const name of names) {
    const value = cleanEnvValue(staticMap[name] ?? process.env[name]);
    if (value) return value;
  }
  return null;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1"
    );
  } catch {
    return false;
  }
}

const PLACEHOLDER_KEY =
  /^(your[_-]?|change[_-]?me|todo|xxx|placeholder|example|test)[-_]?key/i;

/** Accept only https://<ref>.supabase.co (optional trailing slash/path → origin). */
export function normalizeSupabaseUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    if (!u.hostname.endsWith(".supabase.co")) return null;
    // Reject bare apex / obvious placeholders.
    if (u.hostname === "supabase.co" || u.hostname.startsWith("example.")) {
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

export function normalizeSupabaseKey(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.length < 20) return null;
  if (PLACEHOLDER_KEY.test(raw)) return null;
  // Legacy anon JWT or new sb_publishable_ / sb_secret_ style keys.
  if (
    raw.startsWith("eyJ") ||
    raw.startsWith("sb_publishable_") ||
    raw.startsWith("sb_secret_")
  ) {
    return raw;
  }
  // Allow other long opaque keys (custom); reject obvious http(s) mistakes.
  if (/^https?:\/\//i.test(raw)) return null;
  return raw;
}

function firstValidSupabaseUrl(...names: string[]): string | null {
  for (const name of names) {
    const normalized = normalizeSupabaseUrl(firstEnv(name));
    if (normalized) return normalized;
  }
  return null;
}

function firstValidSupabaseKey(...names: string[]): string | null {
  for (const name of names) {
    const normalized = normalizeSupabaseKey(firstEnv(name));
    if (normalized) return normalized;
  }
  return null;
}

/** Prefer runtime aliases, then NEXT_PUBLIC, then committed public default. */
export function getSupabaseAnonOrPublishableKey(): string | null {
  return (
    firstValidSupabaseKey(
      "SUPABASE_ANON_KEY",
      "SUPABASE_PUBLISHABLE_KEY",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    ) || PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}

export function getPublicSupabaseEnv(): {
  url: string | null;
  anonKey: string | null;
  configured: boolean;
} {
  const url =
    firstValidSupabaseUrl("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL") ||
    PUBLIC_SUPABASE_URL;
  const anonKey = getSupabaseAnonOrPublishableKey();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

/** Production fallback when SITE_URL secrets are unset (never trust Origin). */
export const PRODUCTION_SITE_ORIGIN = "https://custom-keyworks.apps.grok.bot";

/**
 * Public site origin for auth email redirects.
 * Prefer SITE_URL App Secret, then NEXT_PUBLIC_SITE_URL (ignoring loopback in
 * production). In production never trust the request Origin header.
 */
export function getConfiguredSiteUrl(): string | null {
  const site = firstEnv("SITE_URL", "NEXT_PUBLIC_SITE_URL");
  if (!site) return null;
  if (process.env.NODE_ENV === "production" && isLoopbackOrigin(site)) {
    return null;
  }
  return site;
}

export function resolveSiteOrigin(originHeader: string | null): string {
  const configured = getConfiguredSiteUrl();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      return configured.replace(/\/$/, "");
    }
  }
  if (process.env.NODE_ENV === "production") {
    return PRODUCTION_SITE_ORIGIN;
  }
  // Dev only: Origin is fine for local auth redirects.
  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    try {
      return new URL(originHeader).origin;
    } catch {
      return originHeader.replace(/\/$/, "");
    }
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

/** Human-readable auth/network failures (never leak full URLs with secrets). */
export function describeSupabaseNetworkError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  const { url } = getPublicSupabaseEnv();
  let host = "your Supabase project";
  try {
    if (url) host = new URL(url).host;
  } catch {
    /* ignore */
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|network/i.test(message)) {
    return `Cannot reach Supabase (${host}). Confirm the SUPABASE_URL App Secret is exactly https://….supabase.co (no quotes/path), and that this host can make outbound HTTPS to *.supabase.co.`;
  }
  return message || "Sign up failed. Please try again.";
}
