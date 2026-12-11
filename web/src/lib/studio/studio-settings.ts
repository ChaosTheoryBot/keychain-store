import type { SupabaseClient } from "@supabase/supabase-js";
import { studioConfig } from "@/config/studio";

export type StudioLimits = {
  generationsPerDay: number;
  /** true when value came from studio_settings row (not env default). */
  fromDatabase: boolean;
};

/**
 * Resolve customer daily generation limit: admin DB override, else env/default.
 */
export async function resolveGenerationsPerDay(
  supabase: SupabaseClient | null,
): Promise<StudioLimits> {
  const envDefault = studioConfig.limits.generationsPerDay;
  if (!supabase) {
    return { generationsPerDay: envDefault, fromDatabase: false };
  }
  const { data, error } = await supabase
    .from("studio_settings")
    .select("generations_per_day")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) {
    return { generationsPerDay: envDefault, fromDatabase: false };
  }
  const n = Number(data.generations_per_day);
  if (!Number.isFinite(n) || n < 1) {
    return { generationsPerDay: envDefault, fromDatabase: false };
  }
  return {
    generationsPerDay: Math.min(1000, Math.floor(n)),
    fromDatabase: true,
  };
}

/**
 * Cancel today's counted generations so they no longer hit the daily gate.
 * Counted statuses match loadUsageFromDb: pending | processing | succeeded.
 */
export async function resetUsageForUserDay(
  supabase: SupabaseClient,
  userId: string,
  now = Date.now(),
): Promise<{ updated: number }> {
  const dayStart = `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`;
  const { data, error } = await supabase
    .from("ai_generations")
    .update({
      status: "cancelled",
      error_message: "Usage counter reset by owner",
      completed_at: new Date(now).toISOString(),
    })
    .eq("user_id", userId)
    .gte("created_at", dayStart)
    .in("status", ["pending", "processing", "succeeded"])
    .select("id");

  if (error) {
    throw new Error(error.message);
  }
  return { updated: data?.length ?? 0 };
}
