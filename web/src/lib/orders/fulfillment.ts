import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTransition, type OrderStatus } from "./status";

export type CheckoutSessionMetadata = {
  orderId: string;
  publicToken?: string;
};

export type FulfillFromCheckoutResult =
  | { ok: true; orderId: string; alreadyProcessed: boolean; jobsQueued: number }
  | { ok: false; error: string; code: string };

type OrderItemRow = {
  id: string;
  configuration_snapshot: Record<string, unknown> | null;
  quantity: number;
  design_id: string | null;
  product_id: string | null;
};

/**
 * Idempotent payment confirmation + manufacturing job enqueue.
 * Call ONLY from a verified Stripe webhook (or privileged server path).
 * Never call from the client success page.
 */
export async function fulfillPaidCheckout(
  supabase: SupabaseClient,
  opts: {
    stripeEventId: string;
    stripeEventType: string;
    checkoutSessionId: string;
    paymentIntentId: string | null;
    amountTotalCents: number;
    currency: string;
    orderId: string;
    rawEvent: unknown;
  },
): Promise<FulfillFromCheckoutResult> {
  // 1. Idempotency: if this Stripe event was already processed, no-op.
  const { data: existingEvent } = await supabase
    .from("stripe_webhook_events")
    .select("id, order_id")
    .eq("id", opts.stripeEventId)
    .maybeSingle();

  if (existingEvent) {
    return {
      ok: true,
      orderId: existingEvent.order_id ?? opts.orderId,
      alreadyProcessed: true,
      jobsQueued: 0,
    };
  }

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, status, total_cents, stripe_checkout_session_id")
    .eq("id", opts.orderId)
    .maybeSingle();

  if (orderErr || !order) {
    return { ok: false, error: "Order not found", code: "order_not_found" };
  }

  if (
    order.stripe_checkout_session_id &&
    order.stripe_checkout_session_id !== opts.checkoutSessionId
  ) {
    return {
      ok: false,
      error: "Checkout session mismatch",
      code: "session_mismatch",
    };
  }

  // Never trust a paid amount that does not match the server-quoted order total.
  if (
    typeof order.total_cents === "number" &&
    opts.amountTotalCents !== order.total_cents
  ) {
    await supabase.from("audit_logs").insert({
      actor_id: null,
      action: "order.payment_amount_mismatch",
      entity_type: "order",
      entity_id: order.id,
      metadata: {
        expectedCents: order.total_cents,
        stripeCents: opts.amountTotalCents,
        checkoutSessionId: opts.checkoutSessionId,
        stripeEventId: opts.stripeEventId,
      },
    });
    return {
      ok: false,
      error: "Paid amount does not match order total",
      code: "amount_mismatch",
    };
  }

  const currentStatus = order.status as OrderStatus;

  // Already paid / further along — record event and skip re-queue.
  if (currentStatus !== "pending_payment") {
    await supabase.from("stripe_webhook_events").upsert({
      id: opts.stripeEventId,
      type: opts.stripeEventType,
      order_id: order.id,
      metadata: { note: "already_advanced", status: currentStatus },
    });
    return {
      ok: true,
      orderId: order.id,
      alreadyProcessed: true,
      jobsQueued: 0,
    };
  }

  assertTransition(currentStatus, "paid");

  const paymentIdempotencyKey = `stripe_evt_${opts.stripeEventId}`;

  // 2. Record payment (unique idempotency_key).
  const { error: payErr } = await supabase.from("payments").upsert(
    {
      order_id: order.id,
      provider: "stripe",
      provider_payment_id: opts.paymentIntentId,
      status: "succeeded",
      amount_cents: opts.amountTotalCents,
      currency: opts.currency.toLowerCase(),
      raw_event: opts.rawEvent as Record<string, unknown>,
      idempotency_key: paymentIdempotencyKey,
    },
    { onConflict: "idempotency_key" },
  );

  if (payErr) {
    return {
      ok: false,
      error: payErr.message,
      code: "payment_record_failed",
    };
  }

  // 3. Mark order paid.
  const { error: updErr } = await supabase
    .from("orders")
    .update({
      status: "paid",
      stripe_checkout_session_id: opts.checkoutSessionId,
      stripe_payment_intent_id: opts.paymentIntentId,
    })
    .eq("id", order.id)
    .eq("status", "pending_payment");

  if (updErr) {
    return { ok: false, error: updErr.message, code: "order_update_failed" };
  }

  // 4. 2D pivot: do NOT enqueue geometry/3MF manufacturing jobs.
  // Shock converts each design image manually via MakerWorld image-to-keychain.
  // Archived 3D enqueue lives under archive/; restore by re-enabling inserts below.
  const { data: items } = await supabase
    .from("order_items")
    .select("id, configuration_snapshot, quantity, design_id, product_id")
    .eq("order_id", order.id);

  const jobsQueued = 0;
  void (items as OrderItemRow[] | null);

  // 5. Ledger the webhook event (idempotency).
  await supabase.from("stripe_webhook_events").insert({
    id: opts.stripeEventId,
    type: opts.stripeEventType,
    order_id: order.id,
    metadata: { jobsQueued },
  });

  await supabase.from("audit_logs").insert({
    actor_id: null,
    action: "order.paid",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      stripeEventId: opts.stripeEventId,
      checkoutSessionId: opts.checkoutSessionId,
      jobsQueued,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    alreadyProcessed: false,
    jobsQueued,
  };
}

/**
 * In-memory / pure idempotency helper for unit tests without a DB.
 */
export function shouldProcessStripeEvent(
  seenEventIds: Set<string>,
  eventId: string,
): boolean {
  if (seenEventIds.has(eventId)) return false;
  seenEventIds.add(eventId);
  return true;
}
