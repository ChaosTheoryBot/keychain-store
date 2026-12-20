import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  orderStatusLabel,
} from "@/lib/orders/status";
import { canAccessOrder, ordersAreIsolated } from "@/lib/orders/access";
import type { SessionUser } from "@/lib/auth/guards";

describe("order status transitions", () => {
  it("allows pending_payment → paid (webhook path)", () => {
    expect(canTransition("pending_payment", "paid")).toBe(true);
  });

  it("forbids skipping payment confirmation", () => {
    expect(canTransition("pending_payment", "in_production")).toBe(false);
    expect(canTransition("pending_payment", "shipped")).toBe(false);
  });

  it("allows pending_payment → refunded when payment captured before webhook", () => {
    expect(canTransition("pending_payment", "refunded")).toBe(true);
  });

  it("allows paid → in_production → shipped → completed", () => {
    expect(canTransition("paid", "in_production")).toBe(true);
    expect(canTransition("in_production", "shipped")).toBe(true);
    expect(canTransition("shipped", "completed")).toBe(true);
  });

  it("throws on illegal assertTransition", () => {
    expect(() => assertTransition("completed", "paid")).toThrow(/Invalid/);
  });

  it("labels statuses for UI", () => {
    expect(orderStatusLabel("paid")).toMatch(/Paid/i);
  });
});

describe("order access / RLS isolation helpers", () => {
  const customerA: SessionUser = {
    id: "aaa",
    email: "a@example.com",
    role: "customer",
  };
  const customerB: SessionUser = {
    id: "bbb",
    email: "b@example.com",
    role: "customer",
  };
  const owner: SessionUser = {
    id: "own",
    email: "owner@example.com",
    role: "owner",
  };

  const orderA = {
    id: "ord-a",
    user_id: "aaa",
    email: "a@example.com",
    public_token: "token-a",
  };

  it("lets the owner of the order read it", () => {
    expect(canAccessOrder(orderA, { user: customerA })).toBe(true);
  });

  it("blocks another customer (data isolation)", () => {
    expect(canAccessOrder(orderA, { user: customerB })).toBe(false);
    expect(ordersAreIsolated(customerB.id, orderA.user_id)).toBe(false);
    expect(ordersAreIsolated(customerA.id, orderA.user_id)).toBe(true);
  });

  it("allows guest access with matching public token", () => {
    expect(
      canAccessOrder(orderA, { user: null, publicToken: "token-a" }),
    ).toBe(true);
    expect(
      canAccessOrder(orderA, { user: null, publicToken: "wrong" }),
    ).toBe(false);
  });

  it("allows owner role to read any order", () => {
    expect(canAccessOrder(orderA, { user: owner })).toBe(true);
  });
});
