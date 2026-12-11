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

  // 4. Queue manufacturing jobs for each line item (consumer is Phase 5).
  const { data: items } = await supabase
    .from("order_items")
    .select("id, configuration_snapshot, quantity, design_id, product_id")
    .eq("order_id", order.id);

  let jobsQueued = 0;
  for (const item of (items ?? []) as OrderItemRow[]) {
    const snap = (item.configuration_snapshot ?? {}) as Record<string, unknown>;
    const np = snap.namePersonalization as
      | { enabled?: boolean; mode?: string }
      | undefined;
    const units = Array.isArray(snap.units) ? snap.units : [];
    // Unique names → one manufacturing job per unit so each 3MF gets its name.
    const uniqueNames =
      Boolean(np?.enabled) && np?.mode === "unique" && units.length > 0;
    const jobCount = uniqueNames ? Math.max(1, units.length) : 1;
    for (let unitIndex = 0; unitIndex < jobCount; unitIndex++) {
      const { error: jobErr } = await supabase.from("manufacturing_jobs").insert({
        order_item_id: item.id,
        status: "queued",
        payload: {
          orderId: order.id,
          orderItemId: item.id,
          designId: item.design_id,
          productId: item.product_id,
          quantity: uniqueNames ? 1 : item.quantity,
          unitIndex: uniqueNames ? unitIndex : undefined,
          configuration: {
            ...snap,
            ...(uniqueNames ? { unitIndex } : {}),
          },
          queuedAt: new Date().toISOString(),
          source: "stripe_checkout.session.completed",
        },
        attempts: 0,
      });
      if (!jobErr) jobsQueued += 1;
    }
  }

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
