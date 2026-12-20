/**
 * Owner-only order rejection.
 * Unpaid / pending: cancel, expire Checkout, never charge or refund.
 * Paid: full Stripe refund, then markOrderRefunded (same path as charge.refunded).
 * Customers cannot call this — the admin API gates on owner role.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { markOrderRefunded } from "./fulfillment";
import {
  canTransition,
  type OrderStatus,
} from "./status";

export const PAID_REJECT_STATUSES: readonly OrderStatus[] = [
  "paid",
  "in_production",
  "shipped",
];

export type OwnerRejectStripe = {
  checkout: {
    sessions: {
      retrieve: (id: string) => Promise<{
        id: string;
        status?: string | null;
        payment_status?: string | null;
        payment_intent?: string | { id: string } | null;
        amount_total?: number | null;
      }>;
      expire: (id: string) => Promise<unknown>;
    };
  };
  refunds: {
    create: (
      params: {
        payment_intent: string;
        reason?: "duplicate" | "fraudulent" | "requested_by_customer";
      },
      opts?: { idempotencyKey?: string },
    ) => Promise<{
      id: string;
      status: string | null;
      amount: number;
      payment_intent?: string | { id: string } | null;
    }>;
  };
  paymentIntents: {
    retrieve: (id: string) => Promise<{
      id: string;
      status: string;
      amount: number;
      amount_received?: number | null;
    }>;
  };
};

export type RejectOrderResult =
  | {
      ok: true;
      orderId: string;
      status: OrderStatus;
      refunded: boolean;
      alreadyProcessed: boolean;
      amountRefundedCents: number | null;
    }
  | {
      ok: false;
      error: string;
      code: string;
      status: number;
      orderStatus?: OrderStatus;
    };

type OrderRow = {
  id: string;
  status: string;
  total_cents: number | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  is_test?: boolean | null;
};

function stripeId(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id ?? null;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) return msg;
  }
  return "Stripe request failed";
}

function isAlreadyRefundedError(err: unknown): boolean {
  const code =
    typeof err === "object" && err && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  const message = errorMessage(err).toLowerCase();
  return (
    code === "charge_already_refunded" ||
    message.includes("already been refunded") ||
    message.includes("has already been refunded")
  );
}

function isPaidLikeStatus(status: OrderStatus): boolean {
  return PAID_REJECT_STATUSES.includes(status);
}

export function orderRejectNeedsRefundConfirm(status: OrderStatus): boolean {
  return isPaidLikeStatus(status);
}

async function cancelOpenJobs(
  supabase: SupabaseClient,
  orderId: string,
): Promise<void> {
  const { data: items } = await supabase
    .from("order_items")
    .select("id")
    .eq("order_id", orderId);
  const itemIds = (items ?? []).map((i: { id: string }) => i.id);
  if (itemIds.length === 0) return;
  await supabase
    .from("manufacturing_jobs")
    .update({ status: "cancelled" })
    .in("order_item_id", itemIds)
    .neq("status", "cancelled");
}

function missingIsTestColumn(message: string): boolean {
  return (
    /is_test|column/i.test(message) &&
    /does not exist|schema cache/i.test(message)
  );
}

async function loadOrder(
  supabase: SupabaseClient,
  orderId: string,
): Promise<
  | { ok: true; order: OrderRow }
  | { ok: false; error: string; code: string; status: number }
> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, status, total_cents, stripe_checkout_session_id, stripe_payment_intent_id, is_test",
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error) {
    const message = error.message || "Could not load order";
    if (missingIsTestColumn(message)) {
      return {
        ok: false,
        error:
          "Database is missing orders.is_test. Run migration 20261214220000_orders_is_test.sql in Supabase SQL Editor, then retry.",
        code: "migration_required",
        status: 503,
      };
    }
    return {
      ok: false,
      error: message,
      code: "order_load_failed",
      status: 500,
    };
  }
  if (!data) {
    return {
      ok: false,
      error: "Order not found",
      code: "order_not_found",
      status: 404,
    };
  }
  return { ok: true, order: data as OrderRow };
}

async function markCancelled(
  supabase: SupabaseClient,
  order: OrderRow,
  actorId: string,
  reason: string,
): Promise<RejectOrderResult> {
  const current = order.status as OrderStatus;
  if (current === "cancelled") {
    return {
      ok: true,
      orderId: order.id,
      status: "cancelled",
      refunded: false,
      alreadyProcessed: true,
      amountRefundedCents: null,
    };
  }
  if (!canTransition(current, "cancelled")) {
    return {
      ok: false,
      error: `Cannot reject order from status ${current}`,
      code: "invalid_transition",
      status: 409,
      orderStatus: current,
    };
  }

  const { error: updErr } = await supabase
    .from("orders")
    .update({ status: "cancelled" })
    .eq("id", order.id)
    .eq("status", current);
  if (updErr) {
    return {
      ok: false,
      error: updErr.message,
      code: "order_update_failed",
      status: 500,
      orderStatus: current,
    };
  }

  await cancelOpenJobs(supabase, order.id);
  await supabase.from("audit_logs").insert({
    actor_id: actorId,
    action: "order.rejected",
    entity_type: "order",
    entity_id: order.id,
    metadata: { from: current, to: "cancelled", reason, refunded: false },
  });

  return {
    ok: true,
    orderId: order.id,
    status: "cancelled",
    refunded: false,
    alreadyProcessed: false,
    amountRefundedCents: null,
  };
}

async function checkoutLooksPaid(
  stripe: OwnerRejectStripe | null,
  sessionId: string | null,
): Promise<{
  paid: boolean;
  paymentIntentId: string | null;
  amountTotalCents: number | null;
}> {
  if (!stripe || !sessionId) {
    return { paid: false, paymentIntentId: null, amountTotalCents: null };
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const paid =
      session.payment_status === "paid" ||
      session.payment_status === "no_payment_required";
    return {
      paid,
      paymentIntentId: stripeId(session.payment_intent),
      amountTotalCents:
        typeof session.amount_total === "number" ? session.amount_total : null,
    };
  } catch {
    return { paid: false, paymentIntentId: null, amountTotalCents: null };
  }
}

async function expireCheckoutIfOpen(
  stripe: OwnerRejectStripe | null,
  sessionId: string | null,
): Promise<void> {
  if (!stripe || !sessionId) return;
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch {
    // Session may already be complete or expired.
  }
}

async function paymentIntentCaptured(
  stripe: OwnerRejectStripe,
  paymentIntentId: string,
): Promise<boolean> {
  try {
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.status === "succeeded") return true;
    const received = pi.amount_received ?? 0;
    return received > 0;
  } catch {
    return false;
  }
}

async function refundPaidOrder(
  supabase: SupabaseClient,
  stripe: OwnerRejectStripe | null,
  order: OrderRow,
  actorId: string,
  opts: {
    confirmRefund: boolean;
    paymentIntentId: string | null;
    amountCents: number | null;
  },
): Promise<RejectOrderResult> {
  const current = order.status as OrderStatus;
  if (current === "refunded") {
    return {
      ok: true,
      orderId: order.id,
      status: "refunded",
      refunded: true,
      alreadyProcessed: true,
      amountRefundedCents: null,
    };
  }

  if (!opts.confirmRefund) {
    return {
      ok: false,
      error:
        "This order has been paid. Confirm the refund before rejecting — the refund is real money.",
      code: "confirm_refund_required",
      status: 409,
      orderStatus: current,
    };
  }

  const paymentIntentId =
    opts.paymentIntentId ?? order.stripe_payment_intent_id ?? null;
  const isTest = Boolean(order.is_test);

  if (isTest) {
    // TEST orders never touch Stripe and were never charged.
    if (canTransition(current, "cancelled")) {
      return markCancelled(supabase, order, actorId, "owner_reject_test");
    }
    if (canTransition(current, "refunded")) {
      const { error: testErr } = await supabase
        .from("orders")
        .update({ status: "refunded" })
        .eq("id", order.id)
        .eq("status", current);
      if (testErr) {
        return {
          ok: false,
          error: testErr.message,
          code: "order_update_failed",
          status: 500,
          orderStatus: current,
        };
      }
      await cancelOpenJobs(supabase, order.id);
      await supabase.from("audit_logs").insert({
        actor_id: actorId,
        action: "order.rejected",
        entity_type: "order",
        entity_id: order.id,
        metadata: {
          from: current,
          to: "refunded",
          refunded: false,
          testOrder: true,
        },
      });
      return {
        ok: true,
        orderId: order.id,
        status: "refunded",
        refunded: false,
        alreadyProcessed: false,
        amountRefundedCents: null,
      };
    }
    return {
      ok: false,
      error: `Cannot reject order from status ${current}`,
      code: "invalid_transition",
      status: 409,
      orderStatus: current,
    };
  }

  if (!paymentIntentId) {
    return {
      ok: false,
      error:
        "Paid order has no Stripe payment intent, so a refund cannot be issued. Order left paid.",
      code: "missing_payment_intent",
      status: 409,
      orderStatus: current,
    };
  }

  if (!stripe) {
    return {
      ok: false,
      error: "Stripe is not configured, so the refund cannot be issued. Order left paid.",
      code: "stripe_not_configured",
      status: 503,
      orderStatus: current,
    };
  }

  let amountRefundedCents =
    opts.amountCents ??
    (typeof order.total_cents === "number" ? order.total_cents : 0);
  let refundId = `existing_${order.id}`;

  try {
    const captured = await paymentIntentCaptured(stripe, paymentIntentId);
    if (!captured) {
      return {
        ok: false,
        error:
          "Stripe has not captured this payment, so no refund was issued. Order left paid.",
        code: "payment_not_captured",
        status: 409,
        orderStatus: current,
      };
    }

    const refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        reason: "requested_by_customer",
      },
      { idempotencyKey: `owner-reject-refund-${order.id}` },
    );
    if (refund.status === "failed" || refund.status === "canceled") {
      return {
        ok: false,
        error: `Stripe refund ${refund.status}. Order left paid.`,
        code: "refund_failed",
        status: 502,
        orderStatus: current,
      };
    }
    refundId = refund.id;
    if (typeof refund.amount === "number") amountRefundedCents = refund.amount;
  } catch (err) {
    if (!isAlreadyRefundedError(err)) {
      return {
        ok: false,
        error: `Refund failed: ${errorMessage(err)}. Order left paid.`,
        code: "refund_failed",
        status: 502,
        orderStatus: current,
      };
    }
  }

  const marked = await markOrderRefunded(supabase, {
    stripeEventId: `owner_reject_${order.id}_${refundId}`,
    stripeEventType: "charge.refunded",
    paymentIntentId,
    orderId: order.id,
    amountRefundedCents,
    rawEvent: {
      source: "owner_reject",
      actorId,
      refundId,
      paymentIntentId,
    },
  });

  if (!marked.ok) {
    return {
      ok: false,
      error: `${marked.error}. Refund may have succeeded; webhook charge.refunded can still record it.`,
      code: marked.code,
      status: 500,
      orderStatus: current,
    };
  }

  await cancelOpenJobs(supabase, order.id);
  await supabase.from("audit_logs").insert({
    actor_id: actorId,
    action: "order.rejected",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      from: current,
      to: "refunded",
      refunded: true,
      refundId,
      paymentIntentId,
      amountRefundedCents,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    status: "refunded",
    refunded: true,
    alreadyProcessed: marked.alreadyProcessed,
    amountRefundedCents,
  };
}

/**
 * Reject an order as the owner. Never charges. Refunds only when money was captured.
 */
