import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CUSTOM_QUOTE_MIN_QTY,
  NFC_SURCHARGE_CENTS,
  pickFallbackTier,
} from "@/config/pricing-2d";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { quotePrice } from "@/lib/pricing/engine";
import type { PricingTierRow } from "@/lib/pricing/types";

/** Marker kept in notes so TEST is obvious even without reading is_test. */
export const TEST_ORDER_MARKER = "[TEST ORDER]";

/** Non-deliverable mailbox — never a real person. */
export const TEST_ORDER_EMAIL = "test-orders@invalid.local";

export const TEST_ORDER_PRESETS = [
  "single_item",
  "multi_item",
  "nfc_with_url",
  "tier_5_9",
  "tier_10_24",
  "tier_25_49",
  "quote_style",
] as const;

export type TestOrderPreset = (typeof TEST_ORDER_PRESETS)[number];

export type TestOrderLineInput = {
  quantity: number;
  nfcEnabled: boolean;
  nfcUrl?: string | null;
  shape?: "contour" | "shape";
  cornerRoundness?: number;
  holePlacement?:
    | "top"
    | "left"
    | "right"
    | "bottom"
    | "top_left"
    | "top_right"
    | "bottom_left"
    | "bottom_right"
    | "corner";
  notes?: string;
};

export type FakeShippingAddress = {
  name: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postal: string;
  country: string;
};

export const FAKE_SHIPPING_ADDRESSES: FakeShippingAddress[] = [
  {
    name: "Test Buyer One",
    line1: "100 Sample Street",
    line2: "Apt 2",
    city: "Austin",
    state: "TX",
    postal: "78701",
    country: "US",
  },
  {
    name: "Test Buyer Two",
    line1: "42 Demo Avenue",
    city: "Chicago",
    state: "IL",
    postal: "60601",
    country: "US",
  },
  {
    name: "Test Buyer Three",
    line1: "7 Fake Harbor Rd",
    city: "Seattle",
    state: "WA",
    postal: "98101",
    country: "US",
  },
];

export function isTestOrderRow(row: {
  is_test?: boolean | null;
  notes?: string | null;
}): boolean {
  if (row.is_test === true) return true;
  return Boolean(row.notes?.includes(TEST_ORDER_MARKER));
}

export function linesForPreset(preset: TestOrderPreset): TestOrderLineInput[] {
  switch (preset) {
    case "single_item":
      return [
        {
          quantity: 1,
          nfcEnabled: false,
          shape: "contour",
          holePlacement: "top",
        },
      ];
    case "multi_item":
      return [
        {
          quantity: 2,
          nfcEnabled: false,
          shape: "contour",
          holePlacement: "top",
        },
        {
          quantity: 5,
          nfcEnabled: true,
          nfcUrl: "https://example.com/nfc-line-2",
          shape: "shape",
          cornerRoundness: 0.45,
          holePlacement: "left",
        },
        {
          quantity: 1,
          nfcEnabled: false,
          shape: "shape",
          cornerRoundness: 0.2,
          holePlacement: "bottom",
        },
      ];
    case "nfc_with_url":
      return [
        {
          quantity: 1,
          nfcEnabled: true,
          nfcUrl: "https://example.com/test-nfc",
          shape: "contour",
          holePlacement: "top",
        },
      ];
    case "tier_5_9":
      return [
        {
          quantity: 5,
          nfcEnabled: false,
          shape: "contour",
          holePlacement: "top",
        },
      ];
    case "tier_10_24":
      return [
        {
          quantity: 12,
          nfcEnabled: false,
          shape: "shape",
          cornerRoundness: 0.35,
          holePlacement: "top",
        },
      ];
    case "tier_25_49":
      return [
        {
          quantity: 25,
          nfcEnabled: true,
          nfcUrl: "https://example.com/bulk-nfc",
          shape: "contour",
          holePlacement: "right",
        },
      ];
    case "quote_style":
      return [
        {
          quantity: CUSTOM_QUOTE_MIN_QTY,
          nfcEnabled: true,
          nfcUrl: "https://example.com/quote-nfc",
          shape: "contour",
          holePlacement: "top",
          notes: "Test custom quote line",
        },
      ];
    default: {
      const _exhaustive: never = preset;
      return _exhaustive;
    }
  }
}

export type CreateTestOrderResult =
  | {
      ok: true;
      orderId: string;
      publicToken: string | null;
      preset: TestOrderPreset;
      isQuote: boolean;
      totalCents: number;
    }
  | { ok: false; error: string; code: string; status: number };

