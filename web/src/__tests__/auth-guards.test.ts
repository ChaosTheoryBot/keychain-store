import { describe, expect, it } from "vitest";
import {
  guardAccount,
  guardAdmin,
  guardStudio,
  type SessionUser,
} from "@/lib/auth/guards";
import {
  canAccessAdmin,
  isOwnerRole,
  requireOwnerRole,
} from "@/lib/auth/roles";

const customer: SessionUser = {
  id: "user-1",
  email: "customer@example.com",
  role: "customer",
};

const owner: SessionUser = {
  id: "owner-1",
  email: "owner@example.com",
  role: "owner",
};

describe("role helpers", () => {
  it("detects owner role", () => {
    expect(isOwnerRole("owner")).toBe(true);
    expect(isOwnerRole("customer")).toBe(false);
    expect(canAccessAdmin("owner")).toBe(true);
    expect(canAccessAdmin("customer")).toBe(false);
  });

  it("throws when owner is required", () => {
    expect(() => requireOwnerRole("owner")).not.toThrow();
    expect(() => requireOwnerRole("customer")).toThrow(/Owner role required/);
  });
});

describe("route guards", () => {
  it("requires auth for account", () => {
    const denied = guardAccount(null);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("unauthenticated");
      expect(denied.redirectTo).toContain("/login");
    }

    const allowed = guardAccount(customer);
    expect(allowed.ok).toBe(true);
  });

  it("requires auth for the studio and returns there after sign-in", () => {
    const denied = guardStudio(null);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("unauthenticated");
      expect(denied.redirectTo).toBe("/login?next=/studio");
    }

    const allowed = guardStudio(customer);
    expect(allowed.ok).toBe(true);
  });

  it("requires owner role for admin (server-side check)", () => {
    const asCustomer = guardAdmin(customer);
    expect(asCustomer.ok).toBe(false);
    if (!asCustomer.ok) {
      expect(asCustomer.reason).toBe("forbidden");
      expect(asCustomer.redirectTo).toBe("/account");
    }

    const asOwner = guardAdmin(owner);
    expect(asOwner.ok).toBe(true);

    const anon = guardAdmin(null);
    expect(anon.ok).toBe(false);
    if (!anon.ok) expect(anon.reason).toBe("unauthenticated");
  });
});
