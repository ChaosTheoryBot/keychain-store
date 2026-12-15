import { NextResponse } from "next/server";
import type Stripe from "stripe";
import {
  cancelPendingCheckoutOrder,
  fulfillPaidCheckout,
  isCheckoutPaymentFulfilled,
  markOrderRefunded,
} from "@/lib/orders/fulfillment";
import { shippingFromStripeCheckout } from "@/lib/orders/shipping-address";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import {
  amountsFromCheckoutSession,
  orderIdFromCheckoutSession,
} from "@/lib/stripe/session-amounts";
import { verifyStripeWebhook } from "@/lib/stripe/webhook";

export const dynamic = "force-dynamic";

type SessionWithShipping = Stripe.Checkout.Session & {
  collected_information?: {
    shipping_details?: {
      name?: string | null;
      address?: Stripe.Address | null;
    } | null;
  } | null;
  shipping_details?: {
    name?: string | null;
    address?: Stripe.Address | null;
  } | null;
};

function extractShippingDetails(session: Stripe.Checkout.Session) {
  const s = session as SessionWithShipping;
  return (
    s.collected_information?.shipping_details ?? s.shipping_details ?? null
  );
}

async function persistShippingFromSession(
  service: NonNullable<ReturnType<typeof createServiceRoleClient>>,
  session: Stripe.Checkout.Session,
  orderId: string,
) {
  const shippingDetails = extractShippingDetails(session);
  if (!shippingDetails?.address) return;

  const normalized = shippingFromStripeCheckout({
    name: shippingDetails.name,
    phone: session.customer_details?.phone ?? null,
    address: shippingDetails.address,
  });

  await service
    .from("orders")
    .update({
      shipping_address: normalized,
      email:
        session.customer_details?.email ??
        session.customer_email ??
        undefined,
    })
    .eq("id", orderId)
    .eq("status", "pending_payment");
}

async function handleCheckoutPaid(
  service: NonNullable<ReturnType<typeof createServiceRoleClient>>,
  event: Stripe.Event,
  session: Stripe.Checkout.Session,
) {
  const orderId = orderIdFromCheckoutSession(session);
  if (!orderId) {
    return NextResponse.json(
      { error: "Missing order_id on session" },
      { status: 400 },
    );
  }

  if (!isCheckoutPaymentFulfilled(session.payment_status)) {
    // Delayed methods: completed can arrive while still unpaid — wait for
    // checkout.session.async_payment_succeeded before fulfilling.
    await service.from("stripe_webhook_events").upsert({
      id: event.id,
      type: event.type,
      order_id: orderId,
      metadata: {
        note: "skipped_unpaid",
        payment_status: session.payment_status,
      },
    });
    return NextResponse.json({
      received: true,
      deferred: true,
      payment_status: session.payment_status,
      orderId,
    });
  }

  await persistShippingFromSession(service, session, orderId);

  const amounts = amountsFromCheckoutSession(session);
  const result = await fulfillPaidCheckout(service, {
    stripeEventId: event.id,
    stripeEventType: event.type,
    checkoutSessionId: session.id,
    paymentIntentId: amounts.paymentIntentId,
    amountTotalCents: amounts.amountTotalCents,
    amountSubtotalCents: amounts.amountSubtotalCents,
    shippingCents: amounts.shippingCents,
    taxCents: amounts.taxCents,
    currency: amounts.currency,
    orderId,
    rawEvent: event,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: 500 },
    );
  }

  return NextResponse.json({
    received: true,
    orderId: result.orderId,
    alreadyProcessed: result.alreadyProcessed,
    jobsQueued: result.jobsQueued,
  });
}

async function handleCheckoutCancel(
  service: NonNullable<ReturnType<typeof createServiceRoleClient>>,
  event: Stripe.Event,
  session: Stripe.Checkout.Session,
  reason: string,
) {
  const orderId = orderIdFromCheckoutSession(session);
  if (!orderId) {
    return NextResponse.json(
      { error: "Missing order_id on session" },
      { status: 400 },
    );
  }

  const result = await cancelPendingCheckoutOrder(service, {
    stripeEventId: event.id,
    stripeEventType: event.type,
    orderId,
    checkoutSessionId: session.id,
    reason,
    rawEvent: event,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: 500 },
    );
  }

  return NextResponse.json({
    received: true,
    orderId: result.orderId,
    alreadyProcessed: result.alreadyProcessed,
    status: result.status,
  });
}

/**
 * Stripe webhook — signature verified, idempotent order fulfillment.
 * Orders are marked paid only after payment is confirmed here.
 * Never fulfill from the client success page.
 */
export async function POST(request: Request) {
  const service = createServiceRoleClient();
  if (!service) {
    return NextResponse.json(
      { error: "Service role not configured" },
      { status: 503 },
    );
  }

  const signature = request.headers.get("stripe-signature");
  const rawBody = Buffer.from(await request.arrayBuffer());

  const verified = verifyStripeWebhook(rawBody, signature);
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.error },
      { status: verified.status },
    );
  }

  const event = verified.event;

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      return handleCheckoutPaid(service, event, session);
    }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      return handleCheckoutCancel(
        service,
        event,
        session,
        "async_payment_failed",
      );
    }
    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      return handleCheckoutCancel(service, event, session, "session_expired");
    }
    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      const paymentIntentId =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id ?? null;
      const orderId =
        charge.metadata?.order_id ??
        (typeof charge.metadata?.orderId === "string"
          ? charge.metadata.orderId
          : null);

      const result = await markOrderRefunded(service, {
        stripeEventId: event.id,
        stripeEventType: event.type,
        paymentIntentId,
        orderId,
        amountRefundedCents: charge.amount_refunded ?? null,
        rawEvent: event,
      });

      if (!result.ok) {
        // Unknown charge (no matching order) — acknowledge so Stripe stops retrying.
        if (result.code === "order_not_found") {
          await service.from("stripe_webhook_events").upsert({
            id: event.id,
            type: event.type,
            metadata: {
              acknowledged: true,
              note: "refund_no_matching_order",
              paymentIntentId,
            },
          });
          return NextResponse.json({ received: true, unmatched: true });
        }
        return NextResponse.json(
          { error: result.error, code: result.code },
          { status: 500 },
        );
      }

      return NextResponse.json({
        received: true,
        orderId: result.orderId,
        alreadyProcessed: result.alreadyProcessed,
        status: result.status,
      });
    }
    default: {
      await service.from("stripe_webhook_events").upsert({
        id: event.id,
        type: event.type,
        metadata: { acknowledged: true },
      });
      return NextResponse.json({ received: true });
    }
  }
}
