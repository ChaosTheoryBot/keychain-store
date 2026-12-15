import { describe, expect, it, beforeEach } from "vitest";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { computeRequestHash } from "@/lib/studio/request-hash";
import type { SessionUser } from "@/lib/auth/guards";
import {
  __resetMemoryUsageForTests,
  evaluateGenerationLimits,
  recordMemoryUsage,
  getMemoryUsageSnapshot,
} from "@/lib/studio/rate-limit";
import { gateGeneration } from "@/lib/studio/usage";
import { isOwnerRole } from "@/lib/auth/roles";

const customer: SessionUser = {
  id: "user-1",
  email: "a@example.com",
  role: "customer",
};

const owner: SessionUser = {
  id: "owner-1",
  email: "o@example.com",
  role: "owner",
};

describe("studio authz", () => {
  it("requires authenticated studio users", () => {
    const denied = requireStudioUser(null);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.status).toBe(401);

    const ok = requireStudioUser(customer);
    expect(ok.ok).toBe(true);
  });

  it("enforces ownership except for owners", () => {
    expect(assertOwnsResource(customer, "user-1")).toBe(true);
    expect(assertOwnsResource(customer, "other")).toBe(false);
    expect(assertOwnsResource(owner, "other")).toBe(true);
  });
});

describe("owner vs customer generation gate", () => {
  beforeEach(() => {
    __resetMemoryUsageForTests();
  });

  it("blocks customers at the daily limit and exempts owners", async () => {
    expect(isOwnerRole(owner.role)).toBe(true);
    expect(isOwnerRole(customer.role)).toBe(false);

    const t0 = Date.now() - 60_000;
    for (let i = 0; i < 10; i++) recordMemoryUsage(customer.id, 4, t0 + i);
    expect(getMemoryUsageSnapshot(customer.id).generationsToday).toBe(10);

    const customerGate = await gateGeneration(null, customer.id, {
      isAuthenticated: true,
      role: customer.role,
      generationsPerDay: 10,
    });
    expect(customerGate.ok).toBe(false);
    if (!customerGate.ok) expect(customerGate.decision.code).toBe("daily_limit");

    for (let i = 0; i < 10; i++) recordMemoryUsage(owner.id, 4, t0 + i);
    const ownerGate = await gateGeneration(null, owner.id, {
      isAuthenticated: true,
      role: owner.role,
      generationsPerDay: 10,
    });
    expect(ownerGate.ok).toBe(true);
  });

  it("keeps guests blocked", () => {
    const decision = evaluateGenerationLimits(
      { generationsToday: 0, spendCentsToday: 0, lastGenerationAt: null },
      { isAuthenticated: false },
    );
    expect(decision.allowed).toBe(false);
  });

  it("lets plain-logo uploads through after the AI daily cap", async () => {
    const t0 = Date.now() - 60_000;
    for (let i = 0; i < 10; i++) recordMemoryUsage(customer.id, 4, t0 + i);

    const plain = await gateGeneration(null, customer.id, {
      isAuthenticated: true,
      role: customer.role,
      generationsPerDay: 10,
      plainLogo: true,
    });
    expect(plain.ok).toBe(true);
  });
});

describe("duplicate request hash", () => {
  it("is stable for identical inputs", () => {
    const a = computeRequestHash({
      userId: "u1",
      prompt: "  Hello Dog  ",
      style: "Clean logo",
      maxColors: 4,
    });
    const b = computeRequestHash({
      userId: "u1",
      prompt: "hello dog",
      style: "Clean logo",
      maxColors: 4,
    });
    expect(a).toBe(b);
  });

  it("changes when style differs", () => {
    const a = computeRequestHash({
      userId: "u1",
      prompt: "dog",
      style: "Clean logo",
    });
    const b = computeRequestHash({
      userId: "u1",
      prompt: "dog",
      style: "Minimal line",
    });
    expect(a).not.toBe(b);
  });
});