export async function rejectOwnerOrder(
  supabase: SupabaseClient,
  stripe: OwnerRejectStripe | null,
  opts: {
    orderId: string;
    actorId: string;
    confirmRefund?: boolean;
  },
): Promise<RejectOrderResult> {
  const loaded = await loadOrder(supabase, opts.orderId);
  if (!loaded.ok) {
    return loaded;
  }
  const order = loaded.order;

  const current = order.status as OrderStatus;
  const confirmRefund = Boolean(opts.confirmRefund);

  if (current === "cancelled") {
    return {
      ok: true,
      orderId: order.id,
      status: "cancelled",
      refunded: false,
      alreadyProcessed: true,
      amountRefundedCents: null,
    };
  }
  if (current === "refunded") {
    return {
      ok: true,
      orderId: order.id,
      status: "refunded",
      refunded: true,
      alreadyProcessed: true,
      amountRefundedCents: null,
    };
  }
  if (current === "completed") {
    return {
      ok: false,
      error: "Completed orders cannot be rejected.",
      code: "invalid_transition",
      status: 409,
      orderStatus: current,
    };
  }

  const sessionPaid = await checkoutLooksPaid(
    stripe,
    order.stripe_checkout_session_id,
  );
  const intentCaptured =
    Boolean(stripe && order.stripe_payment_intent_id) &&
    (await paymentIntentCaptured(stripe!, order.stripe_payment_intent_id!));
  const paidNow =
    isPaidLikeStatus(current) || sessionPaid.paid || intentCaptured;

  if (paidNow && !order.is_test) {
    if (current === "pending_payment") {
      // Payment landed before the webhook marked the order paid.
      const pi =
        order.stripe_payment_intent_id ?? sessionPaid.paymentIntentId;
      return refundPaidOrder(supabase, stripe, order, opts.actorId, {
        confirmRefund,
        paymentIntentId: pi,
        amountCents: sessionPaid.amountTotalCents,
      });
    }
    return refundPaidOrder(supabase, stripe, order, opts.actorId, {
      confirmRefund,
      paymentIntentId:
        order.stripe_payment_intent_id ?? sessionPaid.paymentIntentId,
      amountCents:
        sessionPaid.amountTotalCents ??
        (typeof order.total_cents === "number" ? order.total_cents : null),
    });
  }

  if (order.is_test && isPaidLikeStatus(current)) {
    return refundPaidOrder(supabase, stripe, order, opts.actorId, {
      confirmRefund: true,
      paymentIntentId: null,
      amountCents: null,
    });
  }

  await expireCheckoutIfOpen(stripe, order.stripe_checkout_session_id);

  // Re-check: customer may have paid while we expired the session.
  const reloaded = await loadOrder(supabase, order.id);
  if (!reloaded.ok) {
    return reloaded;
  }
  const afterExpire = reloaded.order;
  const afterStatus = afterExpire.status as OrderStatus;
  const afterCaptured =
    Boolean(stripe && afterExpire.stripe_payment_intent_id) &&
    (await paymentIntentCaptured(stripe!, afterExpire.stripe_payment_intent_id!));
  if (isPaidLikeStatus(afterStatus) || afterCaptured) {
    return refundPaidOrder(supabase, stripe, afterExpire, opts.actorId, {
      confirmRefund,
      paymentIntentId: afterExpire.stripe_payment_intent_id,
      amountCents:
        typeof afterExpire.total_cents === "number"
          ? afterExpire.total_cents
          : null,
    });
  }
  const paidAfterExpire = await checkoutLooksPaid(
    stripe,
    afterExpire.stripe_checkout_session_id,
  );
  if (paidAfterExpire.paid && !afterExpire.is_test) {
    return refundPaidOrder(supabase, stripe, afterExpire, opts.actorId, {
      confirmRefund,
      paymentIntentId: paidAfterExpire.paymentIntentId,
      amountCents: paidAfterExpire.amountTotalCents,
    });
  }

  return markCancelled(
    supabase,
    afterExpire,
    opts.actorId,
    "owner_reject_unpaid",
  );
}
