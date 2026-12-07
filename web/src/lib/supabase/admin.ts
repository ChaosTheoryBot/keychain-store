import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv } from "@/lib/env";

/**
 * Service-role client for privileged server paths (webhooks, account deletion).
 * Returns null when SUPABASE_SERVICE_ROLE_KEY is unset — never invents keys.
 */
export function createServiceRoleClient(): SupabaseClient | null {
  const { url, configured } = getPublicSupabaseEnv();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
  if (!configured || !url || !serviceKey) return null;

  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function hasServiceRoleKey(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}
