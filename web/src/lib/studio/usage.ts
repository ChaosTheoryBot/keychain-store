import type { SupabaseClient } from "@supabase/supabase-js";
import {
  evaluateGenerationLimits,
  getMemoryUsageSnapshot,
  recordMemoryUsage,
  type RateLimitDecision,
  type RateLimitSnapshot,
  utcDayKey,
} from "@/lib/studio/rate-limit";
import { studioConfig } from "@/config/studio";
import { isOwnerRole } from "@/lib/auth/roles";
import { resolveGenerationsPerDay } from "@/lib/studio/studio-settings";

export type UsageGateResult =
  | { ok: true; snapshot: RateLimitSnapshot }
  | { ok: false; decision: Extract<RateLimitDecision, { allowed: false }> };

export type GateGenerationOpts = {
  isAuthenticated?: boolean;
  /** profiles.role — owners skip daily count + spend caps. */
  role?: string | null;
  /** Override generations/day (tests); otherwise DB/env. */
  generationsPerDay?: number;
  /**
   * Plain logo uploads are not AI spend. Skip daily count + spend caps
   * (min-interval still applies). Owners already skip via role.
   */
  plainLogo?: boolean;
};

/**
 * Load today's usage from ai_generations (RLS: own rows) and apply limits.
 * Guests blocked; customers limited; owners exempt from daily/spend caps.
 */
export async function gateGeneration(
  supabase: SupabaseClient | null,
  userId: string,
  isAuthenticatedOrOpts: boolean | GateGenerationOpts = true,
): Promise<UsageGateResult> {
  const opts: GateGenerationOpts =
    typeof isAuthenticatedOrOpts === "boolean"
      ? { isAuthenticated: isAuthenticatedOrOpts }
      : isAuthenticatedOrOpts;
  const isAuthenticated = opts.isAuthenticated ?? true;

  const snapshot = supabase
    ? await loadUsageFromDb(supabase, userId)
    : getMemoryUsageSnapshot(userId);

  const limits =
    opts.generationsPerDay != null
      ? { generationsPerDay: opts.generationsPerDay, fromDatabase: false }
      : await resolveGenerationsPerDay(supabase);

  const decision = evaluateGenerationLimits(snapshot, {
    isAuthenticated,
    generationsPerDay: limits.generationsPerDay,
    estimatedCostCents: opts.plainLogo ? 0 : undefined,
    exemptDailyLimits: isOwnerRole(opts.role) || Boolean(opts.plainLogo),
  });

  if (!decision.allowed) {
    return { ok: false, decision };
  }
  return { ok: true, snapshot };
}

export async function loadUsageFromDb(
  supabase: SupabaseClient,
  userId: string,
  now = Date.now(),
): Promise<RateLimitSnapshot> {
  const dayStart = `${utcDayKey(now)}T00:00:00.000Z`;

  const { data, error } = await supabase
    .from("ai_generations")
    .select("created_at, cost_cents_estimate, status")
    .eq("user_id", userId)
    .gte("created_at", dayStart)
    .in("status", ["pending", "processing", "succeeded"]);

  if (error || !data) {
    // Fail closed on usage read errors to protect spend.
    return {
      generationsToday: studioConfig.limits.generationsPerDay,
      spendCentsToday: studioConfig.limits.dailySpendCapCents,
      lastGenerationAt: Date.now(),
    };
  }

  let spend = 0;
  let lastAt: number | null = null;
  for (const row of data) {
    spend += row.cost_cents_estimate ?? 0;
    const t = Date.parse(row.created_at as string);
    if (!Number.isNaN(t) && (lastAt == null || t > lastAt)) lastAt = t;
  }

  return {
    generationsToday: data.length,
    spendCentsToday: spend,
    lastGenerationAt: lastAt,
  };
}

export function recordLocalUsage(userId: string, costCents: number): void {
  recordMemoryUsage(userId, costCents);
}

/**
 * Check for an in-flight duplicate request (same request_hash).
 */
export async function findDuplicateInFlight(
  supabase: SupabaseClient,
  userId: string,
  requestHash: string,
): Promise<{ id: string; status: string } | null> {
  const { data } = await supabase
    .from("ai_generations")
    .select("id, status")
    .eq("user_id", userId)
    .eq("request_hash", requestHash)
    .in("status", ["pending", "processing"])
    .maybeSingle();

  return data ?? null;
}
