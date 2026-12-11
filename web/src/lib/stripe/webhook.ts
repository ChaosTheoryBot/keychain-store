import type Stripe from "stripe";
import { getStripe } from "./client";
import { getStripeEnv } from "./config";

export type WebhookVerifyResult =
  | { ok: true; event: Stripe.Event }
  | { ok: false; error: string; status: number };

/**
 * Verify Stripe webhook signature. Rejects unsigned / invalid payloads.
 * Never process fulfillment without a verified event.
 */
export function verifyStripeWebhook(
  rawBody: string | Buffer,
  signatureHeader: string | null,
): WebhookVerifyResult {
  const { webhookSecret } = getStripeEnv();
  if (!webhookSecret) {
    return {
      ok: false,
      error: "STRIPE_WEBHOOK_SECRET is not configured.",
      status: 503,
    };
  }
  if (!signatureHeader) {
    return {
      ok: false,
      error: "Missing Stripe-Signature header.",
      status: 400,
    };
  }

  const stripe = getStripe();
  if (!stripe) {
    return {
      ok: false,
      error: "Stripe is not configured.",
      status: 503,
    };
  }

  try {
    const event = stripe.webhooks.constructEvent(
      rawBody,
      signatureHeader,
      webhookSecret,
    );
    return { ok: true, event };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    return { ok: false, error: message, status: 400 };
  }
}

/**
 * Pure helper for tests: simulate signature verification decision without
 * calling Stripe crypto when given an injected construct function.
 */
export function verifyWithConstructor(
  constructEvent: (
    body: string | Buffer,
    sig: string,
    secret: string,
  ) => Stripe.Event,
  rawBody: string | Buffer,
  signatureHeader: string | null,
  webhookSecret: string | null,
): WebhookVerifyResult {
  if (!webhookSecret) {
    return {
      ok: false,
      error: "STRIPE_WEBHOOK_SECRET is not configured.",
      status: 503,
    };
  }
  if (!signatureHeader) {
    return {
      ok: false,
      error: "Missing Stripe-Signature header.",
      status: 400,
    };
  }
  try {
    const event = constructEvent(rawBody, signatureHeader, webhookSecret);
    return { ok: true, event };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    return { ok: false, error: message, status: 400 };
  }
}
