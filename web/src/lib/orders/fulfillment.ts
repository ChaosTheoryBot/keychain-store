import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertTransition,
  canTransition,
  type OrderStatus,
} from "./status";

export type CheckoutSessionMetadata = {
  orderId: string;
  publicToken?: string;
};

export type FulfillFromCheckoutResult =
  | { ok: true; orderId: string; alreadyProcessed: boolean; jobsQueued: number }
  | { ok: false; error: string; code: string };

export type OrderLifecycleResult =
  | { ok: true; orderId: string; alreadyProcessed: boolean; status: OrderStatus }
  | { ok: false; error: string; code: string };

type OrderItemRow = {
  id: string;
  configuration_snapshot: Record<string, unknown> | null;
  quantity: number;
  design_id: string | null;
  product_id: string | null;
};

async function alreadySawEvent(
  supabase: SupabaseClient,
  stripeEventId: string,
  fallbackOrderId: string | null,
): Promise<{ seen: true; orderId: string } | { seen: false }> {
  const { data: existingEvent } = await supabase
    .from("stripe_webhook_events")
    .select("id, order_id")
    .eq("id", stripeEventId)
    .maybeSingle();

  if (!existingEvent) return { seen: false };
  return {
    seen: true,
    orderId: existingEvent.order_id ?? fallbackOrderId ?? "",
  };
}

/**
 * Idempotent payment confirmation + manufacturing job enqueue.
 * Call ONLY from a verified Stripe webhook (or privileged server path).
 * Never call from the client success page.
 *
 * Fulfill only when Checkout `payment_status` is paid or no_payment_required
 * (caller must gate unpaid / async-pending sessions).
 */
