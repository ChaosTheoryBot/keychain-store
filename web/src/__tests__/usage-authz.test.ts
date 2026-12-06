import { describe, expect, it } from "vitest";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { computeRequestHash } from "@/lib/studio/request-hash";
import type { SessionUser } from "@/lib/auth/guards";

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

describe("duplicate request hash", () => {
  it("is stable for identical inputs", () => {
    const a = computeRequestHash({
      userId: "u1",
      prompt: "  Hello Dog  ",
      style: "Cartoon",
      maxColors: 4,
    });
    const b = computeRequestHash({
      userId: "u1",
      prompt: "hello dog",
      style: "Cartoon",
      maxColors: 4,
    });
    expect(a).toBe(b);
  });

  it("changes when style differs", () => {
    const a = computeRequestHash({
      userId: "u1",
      prompt: "dog",
      style: "Cartoon",
    });
    const b = computeRequestHash({
      userId: "u1",
      prompt: "dog",
      style: "Minimal",
    });
    expect(a).not.toBe(b);
  });
});
