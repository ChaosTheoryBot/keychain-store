import { describe, expect, it, beforeEach } from "vitest";
import {
  __resetMemoryUsageForTests,
  evaluateGenerationLimits,
  getMemoryUsageSnapshot,
  recordMemoryUsage,
} from "@/lib/studio/rate-limit";

describe("generation rate limits & spend cap", () => {
  beforeEach(() => {
    __resetMemoryUsageForTests();
  });

  it("blocks anonymous generation", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 0, spendCentsToday: 0, lastGenerationAt: null },
      { isAuthenticated: false },
    );
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.code).toBe("anonymous_blocked");
  });

  it("enforces daily generation limit", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 10, spendCentsToday: 0, lastGenerationAt: null },
      { generationsPerDay: 10, isAuthenticated: true },
    );
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.code).toBe("daily_limit");
  });

  it("exempts owners from daily generation + spend caps", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 99, spendCentsToday: 9999, lastGenerationAt: null },
      {
        generationsPerDay: 10,
        dailySpendCapCents: 200,
        estimatedCostCents: 4,
        isAuthenticated: true,
        exemptDailyLimits: true,
      },
    );
    expect(decision.allowed).toBe(true);
  });

  it("still blocks guests even when exempt flag is set", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 0, spendCentsToday: 0, lastGenerationAt: null },
      { isAuthenticated: false, exemptDailyLimits: true },
    );
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.code).toBe("anonymous_blocked");
  });

  it("enforces spend cap", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 1, spendCentsToday: 198, lastGenerationAt: null },
      {
        dailySpendCapCents: 200,
        estimatedCostCents: 4,
        isAuthenticated: true,
      },
    );
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.code).toBe("spend_cap");
  });

  it("enforces min interval", () => {
    const now = 1_000_000;
    const decision = evaluateGenerationLimits(
      { generationsToday: 1, spendCentsToday: 4, lastGenerationAt: now - 1000 },
      { now, minIntervalMs: 15_000, isAuthenticated: true },
    );
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("rate_interval");
      expect(decision.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("tracks in-memory usage", () => {
    recordMemoryUsage("user-a", 4, 1_000_000);
    const snap = getMemoryUsageSnapshot("user-a", 1_000_000);
    expect(snap.generationsToday).toBe(1);
    expect(snap.spendCentsToday).toBe(4);
  });
});
