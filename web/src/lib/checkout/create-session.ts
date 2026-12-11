import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import {
  configurationInputSchema,
  validateConfiguration,
  type ConfigurationInput,
  type ProductConstraints,
} from "./configuration";
import {
  canAttachDesignToCheckout,
  ignoreClientPriceFields,
} from "@/lib/checkout/design-access";
import { verifyGuestCheckoutToken } from "@/lib/checkout/guest-token";
import { assertMinOrderSubtotal, quotePrice } from "@/lib/pricing/engine";
import { loadPricingDiscounts, loadPricingTiers } from "@/lib/pricing/load";
import { getStripe } from "@/lib/stripe/client";
import { assertStripeSafeForEnvironment, getStripeEnv } from "@/lib/stripe/config";
import type { SessionUser } from "@/lib/auth/guards";

export type CreateCheckoutInput = {
  configuration: unknown;
  email: string;
  createAccount?: boolean;
  /** Required for guest checkout when no authenticated session. */
  guestToken?: string | null;
};

export type CreateCheckoutResult =
  | {
      ok: true;
      orderId: string;
      publicToken: string;
      checkoutUrl: string;
      sessionId: string;
      quoteTotalCents: number;
    }
  | { ok: false; error: string; code: string; issues?: unknown; status: number };

function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(
    /\/$/,
    "",
  );
}