/**
 * Creates a real order / order_items / nfc_configs row set for owner testing.
 * Same tables and shape as checkout + quote-request, but:
 *  - is_test = true + [TEST ORDER] notes
 *  - no Stripe session
 *  - no emails / customer_messages
 *  - paid status for normal presets; quote_style stays pending_payment
 */
export async function createTestOrder(
  service: SupabaseClient,
  opts: {
    preset: TestOrderPreset;
    actorId: string | null;
    shippingAddress?: FakeShippingAddress;
    email?: string;
  },
): Promise<CreateTestOrderResult> {
  const lines = linesForPreset(opts.preset);
  const isQuote = opts.preset === "quote_style";
  const shipping =
    opts.shippingAddress ??
    FAKE_SHIPPING_ADDRESSES[
      Math.floor(Math.random() * FAKE_SHIPPING_ADDRESSES.length)
    ]!;
  const email = (opts.email ?? TEST_ORDER_EMAIL).trim().toLowerCase();

  let subtotalCents = 0;
  const pricedLines: Array<{
    line: TestOrderLineInput;
    unitPriceCents: number;
    quoteSnapshot: Record<string, unknown> | null;
  }> = [];

  if (isQuote) {
    for (const line of lines) {
      pricedLines.push({
        line,
        unitPriceCents: 0,
        quoteSnapshot: null,
      });
    }
  } else {
    const emptyTiers: PricingTierRow[] = [];
    for (const line of lines) {
      const quoted = quotePrice(emptyTiers, {
        productId: DEFAULT_PRODUCT_ID,
        quantity: line.quantity,
        nfcEnabled: line.nfcEnabled,
        complexity: false,
      });
      if (!quoted.ok) {
        // Fallback tiers already inside quotePrice; if still failing, use pickFallbackTier.
        const fb = pickFallbackTier(line.quantity);
        if (!fb) {
          return {
            ok: false,
            error: quoted.error,
            code: quoted.code,
            status: 400,
          };
        }
        const nfc = line.nfcEnabled ? NFC_SURCHARGE_CENTS : 0;
        const unit = fb.unit_price_cents + nfc;
        const lineSubtotal = unit * line.quantity;
        subtotalCents += lineSubtotal;
        pricedLines.push({
          line,
          unitPriceCents: unit,
          quoteSnapshot: {
            tierId: fb.id,
            tierName: fb.name,
            quantity: line.quantity,
            unitPriceCents: fb.unit_price_cents,
            nfcSurchargeCents: nfc,
            complexitySurchargeCents: 0,
            lineSubtotalCents: lineSubtotal,
            discountCents: 0,
            discountName: null,
            totalCents: lineSubtotal,
            currency: "usd",
          },
        });
        continue;
      }
      subtotalCents += quoted.quote.totalCents;
      pricedLines.push({
        line,
        unitPriceCents:
          quoted.quote.unitPriceCents +
          quoted.quote.nfcSurchargeCents +
          quoted.quote.complexitySurchargeCents,
        quoteSnapshot: quoted.quote as unknown as Record<string, unknown>,
      });
    }
  }

  const lineNotes = pricedLines
    .map(({ line }, i) => {
      const nfcNote = line.nfcEnabled
        ? `NFC → ${line.nfcUrl ?? "(none)"}`
        : "NFC off";
      return `Line ${i + 1}: qty ${line.quantity}, ${nfcNote}`;
    })
    .join(" · ");

  const notes = [
    TEST_ORDER_MARKER,
    isQuote ? "[QUOTE REQUEST]" : null,
    `preset=${opts.preset}`,
    `${pricedLines.length} line(s)`,
    lineNotes,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 4000);

  const { data: order, error: orderErr } = await service
    .from("orders")
    .insert({
      user_id: null,
      email,
      status: isQuote ? "pending_payment" : "paid",
      currency: "usd",
      subtotal_cents: subtotalCents,
      shipping_cents: 0,
      tax_cents: 0,
      total_cents: subtotalCents,
      shipping_address: shipping,
      notes,
      is_test: true,
      // Never attach Stripe ids on test orders.
      stripe_checkout_session_id: null,
      stripe_payment_intent_id: null,
    })
    .select("id, public_token")
    .single();

  if (orderErr || !order) {
    const message = orderErr?.message ?? "Could not create test order";
    const needsMigration =
      /is_test|column/i.test(message) && /does not exist|schema cache/i.test(message);
    return {
      ok: false,
      error: needsMigration
        ? "Database is missing orders.is_test. Run migration 20261214220000_orders_is_test.sql in Supabase SQL Editor, then retry."
        : message,
      code: needsMigration ? "migration_required" : "order_create_failed",
      status: needsMigration ? 503 : 500,
    };
  }

  for (const priced of pricedLines) {
    const { line } = priced;
    const safeNfcUrl =
      line.nfcEnabled && line.nfcUrl ? line.nfcUrl.trim() : null;
    const { data: item, error: itemErr } = await service
      .from("order_items")
      .insert({
        order_id: order.id,
        design_id: null,
        product_id: DEFAULT_PRODUCT_ID,
        quantity: line.quantity,
        unit_price_cents: priced.unitPriceCents,
        configuration_snapshot: {
          pivot: "2d_makerworld",
          quoteRequest: isQuote,
          testOrder: true,
          quantity: line.quantity,
          text: "",
          nfc: {
            enabled: line.nfcEnabled,
            targetUrl: safeNfcUrl,
            mountType: "surface",
          },
          notes: line.notes ?? null,
          shipping,
          shape: line.shape ?? "contour",
          cornerRoundness: line.cornerRoundness ?? 0.35,
          holePlacement: line.holePlacement ?? "top",
          ...(priced.quoteSnapshot ? { pricing: priced.quoteSnapshot } : {}),
        },
      })
      .select("id")
      .single();

    if (itemErr || !item) {
      await service.from("orders").delete().eq("id", order.id);
      return {
        ok: false,
        error: itemErr?.message ?? "Could not create test order line",
        code: "order_item_failed",
        status: 500,
      };
    }

    if (line.nfcEnabled && safeNfcUrl) {
      await service.from("nfc_configs").insert({
        order_item_id: item.id,
        enabled: true,
        target_url: safeNfcUrl,
        mount_type: "surface",
      });
    }
  }

  await service.from("audit_logs").insert({
    actor_id: opts.actorId,
    action: "order.test_created",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      preset: opts.preset,
      isQuote,
      totalCents: subtotalCents,
      lineCount: pricedLines.length,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    publicToken: (order.public_token as string | null) ?? null,
    preset: opts.preset,
    isQuote,
    totalCents: subtotalCents,
  };
}

export type DeleteTestOrdersResult =
  | { ok: true; deletedIds: string[]; deletedCount: number }
  | { ok: false; error: string; code: string; status: number };

/** Deletes one test order, or every test order when orderId is omitted. */
export async function deleteTestOrders(
  service: SupabaseClient,
  opts: {
    actorId: string | null;
    orderId?: string | null;
  },
): Promise<DeleteTestOrdersResult> {
  let query = service
    .from("orders")
    .select("id, is_test, notes")
    .eq("is_test", true);

  if (opts.orderId) {
    query = query.eq("id", opts.orderId);
  }

  const { data: rows, error: selectErr } = await query.limit(200);
  if (selectErr) {
    const message = selectErr.message;
    const needsMigration =
      /is_test|column/i.test(message) && /does not exist|schema cache/i.test(message);
    return {
      ok: false,
      error: needsMigration
        ? "Database is missing orders.is_test. Run migration 20261214220000_orders_is_test.sql in Supabase SQL Editor, then retry."
        : message,
      code: needsMigration ? "migration_required" : "select_failed",
      status: needsMigration ? 503 : 500,
    };
  }

  const ids = (rows ?? [])
    .filter((r) => isTestOrderRow(r))
    .map((r) => r.id as string);

  if (opts.orderId && ids.length === 0) {
    return {
      ok: false,
      error: "Test order not found (or order is not marked is_test).",
      code: "not_found",
      status: 404,
    };
  }

  if (ids.length === 0) {
    return { ok: true, deletedIds: [], deletedCount: 0 };
  }

  const { error: delErr } = await service.from("orders").delete().in("id", ids);
  if (delErr) {
    return {
      ok: false,
      error: delErr.message,
      code: "delete_failed",
      status: 500,
    };
  }

  await service.from("audit_logs").insert({
    actor_id: opts.actorId,
    action: "order.test_deleted",
    entity_type: "order",
    entity_id: opts.orderId ?? null,
    metadata: { deletedIds: ids, deletedCount: ids.length },
  });

  return { ok: true, deletedIds: ids, deletedCount: ids.length };
}
