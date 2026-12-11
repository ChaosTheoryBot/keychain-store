import { studioConfig } from "@/config/studio";

export type RateLimitSnapshot = {
  generationsToday: number;
  spendCentsToday: number;
  lastGenerationAt: number | null;
};

export type RateLimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: "rate_interval" | "daily_limit" | "spend_cap" | "anonymous_blocked";
      message: string;
      retryAfterMs?: number;
    };

/**
 * Pure rate-limit / spend-cap decision (unit-testable).
 * Callers supply the usage snapshot from DB or memory store.
 * Owners are exempt from daily count + spend caps; guests stay blocked;
 * customers remain limited. Min-interval still applies to everyone signed in
 * (anti double-submit).
 */
export function evaluateGenerationLimits(
  snapshot: RateLimitSnapshot,
  opts?: {
    now?: number;
    generationsPerDay?: number;
    minIntervalMs?: number;
    dailySpendCapCents?: number;
    estimatedCostCents?: number;
    isAuthenticated?: boolean;
    /** When true (owner role), skip daily generation + spend caps. */
    exemptDailyLimits?: boolean;
  },
): RateLimitDecision {
  const isAuthenticated = opts?.isAuthenticated ?? true;
  if (!isAuthenticated) {
    return {
      allowed: false,
      code: "anonymous_blocked",
      message:
        "Sign in required. Unlimited anonymous generation is not allowed.",
    };
  }

  const now = opts?.now ?? Date.now();
  const generationsPerDay =
    opts?.generationsPerDay ?? studioConfig.limits.generationsPerDay;
  const minIntervalMs = opts?.minIntervalMs ?? studioConfig.limits.minIntervalMs;
  const dailySpendCapCents =
    opts?.dailySpendCapCents ?? studioConfig.limits.dailySpendCapCents;
  const estimatedCostCents =
    opts?.estimatedCostCents ??
    studioConfig.limits.estimatedCostCentsPerGeneration;
  const exemptDailyLimits = opts?.exemptDailyLimits === true;

  if (!exemptDailyLimits && snapshot.generationsToday >= generationsPerDay) {
    return {
      allowed: false,
      code: "daily_limit",
      message: `Daily generation limit of ${generationsPerDay} reached. Try again tomorrow.`,
    };
  }

  if (
    !exemptDailyLimits &&
    snapshot.spendCentsToday + estimatedCostCents > dailySpendCapCents
  ) {
    return {
      allowed: false,
      code: "spend_cap",
      message: `Daily AI spend cap reached ($${(dailySpendCapCents / 100).toFixed(2)}).`,
    };
  }

  if (
    snapshot.lastGenerationAt != null &&
    now - snapshot.lastGenerationAt < minIntervalMs
  ) {
    const retryAfterMs = minIntervalMs - (now - snapshot.lastGenerationAt);
    return {
      allowed: false,
      code: "rate_interval",
      message: "Please wait before generating again.",
      retryAfterMs,
    };
  }

  return { allowed: true };
}

/** In-memory fallback when Supabase is not configured (dev / tests). */
const memoryUsage = new Map<
  string,
  { day: string; count: number; spend: number; lastAt: number | null }
>();

export function utcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function getMemoryUsageSnapshot(
  userId: string,
  now = Date.now(),
): RateLimitSnapshot {
  const day = utcDayKey(now);
  const row = memoryUsage.get(userId);
  if (!row || row.day !== day) {
    return { generationsToday: 0, spendCentsToday: 0, lastGenerationAt: null };
  }
  return {
    generationsToday: row.count,
    spendCentsToday: row.spend,
    lastGenerationAt: row.lastAt,
  };
}

export function recordMemoryUsage(
  userId: string,
  costCents: number,
  now = Date.now(),
): void {
  const day = utcDayKey(now);
  const row = memoryUsage.get(userId);
  if (!row || row.day !== day) {
    memoryUsage.set(userId, {
      day,
      count: 1,
      spend: costCents,
      lastAt: now,
    });
    return;
  }
  row.count += 1;
  row.spend += costCents;
  row.lastAt = now;
}

/** Test helper — clear in-memory usage. */
export function __resetMemoryUsageForTests(): void {
  memoryUsage.clear();
}