export async function createCheckoutSession(
  supabase: SupabaseClient,
  opts: {
    input: CreateCheckoutInput;
    user: SessionUser | null;
    serviceClient: SupabaseClient;
  },
): Promise<CreateCheckoutResult> {
  const safety = assertStripeSafeForEnvironment();
  if (!safety.ok) {
    return {
      ok: false,
      error: safety.error ?? "Stripe not configured",
      code: "stripe_not_configured",
      status: 503,
    };
  }

  const stripe = getStripe();
  if (!stripe) {
    return {
      ok: false,
      error: "Stripe client unavailable",
      code: "stripe_not_configured",
      status: 503,
    };
  }

  const email = opts.input.email.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return {
      ok: false,
      error: "A valid email is required for checkout.",
      code: "invalid_email",
      status: 400,
    };
  }

  // Require signed-in session or a valid short-lived guest token.
  if (!opts.user?.id) {
    const guest = verifyGuestCheckoutToken(opts.input.guestToken, { email });
    if (!guest.ok) {
      return {
        ok: false,
        error: guest.error,
        code: guest.code,
        status: guest.code === "guest_token_required" ? 401 : 400,
      };
    }
  }

  let config: ConfigurationInput;
  try {
    // Never trust client price/product money fields — strip then re-quote from DB.
    config = configurationInputSchema.parse(
      ignoreClientPriceFields(opts.input.configuration),
    );
  } catch {
    return {
      ok: false,
      error: "Invalid product configuration.",
      code: "invalid_configuration",
      status: 400,
    };
  }

  const { data: product } = await supabase
    .from("products")
    .select("id, slug, name, is_active, base_price_cents")
    .eq("id", config.productId)
    .maybeSingle();

  if (!product?.is_active) {
    return {
      ok: false,
      error: "Product not found or inactive.",
      code: "product_not_found",
      status: 404,
    };
  }

  let constraints: ProductConstraints | null = null;
  let productConfigurationId = config.productConfigurationId ?? null;

  if (productConfigurationId) {
    const { data: pc } = await supabase
      .from("product_configurations")
      .select("id, constraints, is_active")
      .eq("id", productConfigurationId)
      .eq("product_id", product.id)
      .maybeSingle();
    if (!pc?.is_active) {
      return {
        ok: false,
        error: "Product configuration not found.",
        code: "config_not_found",
        status: 404,
      };
    }
    constraints = (pc.constraints ?? null) as ProductConstraints | null;
  } else {
    const { data: pc } = await supabase
      .from("product_configurations")
      .select("id, constraints")
      .eq("product_id", product.id)
      .eq("is_default", true)
      .eq("is_active", true)
      .maybeSingle();
    productConfigurationId = pc?.id ?? null;
    constraints = (pc?.constraints ?? null) as ProductConstraints | null;
  }

  const validated = validateConfiguration(config, constraints);
  if (!validated.ok) {
    return {
      ok: false,
      error: "Unsupported configuration combination.",
      code: "unsupported_combination",
      issues: validated.issues,
      status: 400,
    };
  }

  // Design attachment: guests cannot use another user's design.
  if (config.designId) {
    const { data: design } = await supabase
      .from("designs")
      .select("id, user_id, status")
      .eq("id", config.designId)
      .maybeSingle();
    const attach = canAttachDesignToCheckout({
      designId: config.designId,
      user: opts.user,
      designOwnerId: (design?.user_id as string | null | undefined) ?? null,
    });
    if (!attach.ok) {
      return {
        ok: false,
        error: attach.error,
        code: attach.code,
        status: attach.status,
      };
    }
  }

  const tiers = await loadPricingTiers(supabase, product.id);
  const discounts = await loadPricingDiscounts(supabase, product.id);
  const quoted = quotePrice(
    tiers,
    {
      productId: product.id,
      quantity: config.quantity,
      nfcEnabled: config.nfc.enabled,
      namePersonalizationEnabled: Boolean(
        (config as { namePersonalization?: { enabled?: boolean } })
          .namePersonalization?.enabled,
      ),
      complexity: validated.complexity,
      discountCode: config.discountCode,
    },
    discounts,
  );

  if (!quoted.ok) {
    return {
      ok: false,
      error: quoted.error,
      code: quoted.code,
      status: 400,
    };
  }

  const quote = quoted.quote;
  const minCheck = assertMinOrderSubtotal(quote.lineSubtotalCents);
  if (!minCheck.ok) {
    return {
      ok: false,
      error: minCheck.error ?? "Minimum order subtotal not met",
      code: minCheck.code ?? "min_order_subtotal",
      status: 400,
    };
  }
  const shippingCents = 0; // Shipping separate; collected later / Phase 5 rates.
  const totalCents = quote.totalCents + shippingCents;

  const userId = opts.user?.id ?? null;
  const writer = opts.serviceClient;

  const { data: order, error: orderErr } = await writer
    .from("orders")
    .insert({
      user_id: userId,
      email,
      status: "pending_payment",
      currency: "usd",
      subtotal_cents: quote.lineSubtotalCents,
      shipping_cents: shippingCents,
      tax_cents: 0,
      total_cents: totalCents,
      shipping_address: {},
      notes: config.notes || null,
    })
    .select("id, public_token")
    .single();

  if (orderErr || !order) {
    return {
      ok: false,
      error: orderErr?.message ?? "Failed to create order",
      code: "order_create_failed",
      status: 500,
    };
  }

  const unitPriceWithSurcharges =
    quote.unitPriceCents +
    quote.nameSurchargeCents +
    quote.nfcSurchargeCents +
    quote.complexitySurchargeCents;

  const { data: orderItem, error: itemErr } = await writer
    .from("order_items")
    .insert({
      order_id: order.id,
      design_id: config.designId ?? null,
      product_id: product.id,
      product_configuration_id: productConfigurationId,
      quantity: config.quantity,
      unit_price_cents: unitPriceWithSurcharges,
      configuration_snapshot: {
        ...validated.snapshot,
        pricing: quote,
      },
    })
    .select("id")
    .single();

  if (itemErr || !orderItem) {
    await writer.from("orders").delete().eq("id", order.id);
    return {
      ok: false,
      error: itemErr?.message ?? "Failed to create order item",
      code: "order_item_failed",
      status: 500,
    };
  }

  if (config.nfc.enabled) {
    await writer.from("nfc_configs").insert({
      order_item_id: orderItem.id,
      enabled: true,
      target_url: config.nfc.targetUrl?.trim() ?? null,
      mount_type: config.nfc.mountType === "none" ? "surface" : config.nfc.mountType,
    });
  }

  const origin = siteOrigin();
  const successUrl = `${origin}/checkout/success?order_id=${order.id}&token=${order.public_token}&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${origin}/configure?canceled=1&order_id=${order.id}`;

  const lineName = `${product.name}${config.nfc.enabled ? " + NFC" : ""}`;
  const descriptionParts = [
    `Qty ${config.quantity}`,
    config.shape,
    `${config.size.widthMm}×${config.size.heightMm}×${config.size.thicknessMm}mm`,
  ];

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: email,
      client_reference_id: order.id,
      success_url: successUrl,
      cancel_url: cancelUrl,
      shipping_address_collection: {
        allowed_countries: ["US", "CA"],
      },
      phone_number_collection: { enabled: true },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: totalCents,
            product_data: {
              name: lineName,
              description: descriptionParts.join(" · "),
              metadata: {
                order_id: order.id,
                product_id: product.id,
              },
            },
          },
        },
      ],
      metadata: {
        order_id: order.id,
        public_token: order.public_token,
        product_id: product.id,
      },
      payment_intent_data: {
        metadata: {
          order_id: order.id,
        },
      },
    });
  } catch (err) {
    await writer.from("orders").delete().eq("id", order.id);
    const message = err instanceof Error ? err.message : "Stripe session failed";
    return {
      ok: false,
      error: message,
      code: "stripe_session_failed",
      status: 502,
    };
  }

  if (!session.url) {
    await writer.from("orders").delete().eq("id", order.id);
    return {
      ok: false,
      error: "Stripe did not return a checkout URL.",
      code: "stripe_session_failed",
      status: 502,
    };
  }

  await writer
    .from("orders")
    .update({ stripe_checkout_session_id: session.id })
    .eq("id", order.id);

  await writer.from("audit_logs").insert({
    actor_id: userId,
    action: "checkout.session_created",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      sessionId: session.id,
      mode: getStripeEnv().mode,
      totalCents,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    publicToken: order.public_token,
    checkoutUrl: session.url,
    sessionId: session.id,
    quoteTotalCents: totalCents,
  };
}
