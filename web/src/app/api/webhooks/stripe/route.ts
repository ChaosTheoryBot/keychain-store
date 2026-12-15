import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { fulfillPaidCheckout } from "@/lib/orders/fulfillment";
import { shippingFromStripeCheckout } from "@/lib/orders/shipping-address";
import { createServiceRoleClient } from "@/lib/supabase/admin";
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

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as SessionWithShipping;
    const orderId =
      session.metadata?.order_id ?? session.client_reference_id ?? null;

    if (!orderId) {
      return NextResponse.json(
        { error: "Missing order_id on session" },
        { status: 400 },
      );
    }

    const shippingDetails =
      session.collected_information?.shipping_details ??
      session.shipping_details ??
      null;

    if (shippingDetails?.address) {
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

    const paymentIntentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null;

    const result = await fulfillPaidCheckout(service, {
      stripeEventId: event.id,
      stripeEventType: event.type,
      checkoutSessionId: session.id,
      paymentIntentId,
      amountTotalCents: session.amount_total ?? 0,
      currency: session.currency ?? "usd",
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

  // Acknowledge other events without side effects (receipts handled by Stripe).
  await service.from("stripe_webhook_events").upsert({
    id: event.id,
    type: event.type,
    metadata: { acknowledged: true },
  });

  return NextResponse.json({ received: true });
}
