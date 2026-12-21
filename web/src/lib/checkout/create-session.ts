import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { CUSTOM_QUOTE_MIN_QTY, catalogTierRows } from "@/config/pricing-2d";
import {
  groupedQuantities,
  identicalDesignKey,
} from "@/lib/pricing/design-groups";
import { getCheckoutShippingOptions } from "@/config/shipping-rates";
import {
  configurationInputSchema,
  stripPersonalizationFields,
  validateConfiguration,
  type ConfigurationInput,
  type ProductConstraints,
} from "./configuration";
import {
  canAttachDesignToCheckout,
  ignoreClientPriceFields,
} from "@/lib/checkout/design-access";
import { verifyGuestCheckoutToken } from "@/lib/checkout/guest-token";
import { quotePrice } from "@/lib/pricing/engine";
import { loadPricingDiscounts } from "@/lib/pricing/load";
import {
  applyOwnerTestQuote,
  isOwnerTestCheckout,
  ownerTestLineTotals,
} from "@/lib/pricing/owner-test-order";
import { getStripe } from "@/lib/stripe/client";
import { assertStripeSafeForEnvironment, getStripeEnv } from "@/lib/stripe/config";
import {
  PRODUCTION_SITE_ORIGIN,
  getConfiguredSiteUrl,
} from "@/lib/env";
import type { SessionUser } from "@/lib/auth/guards";
import { loadAvailableFilaments } from "@/lib/studio/load-filaments";
import {
  cartLineToConfiguration,
  type CheckoutLineInput,
} from "./cart-line-configuration";
import { assertStoreNozzle } from "@/config/nozzle";

export type { CheckoutLineInput };

export type CreateCheckoutInput = {
  email: string;
  createAccount?: boolean;
  guestToken?: string | null;
  shippingAddress?: Record<string, unknown> | null;
  notes?: string | null;
  /** Multi-line cart. Prefer this over single `configuration`. */
  lines?: CheckoutLineInput[];
  /** Legacy single-line payload — still accepted. */
  configuration?: unknown;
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
  const configured = getConfiguredSiteUrl();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      return configured.replace(/\/$/, "");
    }
  }
  if (process.env.NODE_ENV === "production") {
    return PRODUCTION_SITE_ORIGIN;
  }
  return "http://localhost:3000";
}

