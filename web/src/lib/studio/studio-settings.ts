import type { SupabaseClient } from "@supabase/supabase-js";
import { studioConfig } from "@/config/studio";

export type StudioLimits = {
  generationsPerDay: number;
  /** true when value came from studio_settings row (not env default). */
  fromDatabase: boolean;
  /**
   * When true, customers may keep every artwork colour plus contrasting
   * backing (5+ filaments via AMS / manual swaps). Default false → CIELAB merge.
   */
  allowExtraFilamentColors: boolean;
};

/**
 * Resolve customer daily generation limit: admin DB override, else env/default.
 */
export async function resolveGenerationsPerDay(
  supabase: SupabaseClient | null,
): Promise<StudioLimits> {
  const envDefault = studioConfig.limits.generationsPerDay;
  if (!supabase) {
    return {
      generationsPerDay: envDefault,
      fromDatabase: false,
      allowExtraFilamentColors: false,
    };
  }
  const { data, error } = await supabase
    .from("studio_settings")
    .select("generations_per_day, allow_extra_filament_colors")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) {
    return {
      generationsPerDay: envDefault,
      fromDatabase: false,
      allowExtraFilamentColors: false,
    };
  }
  const n = Number(data.generations_per_day);
  if (!Number.isFinite(n) || n < 1) {
    return {
      generationsPerDay: envDefault,
      fromDatabase: false,
      allowExtraFilamentColors: Boolean(data.allow_extra_filament_colors),
    };
  }
  return {
    generationsPerDay: Math.min(1000, Math.floor(n)),
    fromDatabase: true,
    allowExtraFilamentColors: Boolean(data.allow_extra_filament_colors),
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
