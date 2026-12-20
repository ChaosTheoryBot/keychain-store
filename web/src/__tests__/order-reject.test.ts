import { afterEach, describe, expect, it, vi } from "vitest";
import { requireAdminApi } from "@/lib/admin/authz";
import type { SessionUser } from "@/lib/auth/guards";
import {
  rejectOwnerOrder,
  type OwnerRejectStripe,
} from "@/lib/orders/reject";

type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "in"; col: string; vals: unknown[] }
  | { kind: "neq"; col: string; val: unknown };

function createMemorySupabase(seed: {
  order: Row;
  items?: Row[];
  jobs?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    orders: [structuredClone(seed.order)],
    order_items: (seed.items ?? []).map((i) => structuredClone(i)),
    manufacturing_jobs: (seed.jobs ?? []).map((j) => structuredClone(j)),
    payments: [],
    stripe_webhook_events: [],
    audit_logs: [],
  };

  function matches(row: Row, filters: Filter[]) {
    return filters.every((f) => {
      if (f.kind === "eq") return row[f.col] === f.val;
      if (f.kind === "neq") return row[f.col] !== f.val;
      return f.vals.includes(row[f.col]);
    });
  }

  function from(table: string) {
    const store = () => {
      if (!tables[table]) tables[table] = [];
      return tables[table];
    };

    return {
      select(_cols?: string) {
        void _cols;
        const filters: Filter[] = [];
        const builder = {
          eq(col: string, val: unknown) {
            filters.push({ kind: "eq", col, val });
            return builder;
          },
          in(col: string, vals: unknown[]) {
            filters.push({ kind: "in", col, vals });
            return builder;
          },
          neq(col: string, val: unknown) {
            filters.push({ kind: "neq", col, val });
            return builder;
          },
          maybeSingle: async () => {
            const hit = store().find((r) => matches(r, filters)) ?? null;
            return { data: hit, error: null };
          },
          then(
            resolve: (v: { data: Row[] | null; error: null }) => unknown,
            reject?: (e: unknown) => unknown,
          ) {
            try {
              const data = store().filter((r) => matches(r, filters));
              return Promise.resolve(resolve({ data, error: null }));
            } catch (e) {
              return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
            }
          },
        };
        return builder;
      },
      insert(payload: Row | Row[]) {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const row of list) store().push({ ...row });
        return {
          then(resolve: (v: { data: null; error: null }) => unknown) {
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };
      },
      upsert(payload: Row | Row[], _opts?: { onConflict?: string }) {
        void _opts;
        const list = Array.isArray(payload) ? payload : [payload];
        for (const row of list) {
          const id = row.id as string | undefined;
          if (id) {
            const idx = store().findIndex((r) => r.id === id);
            if (idx >= 0) store()[idx] = { ...store()[idx], ...row };
            else store().push({ ...row });
          } else {
            store().push({ ...row });
          }
        }
        return {
          then(resolve: (v: { data: null; error: null }) => unknown) {
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };
      },
      update(patch: Row) {
        const filters: Filter[] = [];
        const builder = {
          eq(col: string, val: unknown) {
            filters.push({ kind: "eq", col, val });
            return builder;
          },
          in(col: string, vals: unknown[]) {
            filters.push({ kind: "in", col, vals });
            return builder;
          },
          neq(col: string, val: unknown) {
            filters.push({ kind: "neq", col, val });
            return builder;
          },
          then(resolve: (v: { data: null; error: null }) => unknown) {
            for (const r of store()) {
              if (matches(r, filters)) Object.assign(r, patch);
            }
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };
        return builder;
      },
    };
  }

  return { from, __tables: tables };
}

function mockStripe(opts?: {
  refundError?: Error & { code?: string };
  refundStatus?: string;
  sessionPaid?: boolean;
}): OwnerRejectStripe & {
  refundsCreate: ReturnType<typeof vi.fn>;
  expire: ReturnType<typeof vi.fn>;
} {
  const refundsCreate = vi.fn(async () => {
    if (opts?.refundError) throw opts.refundError;
    return {
      id: "re_123",
      status: opts?.refundStatus ?? "succeeded",
      amount: 2098,
      payment_intent: "pi_paid",
    };
  });
  const expire = vi.fn(async () => ({ id: "cs_unpaid", status: "expired" }));
  return {
    refundsCreate,
    expire,
    checkout: {
      sessions: {
        retrieve: vi.fn(async (id: string) => ({
          id,
          status: opts?.sessionPaid ? "complete" : "open",
          payment_status: opts?.sessionPaid ? "paid" : "unpaid",
          payment_intent: opts?.sessionPaid ? "pi_paid" : null,
          amount_total: opts?.sessionPaid ? 2098 : 0,
        })),
        expire,
      },
    },
    refunds: { create: refundsCreate },
    paymentIntents: {
      retrieve: vi.fn(async (id: string) => ({
        id,
        status: "succeeded",
        amount: 2098,
        amount_received: 2098,
      })),
    },
  };
}

const unpaidOrder = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "pending_payment",
  total_cents: 2098,
  stripe_checkout_session_id: "cs_unpaid",
  stripe_payment_intent_id: null,
  is_test: false,
};

const paidOrder = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "paid",
  total_cents: 2098,
  stripe_checkout_session_id: "cs_paid",
  stripe_payment_intent_id: "pi_paid",
  is_test: false,
};

