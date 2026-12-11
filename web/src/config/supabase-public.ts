/**
 * Public Supabase project identifiers for Custom Keyworks.
 *
 * These are the same values the browser would receive as NEXT_PUBLIC_* —
 * they are not service_role / secret keys. Cursor Apps cannot bind
 * NEXT_PUBLIC_* as App Secrets, and .env files are stripped on publish, so
 * we keep these committed defaults for the hosted private preview.
 *
 * Runtime App Secrets (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY) still win
 * when set, so values can be rotated without a code change.
 */
export const PUBLIC_SUPABASE_URL =
  "https://viyekttvkxlpmgteggak.supabase.co";

export const PUBLIC_SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_hoGYTXv2RHF35mwjS2df7g_GzeK96Mh";