export async function fulfillPaidCheckout(
  supabase: SupabaseClient,
  opts: {
    stripeEventId: string;
    stripeEventType: string;
    checkoutSessionId: string;
    paymentIntentId: string | null;
    amountTotalCents: number;
    /** Product subtotal from Stripe (excludes shipping/tax when broken out). */
    amountSubtotalCents?: number | null;
    shippingCents?: number | null;
    taxCents?: number | null;
    currency: string;
    orderId: string;
    rawEvent: unknown;
  },
): Promise<FulfillFromCheckoutResult> {
  const seen = await alreadySawEvent(supabase, opts.stripeEventId, opts.orderId);
  if (seen.seen) {
    return {
      ok: true,
      orderId: seen.orderId || opts.orderId,
      alreadyProcessed: true,
      jobsQueued: 0,
    };
  }

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select(
      "id, status, subtotal_cents, shipping_cents, tax_cents, total_cents, stripe_checkout_session_id",
    )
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

  const shippingCents = Math.max(0, opts.shippingCents ?? 0);
  const taxCents = Math.max(0, opts.taxCents ?? 0);
  const quotedSubtotal =
    typeof order.subtotal_cents === "number" ? order.subtotal_cents : null;

  // Stripe amount_total = line items + shipping + tax. Line items must match
  // the server quote; shipping/tax come from Checkout options / Stripe Tax.
  if (quotedSubtotal != null) {
    const stripeSubtotal =
      typeof opts.amountSubtotalCents === "number"
        ? opts.amountSubtotalCents
        : opts.amountTotalCents - shippingCents - taxCents;
    if (stripeSubtotal !== quotedSubtotal) {
      await supabase.from("audit_logs").insert({
        actor_id: null,
        action: "order.payment_amount_mismatch",
        entity_type: "order",
        entity_id: order.id,
        metadata: {
          expectedSubtotalCents: quotedSubtotal,
          stripeSubtotalCents: stripeSubtotal,
          stripeTotalCents: opts.amountTotalCents,
          shippingCents,
          taxCents,
          checkoutSessionId: opts.checkoutSessionId,
          stripeEventId: opts.stripeEventId,
        },
      });
      return {
        ok: false,
        error: "Paid subtotal does not match order quote",
        code: "amount_mismatch",
      };
    }
  }

  const expectedTotal =
    (quotedSubtotal ?? opts.amountTotalCents - shippingCents - taxCents) +
    shippingCents +
    taxCents;
  if (opts.amountTotalCents !== expectedTotal) {
    await supabase.from("audit_logs").insert({
      actor_id: null,
      action: "order.payment_amount_mismatch",
      entity_type: "order",
      entity_id: order.id,
      metadata: {
        expectedTotalCents: expectedTotal,
        stripeCents: opts.amountTotalCents,
        shippingCents,
        taxCents,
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

  // 3. Mark order paid and sync Checkout shipping/tax totals.
  const { error: updErr } = await supabase
    .from("orders")
    .update({
      status: "paid",
      shipping_cents: shippingCents,
      tax_cents: taxCents,
      total_cents: opts.amountTotalCents,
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
      shippingCents,
      taxCents,
      amountTotalCents: opts.amountTotalCents,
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
 * Cancel a pending Checkout order (expired session or async payment failure).
 * Idempotent; never touches paid / later statuses.
 */
export async function cancelPendingCheckoutOrder(
  supabase: SupabaseClient,
  opts: {
    stripeEventId: string;
    stripeEventType: string;
    orderId: string;
    checkoutSessionId?: string | null;
    reason: string;
    rawEvent: unknown;
  },
): Promise<OrderLifecycleResult> {
  const seen = await alreadySawEvent(supabase, opts.stripeEventId, opts.orderId);
  if (seen.seen) {
    return {
      ok: true,
      orderId: seen.orderId || opts.orderId,
      alreadyProcessed: true,
      status: "cancelled",
    };
  }

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, status, stripe_checkout_session_id")
    .eq("id", opts.orderId)
    .maybeSingle();

  if (orderErr || !order) {
    return { ok: false, error: "Order not found", code: "order_not_found" };
  }

  if (
    opts.checkoutSessionId &&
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
  if (currentStatus !== "pending_payment") {
    await supabase.from("stripe_webhook_events").upsert({
      id: opts.stripeEventId,
      type: opts.stripeEventType,
      order_id: order.id,
      metadata: {
        note: "cancel_skipped",
        status: currentStatus,
        reason: opts.reason,
      },
    });
    return {
      ok: true,
      orderId: order.id,
      alreadyProcessed: true,
      status: currentStatus,
    };
  }

  assertTransition(currentStatus, "cancelled");

  const { error: updErr } = await supabase
    .from("orders")
    .update({ status: "cancelled" })
    .eq("id", order.id)
    .eq("status", "pending_payment");

  if (updErr) {
    return { ok: false, error: updErr.message, code: "order_update_failed" };
  }

  await supabase.from("stripe_webhook_events").insert({
    id: opts.stripeEventId,
    type: opts.stripeEventType,
    order_id: order.id,
    metadata: { reason: opts.reason },
  });

  await supabase.from("audit_logs").insert({
    actor_id: null,
    action: "order.cancelled",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      stripeEventId: opts.stripeEventId,
      reason: opts.reason,
      checkoutSessionId: opts.checkoutSessionId ?? null,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    alreadyProcessed: false,
    status: "cancelled",
  };
}

/**
 * Mark an order refunded after a verified Stripe refund event.
 * Resolves by payment intent id (preferred) or order id metadata.
 */
export async function markOrderRefunded(
  supabase: SupabaseClient,
  opts: {
    stripeEventId: string;
    stripeEventType: string;
    paymentIntentId: string | null;
    orderId?: string | null;
    amountRefundedCents?: number | null;
    rawEvent: unknown;
  },
): Promise<OrderLifecycleResult> {
  const seen = await alreadySawEvent(
    supabase,
    opts.stripeEventId,
    opts.orderId ?? null,
  );
  if (seen.seen) {
    return {
      ok: true,
      orderId: seen.orderId || opts.orderId || "",
      alreadyProcessed: true,
      status: "refunded",
    };
  }

  let order: {
    id: string;
    status: string;
  } | null = null;

  if (opts.orderId) {
    const { data } = await supabase
      .from("orders")
      .select("id, status")
      .eq("id", opts.orderId)
      .maybeSingle();
    order = data;
  }

  if (!order && opts.paymentIntentId) {
    const { data } = await supabase
      .from("orders")
      .select("id, status")
      .eq("stripe_payment_intent_id", opts.paymentIntentId)
      .maybeSingle();
    order = data;
  }

  if (!order) {
    return { ok: false, error: "Order not found for refund", code: "order_not_found" };
  }

  const currentStatus = order.status as OrderStatus;
  if (currentStatus === "refunded") {
    await supabase.from("stripe_webhook_events").upsert({
      id: opts.stripeEventId,
      type: opts.stripeEventType,
      order_id: order.id,
      metadata: { note: "already_refunded" },
    });
    return {
      ok: true,
      orderId: order.id,
      alreadyProcessed: true,
      status: "refunded",
    };
  }

  if (!canTransition(currentStatus, "refunded")) {
    await supabase.from("stripe_webhook_events").upsert({
      id: opts.stripeEventId,
      type: opts.stripeEventType,
      order_id: order.id,
      metadata: {
        note: "refund_skipped_invalid_status",
        status: currentStatus,
      },
    });
    return {
      ok: true,
      orderId: order.id,
      alreadyProcessed: true,
      status: currentStatus,
    };
  }

  assertTransition(currentStatus, "refunded");

  const { error: updErr } = await supabase
    .from("orders")
    .update({ status: "refunded" })
    .eq("id", order.id);

  if (updErr) {
    return { ok: false, error: updErr.message, code: "order_update_failed" };
  }

  if (opts.paymentIntentId) {
    await supabase.from("payments").insert({
      order_id: order.id,
      provider: "stripe",
      provider_payment_id: opts.paymentIntentId,
      status: "refunded",
      amount_cents: opts.amountRefundedCents ?? 0,
      currency: "usd",
      raw_event: opts.rawEvent as Record<string, unknown>,
      idempotency_key: `stripe_refund_${opts.stripeEventId}`,
    });
  }

  await supabase.from("stripe_webhook_events").insert({
    id: opts.stripeEventId,
    type: opts.stripeEventType,
    order_id: order.id,
    metadata: {
      paymentIntentId: opts.paymentIntentId,
      amountRefundedCents: opts.amountRefundedCents ?? null,
    },
  });

  await supabase.from("audit_logs").insert({
    actor_id: null,
    action: "order.refunded",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      stripeEventId: opts.stripeEventId,
      paymentIntentId: opts.paymentIntentId,
      amountRefundedCents: opts.amountRefundedCents ?? null,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    alreadyProcessed: false,
    status: "refunded",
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

/** True when Checkout payment is safe to fulfill. */
export function isCheckoutPaymentFulfilled(
  paymentStatus: string | null | undefined,
): boolean {
  return paymentStatus === "paid" || paymentStatus === "no_payment_required";
}