function normalizeLines(input: CreateCheckoutInput): unknown[] {
  if (Array.isArray(input.lines) && input.lines.length > 0) {
    const shipping =
      input.shippingAddress && typeof input.shippingAddress === "object"
        ? input.shippingAddress
        : null;
    return input.lines.map((line) => cartLineToConfiguration(line, shipping));
  }
  if (input.configuration != null) {
    return [input.configuration];
  }
  return [];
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

  const nozzle = assertStoreNozzle(opts.input);
  if (!nozzle.ok) {
    return {
      ok: false,
      error: nozzle.error,
      code: nozzle.code,
      status: 400,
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

  const rawLines = normalizeLines(opts.input);
  if (rawLines.length === 0) {
    return {
      ok: false,
      error: "Cart is empty.",
      code: "empty_cart",
      status: 400,
    };
  }

  const shippingFromClient =
    opts.input.shippingAddress &&
    typeof opts.input.shippingAddress === "object"
      ? opts.input.shippingAddress
      : (() => {
          const first = rawLines[0];
          if (first && typeof first === "object") {
            const sa = (first as Record<string, unknown>).shippingAddress;
            if (sa && typeof sa === "object") return sa as Record<string, unknown>;
          }
          return {};
        })();

  type PreparedLine = {
    config: ConfigurationInput;
    validated: ReturnType<typeof validateConfiguration>;
    quote: Extract<ReturnType<typeof quotePrice>, { ok: true }>["quote"];
    productId: string;
    productName: string;
    productConfigurationId: string | null;
  };

  const prepared: PreparedLine[] = [];
  const filaments = await loadAvailableFilaments(supabase);
  let productCache: {
    id: string;
    name: string;
    constraints: ProductConstraints | null;
    productConfigurationId: string | null;
  } | null = null;

  for (const raw of rawLines) {
    const nozzle = assertStoreNozzle(raw);
    if (!nozzle.ok) {
      return {
        ok: false,
        error: nozzle.error,
        code: nozzle.code,
        status: 400,
      };
    }
    const stripped = stripPersonalizationFields(
      ignoreClientPriceFields(raw),
    );
    if (!stripped.ok) {
      return {
        ok: false,
        error: "Personalization is not available.",
        code: "personalization_not_supported",
        issues: stripped.issues,
        status: 400,
      };
    }

    let config: ConfigurationInput;
    try {
      config = configurationInputSchema.parse(stripped.value);
    } catch {
      return {
        ok: false,
        error: "Invalid product configuration.",
        code: "invalid_configuration",
        status: 400,
      };
    }

    if (config.quantity >= CUSTOM_QUOTE_MIN_QTY) {
      return {
        ok: false,
        error:
          "A design has 250+ identical keychains — request a custom quote (no Stripe checkout).",
        code: "custom_quote_required",
        status: 400,
      };
    }

    if (!productCache || productCache.id !== config.productId) {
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

      productCache = {
        id: product.id as string,
        name: product.name as string,
        constraints,
        productConfigurationId,
      };
    }

    const validated = validateConfiguration(
      config,
      productCache.constraints,
      filaments,
    );
    if (!validated.ok) {
      return {
        ok: false,
        error: "Unsupported configuration combination.",
        code: "unsupported_combination",
        issues: validated.issues,
        status: 400,
      };
    }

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

    prepared.push({
      config,
      validated,
      quote: {
        tierId: "",
        tierName: "",
        quantity: config.quantity,
        unitPriceCents: 0,
        nfcSurchargeCents: 0,
        complexitySurchargeCents: 0,
        lineSubtotalCents: 0,
        discountCents: 0,
        discountName: null,
        totalCents: 0,
        currency: "usd",
      },
      productId: productCache.id,
      productName: productCache.name,
      productConfigurationId: productCache.productConfigurationId,
    });
  }

  const groupQty = groupedQuantities(
    prepared.map((line, index) => ({
      designId: line.config.designId,
      shape: line.config.shape,
      holePlacement: line.config.holePlacement,
      cornerRoundness: line.config.cornerRoundness,
      quantity: line.config.quantity,
      lineKey: String(index),
    })),
  );

  for (const [index, line] of prepared.entries()) {
    const identity = {
      designId: line.config.designId,
      shape: line.config.shape,
      holePlacement: line.config.holePlacement,
      cornerRoundness: line.config.cornerRoundness,
      lineKey: String(index),
    };
    const tierQuantity = groupQty.get(identicalDesignKey(identity)) ?? line.config.quantity;
    if (tierQuantity >= CUSTOM_QUOTE_MIN_QTY) {
      return {
        ok: false,
        error:
          "A design has 250+ identical keychains — request a custom quote (no Stripe checkout).",
        code: "custom_quote_required",
        status: 400,
      };
    }

    const discounts = await loadPricingDiscounts(supabase, line.productId);
    const quoted = quotePrice(
      catalogTierRows(line.productId),
      {
        productId: line.productId,
        quantity: tierQuantity,
        nfcEnabled: line.config.nfc.enabled,
        complexity: line.validated.complexity,
        discountCode: line.config.discountCode,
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

    const perUnit =
      quoted.quote.unitPriceCents +
      quoted.quote.nfcSurchargeCents +
      quoted.quote.complexitySurchargeCents;
    const lineSubtotalCents = perUnit * line.config.quantity;
    const discountCents = Math.min(
      quoted.quote.discountCents > 0
        ? Math.round(
            (quoted.quote.discountCents * line.config.quantity) / tierQuantity,
          )
        : 0,
      lineSubtotalCents,
    );
    line.quote = {
      ...quoted.quote,
      quantity: line.config.quantity,
      lineSubtotalCents,
      discountCents,
      totalCents: lineSubtotalCents - discountCents,
    };
  }

  // Owner is profiles.role === "owner", same check the rest of the app uses.
  // Never trust a client price. Guests and customers keep catalog quotes.
  const ownerTest = isOwnerTestCheckout(opts.user?.role);
  if (ownerTest) {
    const totals = ownerTestLineTotals(prepared.length);
    prepared.forEach((line, index) => {
      line.quote = applyOwnerTestQuote(line.quote, totals[index] ?? 0);
    });
  }

  const shippingCents = 0;
  const subtotalCents = prepared.reduce(
    (sum, p) => sum + p.quote.lineSubtotalCents - p.quote.discountCents,
    0,
  );
  const totalCents = subtotalCents + shippingCents;

  const userId = opts.user?.id ?? null;
  const writer = opts.serviceClient;
  const orderNotes =
    opts.input.notes?.trim() ||
    prepared
      .map((p) => p.config.notes)
      .filter(Boolean)
      .join(" · ") ||
    null;

  const { data: order, error: orderErr } = await writer
    .from("orders")
    .insert({
      user_id: userId,
      email,
      status: "pending_payment",
      currency: "usd",
      subtotal_cents: subtotalCents,
      shipping_cents: shippingCents,
      tax_cents: 0,
      total_cents: totalCents,
      shipping_address: shippingFromClient,
      notes: orderNotes,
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

  for (const line of prepared) {
    const unitPriceWithSurcharges =
      line.quote.unitPriceCents +
      line.quote.nfcSurchargeCents +
      line.quote.complexitySurchargeCents;

    const { data: orderItem, error: itemErr } = await writer
      .from("order_items")
      .insert({
        order_id: order.id,
        design_id: line.config.designId ?? null,
        product_id: line.productId,
        product_configuration_id: line.productConfigurationId,
        quantity: line.config.quantity,
        unit_price_cents: unitPriceWithSurcharges,
        configuration_snapshot: {
          ...line.validated.snapshot,
          pricing: line.quote,
          pivot: "2d_makerworld",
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

    if (line.config.nfc.enabled) {
      await writer.from("nfc_configs").insert({
        order_item_id: orderItem.id,
        enabled: true,
        target_url: line.config.nfc.targetUrl?.trim() ?? null,
        mount_type:
          line.config.nfc.mountType === "none"
            ? "surface"
            : line.config.nfc.mountType,
      });
    }
  }

  const origin = siteOrigin();
  const successUrl = `${origin}/checkout/success?order_id=${order.id}&token=${order.public_token}&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${origin}/checkout/cancel?order_id=${order.id}`;

  const stripeLineItems: Stripe.Checkout.SessionCreateParams.LineItem[] =
    prepared
      .map((line) => {
        const lineTotal =
          line.quote.lineSubtotalCents - line.quote.discountCents;
        const nfcBit = line.config.nfc.enabled ? " + NFC" : "";
        return {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: lineTotal,
            // Exclusive: Stripe Tax adds tax on top when registrations exist.
            tax_behavior: "exclusive" as const,
            product_data: {
              name: `${line.productName}${nfcBit}`,
              description: `Qty ${line.config.quantity} · ${line.quote.tierName}`,
              metadata: {
                order_id: order.id,
                product_id: line.productId,
                design_id: line.config.designId ?? "",
              },
            },
          },
        };
      })
      // Stripe rejects $0 line items. Owner extra lines stay on the order.
      .filter((item) => (item.price_data?.unit_amount ?? 0) > 0);

  const shippingOptions: Stripe.Checkout.SessionCreateParams.ShippingOption[] =
    getCheckoutShippingOptions().map((opt) => ({
      shipping_rate_data: {
        type: "fixed_amount",
        fixed_amount: {
          // Owner test checkout must land on $0.50, so shipping is $0.
          amount: ownerTest ? 0 : opt.amountCents,
          currency: "usd",
        },
        display_name: opt.displayName,
        delivery_estimate: {
          minimum: { unit: "business_day", value: opt.minBusinessDays },
          maximum: { unit: "business_day", value: opt.maxBusinessDays },
        },
        metadata: { shipping_option_id: opt.id },
      },
    }));

  let session: Stripe.Checkout.Session;
  try {
    // Omit payment_method_types so Dashboard dynamic payment methods apply.
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        customer_email: email,
        client_reference_id: order.id,
        success_url: successUrl,
        cancel_url: cancelUrl,
        shipping_address_collection: {
          allowed_countries: ["US", "CA"],
        },
        shipping_options: shippingOptions,
        phone_number_collection: { enabled: true },
        // Collects tax only in jurisdictions with an active Stripe Tax registration.
        // Owner test orders skip tax so the charge stays at the $0.50 total.
        automatic_tax: { enabled: !ownerTest },
        // Informational only — do not set consent_collection.terms_of_service
        // (that path needs a Dashboard Terms URL). custom_text.submit is enough.
        custom_text: {
          submit: {
            message:
              "Custom made, all sales final. Items are made to order and non-returnable. Review your design preview and NFC URL before paying.",
          },
        },
        line_items: stripeLineItems,
        metadata: {
          order_id: order.id,
          public_token: order.public_token,
          line_count: String(prepared.length),
        },
        payment_intent_data: {
          receipt_email: email,
          metadata: {
            order_id: order.id,
          },
        },
      },
      {
        // Retries / double-clicks must not create duplicate Checkout Sessions.
        idempotencyKey: `checkout_order_${order.id}`,
      },
    );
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
      lineCount: prepared.length,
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
