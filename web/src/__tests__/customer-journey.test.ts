/**
 * Automated customer journey (studio → configure → checkout → webhook → order → job)
 * with Stripe + OpenAI mocked only in this test module — never in production code.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fulfillPaidCheckout } from "@/lib/orders/fulfillment";
import { verifyWithConstructor } from "@/lib/stripe/webhook";
import { resolveImageGenerator } from "@/lib/ai/provider";
import { DevOnlyMockImageGenerator } from "@/lib/ai/dev-only-mock";
import {
  validateConfiguration,
  configurationInputSchema,
} from "@/lib/checkout/configuration";
import { quotePrice } from "@/lib/pricing/engine";
import { FALLBACK_CONSTRAINTS, DEFAULT_PRODUCT_ID } from "@/config/product";
import type Stripe from "stripe";

type Row = Record<string, unknown>;

type Filter = { col: string; val: unknown };

function createMemorySupabase(seed: { order: Row; items: Row[] }) {
  const tables: Record<string, Row[]> = {
    stripe_webhook_events: [],
    orders: [structuredClone(seed.order)],
    payments: [],
    order_items: seed.items.map((i) => structuredClone(i)),
    manufacturing_jobs: [],
    audit_logs: [],
  };

  function matches(row: Row, filters: Filter[]) {
    return filters.every((f) => row[f.col] === f.val);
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
            filters.push({ col, val });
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
          select() {
            return {
              single: async () => ({ data: list[0], error: null }),
            };
          },
          then(
            resolve: (v: { data: null; error: null }) => unknown,
          ) {
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };
      },
      upsert(payload: Row | Row[], _opts?: { onConflict?: string }) {
        void _opts;
        const list = Array.isArray(payload) ? payload : [payload];
        for (const row of list) {
          const id = row.id as string | undefined;
          const key = row.idempotency_key as string | undefined;
          if (id) {
            const idx = store().findIndex((r) => r.id === id);
            if (idx >= 0) store()[idx] = { ...store()[idx], ...row };
            else store().push({ ...row });
          } else if (key) {
            const idx = store().findIndex((r) => r.idempotency_key === key);
            if (idx >= 0) store()[idx] = { ...store()[idx], ...row };
            else store().push({ ...row });
          } else {
            store().push({ ...row });
          }
        }
        return {
          then(
            resolve: (v: { data: null; error: null }) => unknown,
          ) {
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };
      },
      update(patch: Row) {
        const filters: Filter[] = [];
        const builder = {
          eq(col: string, val: unknown) {
            filters.push({ col, val });
            return builder;
          },
          then(
            resolve: (v: { data: null; error: null }) => unknown,
          ) {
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

describe("customer journey (mocked Stripe + OpenAI)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("configures → quotes → verifies webhook → pays → queues manufacturing job", async () => {
    // 1. Studio: OpenAI mocked via DEV_ONLY generator (test env only).
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    const gen = resolveImageGenerator();
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      expect(gen.generator).toBeInstanceOf(DevOnlyMockImageGenerator);
      const image = await gen.generator.generate({
        prompt: "cartoon golden retriever keychain",
        style: "Clean logo",
        requestId: "journey-test-1",
      });
      expect(image.provider).toBe("dev_only_mock");
      expect(image.bytes.byteLength).toBeGreaterThan(0);
    }

    // 2. Configure + validate (studio approval → configure payload).
    const configuration = configurationInputSchema.parse({
      productId: DEFAULT_PRODUCT_ID,
      designId: null,
      text: "",
      font: "Outfit",
      palette: [
        { hex: "#F5F5F0", filamentId: null, filamentName: "White" },
        { hex: "#1B2A4A", filamentId: null, filamentName: "Navy" },
      ],
      size: { widthMm: 40, heightMm: 40, thicknessMm: 4 },
      shape: "rounded_rect",
      holePlacement: "top_center",
      quantity: 1,
      nfc: { enabled: false, targetUrl: null, mountType: "none" },
      notes: "e2e journey",
      discountCode: null,
    });
    const validated = validateConfiguration(
      configuration,
      FALLBACK_CONSTRAINTS as never,
    );
    expect(validated.ok).toBe(true);

    // 3. Pricing (authoritative engine; DB tiers mocked inline).
    const quoted = quotePrice(
      [
        {
          id: "tier-1",
          product_id: DEFAULT_PRODUCT_ID,
          name: "Single",
          min_qty: 1,
          max_qty: 1,
          unit_price_cents: 1499,
          nfc_surcharge_cents: 500,
          complexity_surcharge_cents: 200,
          sort_order: 1,
          is_active: true,
        },
      ],
      {
        productId: DEFAULT_PRODUCT_ID,
        quantity: 1,
        nfcEnabled: false,
        complexity: false,
      },
      [],
    );
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) throw new Error("quote failed");

    // 4. Stripe Checkout mocked — signature verification only in test code.
    const orderId = "11111111-2222-4333-8444-555555555555";
    const itemId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const checkoutSessionId = "cs_test_mock_session";
    const stripeEvent = {
      id: "evt_test_journey_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: checkoutSessionId,
          amount_total: quoted.quote.totalCents,
          currency: "usd",
          payment_intent: "pi_test_mock",
          metadata: { order_id: orderId },
          client_reference_id: orderId,
        },
      },
    } as unknown as Stripe.Event;

    const verified = verifyWithConstructor(
      () => stripeEvent,
      JSON.stringify(stripeEvent),
      "t=1,v1=mock_sig",
      "whsec_test_mock_only",
    );
    expect(verified.ok).toBe(true);

    const unsigned = verifyWithConstructor(
      () => stripeEvent,
      "{}",
      null,
      "whsec_test_mock_only",
    );
    expect(unsigned.ok).toBe(false);

    // 5. Webhook fulfillment → order paid → manufacturing job queued.
    const db = createMemorySupabase({
      order: {
        id: orderId,
        status: "pending_payment",
        subtotal_cents: quoted.quote.totalCents,
        shipping_cents: 0,
        tax_cents: 0,
        total_cents: quoted.quote.totalCents,
        stripe_checkout_session_id: checkoutSessionId,
      },
      items: [
        {
          id: itemId,
          order_id: orderId,
          configuration_snapshot: configuration,
          quantity: 1,
          design_id: null,
          product_id: DEFAULT_PRODUCT_ID,
        },
      ],
    });

    const result = await fulfillPaidCheckout(db as never, {
      stripeEventId: stripeEvent.id,
      stripeEventType: stripeEvent.type,
      checkoutSessionId,
      paymentIntentId: "pi_test_mock",
      amountTotalCents: quoted.quote.totalCents,
      amountSubtotalCents: quoted.quote.totalCents,
      shippingCents: 0,
      taxCents: 0,
      currency: "usd",
      orderId,
      rawEvent: stripeEvent,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.alreadyProcessed).toBe(false);
    // 2D pivot: no geometry/3MF manufacturing jobs are enqueued.
    expect(result.jobsQueued).toBe(0);
    expect(db.__tables.orders?.[0]?.status).toBe("paid");
    expect(db.__tables.manufacturing_jobs ?? []).toHaveLength(0);
    expect(db.__tables.payments ?? []).toHaveLength(1);

    // 6. Idempotent replay must not double-queue jobs.
    const replay = await fulfillPaidCheckout(db as never, {
      stripeEventId: stripeEvent.id,
      stripeEventType: stripeEvent.type,
      checkoutSessionId,
      paymentIntentId: "pi_test_mock",
      amountTotalCents: quoted.quote.totalCents,
      amountSubtotalCents: quoted.quote.totalCents,
      shippingCents: 0,
      taxCents: 0,
      currency: "usd",
      orderId,
      rawEvent: stripeEvent,
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.alreadyProcessed).toBe(true);
      expect(replay.jobsQueued).toBe(0);
    }
    expect(db.__tables.manufacturing_jobs ?? []).toHaveLength(0);
  });
});