const owner: SessionUser = {
  id: "owner-1",
  email: "owner@example.com",
  role: "owner",
};
const customer: SessionUser = {
  id: "user-1",
  email: "c@example.com",
  role: "customer",
};

describe("owner order reject", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("rejects an unpaid pending order without charging or refunding", async () => {
    const db = createMemorySupabase({ order: unpaidOrder });
    const stripe = mockStripe();
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: unpaidOrder.id,
      actorId: owner.id,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe("cancelled");
      expect(result.refunded).toBe(false);
    }
    expect(db.__tables.orders[0]?.status).toBe("cancelled");
    expect(stripe.refundsCreate).not.toHaveBeenCalled();
    expect(stripe.expire).toHaveBeenCalledWith("cs_unpaid");
    expect(db.__tables.payments).toHaveLength(0);
  });

  it("rejects a paid order with a full Stripe refund", async () => {
    const db = createMemorySupabase({
      order: paidOrder,
      items: [{ id: "item-1", order_id: paidOrder.id }],
      jobs: [{ id: "job-1", order_item_id: "item-1", status: "queued" }],
    });
    const stripe = mockStripe({ sessionPaid: true });
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: paidOrder.id,
      actorId: owner.id,
      confirmRefund: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe("refunded");
      expect(result.refunded).toBe(true);
      expect(result.amountRefundedCents).toBe(2098);
    }
    expect(db.__tables.orders[0]?.status).toBe("refunded");
    expect(stripe.refundsCreate).toHaveBeenCalledTimes(1);
    expect(stripe.refundsCreate.mock.calls[0]?.[0]).toMatchObject({
      payment_intent: "pi_paid",
    });
    expect(db.__tables.manufacturing_jobs[0]?.status).toBe("cancelled");
    expect(db.__tables.payments[0]?.status).toBe("refunded");
  });

  it("does not double-refund an already refunded order", async () => {
    const db = createMemorySupabase({
      order: { ...paidOrder, status: "refunded" },
    });
    const stripe = mockStripe({ sessionPaid: true });
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: paidOrder.id,
      actorId: owner.id,
      confirmRefund: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.alreadyProcessed).toBe(true);
    expect(stripe.refundsCreate).not.toHaveBeenCalled();
    expect(db.__tables.orders[0]?.status).toBe("refunded");
  });

  it("leaves the order paid when the Stripe refund fails", async () => {
    const db = createMemorySupabase({ order: paidOrder });
    const err = Object.assign(new Error("card_declined"), {
      code: "refund_failed",
    });
    const stripe = mockStripe({ sessionPaid: true, refundError: err });
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: paidOrder.id,
      actorId: owner.id,
      confirmRefund: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("refund_failed");
      expect(result.error).toMatch(/left paid/i);
    }
    expect(db.__tables.orders[0]?.status).toBe("paid");
    expect(db.__tables.payments).toHaveLength(0);
  });

  it("returns a migration error when orders.is_test cannot be loaded", async () => {
    const db = {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({
                    data: null,
                    error: {
                      message: "column orders.is_test does not exist",
                    },
                  }),
                };
              },
            };
          },
        };
      },
    };
    const stripe = mockStripe();
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: unpaidOrder.id,
      actorId: owner.id,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("migration_required");
      expect(result.status).toBe(503);
      expect(result.error).toMatch(/20261214220000_orders_is_test/);
    }
    expect(stripe.refundsCreate).not.toHaveBeenCalled();
    expect(stripe.expire).not.toHaveBeenCalled();
  });

  it("requires confirmation before refunding a paid order", async () => {
    const db = createMemorySupabase({ order: paidOrder });
    const stripe = mockStripe({ sessionPaid: true });
    const result = await rejectOwnerOrder(db as never, stripe, {
      orderId: paidOrder.id,
      actorId: owner.id,
      confirmRefund: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("confirm_refund_required");
    expect(stripe.refundsCreate).not.toHaveBeenCalled();
    expect(db.__tables.orders[0]?.status).toBe("paid");
  });
});

describe("non-owner denial", () => {
  it("blocks customers and anonymous users from admin reject APIs", () => {
    expect(requireAdminApi(null).ok).toBe(false);
    const denied = requireAdminApi(customer);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(403);
      expect(denied.code).toBe("forbidden");
    }
    expect(requireAdminApi(owner).ok).toBe(true);
  });

  it("returns 403 when a customer posts to the reject route", async () => {
    vi.doMock("@/lib/supabase/server", () => ({
      getSessionUser: async () => customer,
      createClient: async () => {
        throw new Error("customer must not reach the database");
      },
    }));
    vi.doMock("@/lib/supabase/admin", () => ({
      createServiceRoleClient: () => {
        throw new Error("customer must not reach the service role");
      },
    }));
    const { POST } = await import(
      "@/app/api/admin/orders/[id]/reject/route"
    );
    const res = await POST(
      new Request("http://localhost/api/admin/orders/x/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmRefund: true }),
      }),
      { params: Promise.resolve({ id: paidOrder.id }) },
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("forbidden");
  });
});
