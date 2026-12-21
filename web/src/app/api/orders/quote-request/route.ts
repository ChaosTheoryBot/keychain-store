import { NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { CUSTOM_QUOTE_MIN_QTY, NFC_SURCHARGE_CENTS } from "@/config/pricing-2d";
import { validateNfcUrl } from "@/lib/checkout/configuration";
import {
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
} from "@/lib/checkout/rate-limit";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { groupedQuantities, identicalDesignKey } from "@/lib/pricing/design-groups";
import { STORE_NOZZLE_MM, assertStoreNozzle } from "@/config/nozzle";

export const dynamic = "force-dynamic";

const NFC_URL_MAX = 2048;

const shippingSchema = z.object({
  name: z.string().min(1).max(120),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).nullable().optional(),
  city: z.string().min(1).max(100),
  state: z.string().max(50),
  postal: z.string().min(1).max(20),
  country: z.string().min(2).max(2),
});

const lineSchema = z.object({
  designId: z.string().uuid().nullable().optional(),
  quantity: z.number().int().min(1).max(500),
  nfcEnabled: z.boolean(),
  nfcUrl: z.string().max(NFC_URL_MAX).nullable().optional(),
  notes: z.string().max(500).optional(),
  shape: z.string().max(32).optional(),
  cornerRoundness: z.number().min(0).max(1).optional(),
  holePlacement: z.string().max(32).optional(),
  nozzleMm: z.number().positive().optional(),
});

const bodySchema = z
  .object({
    email: z.string().email().max(254),
    shipping: shippingSchema,
    notes: z.string().max(500).optional(),
    lines: z.array(lineSchema).min(1).max(20).optional(),
    // Legacy single-line fields
    designId: z.string().uuid().nullable().optional(),
    quantity: z.number().int().min(1).max(500).optional(),
    nfcEnabled: z.boolean().optional(),
    nfcUrl: z.string().max(NFC_URL_MAX).nullable().optional(),
    // Honeypot — bots fill this; humans leave it empty.
    website: z.string().max(200).optional(),
    nozzleMm: z.number().positive().optional(),
  })
  .refine(
    (b) =>
      (b.lines && b.lines.length > 0) ||
      (b.quantity != null && b.nfcEnabled != null),
    { message: "lines or quantity required" },
  );

function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip");
}

/**
 * 250+ identical keychains of one design → custom quote request (no Stripe).
 * Creates one order with one order_item per quote line.
 */
export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(raw);
  } catch {
    return NextResponse.json(
      { error: "Invalid quote request", code: "invalid_body" },
      { status: 400 },
    );
  }

  const nozzle = assertStoreNozzle(raw);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }

  // Silent honeypot: pretend success without writing.
  if (parsed.website?.trim()) {
    return NextResponse.json({
      ok: true,
      orderId: "00000000-0000-0000-0000-000000000000",
      publicToken: "ok",
    });
  }

  const email = parsed.email.trim().toLowerCase();
  const ip = clientIp(request);
  const rateKeys = [
    `quote:email:${email}`,
    ...(ip ? [`quote:ip:${ip}`] : []),
  ];
  const rateOpts = { windowMs: 60_000, maxAttempts: 5 };
  for (const key of rateKeys) {
    const decision = evaluateCheckoutRateLimit(key, Date.now(), rateOpts);
    if (!decision.allowed) {
      return NextResponse.json(
        {
          error: "Too many quote requests. Please wait and try again.",
          code: "rate_limited",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)),
          },
        },
      );
    }
  }

  const lines =
    parsed.lines && parsed.lines.length > 0
      ? parsed.lines
      : [
          {
            designId: parsed.designId,
            quantity: parsed.quantity!,
            nfcEnabled: parsed.nfcEnabled!,
            nfcUrl: parsed.nfcUrl,
            notes: parsed.notes,
          },
        ];

  const groups = groupedQuantities(
    lines.map((line, index) => ({
      designId: line.designId,
      shape: line.shape,
      holePlacement: line.holePlacement,
      cornerRoundness: line.cornerRoundness,
      quantity: line.quantity,
      lineKey: String(index),
    })),
  );
  const hasQuoteDesign = lines.some((line, index) => {
    const qty =
      groups.get(
        identicalDesignKey({
          designId: line.designId,
          shape: line.shape,
          holePlacement: line.holePlacement,
          cornerRoundness: line.cornerRoundness,
          lineKey: String(index),
        }),
      ) ?? line.quantity;
    return qty >= CUSTOM_QUOTE_MIN_QTY;
  });
  if (!hasQuoteDesign) {
    return NextResponse.json(
      {
        error:
          "Custom quotes start at 250 identical keychains of one design.",
        code: "quote_quantity_too_low",
      },
      { status: 400 },
    );
  }

  for (const line of lines) {
    if (!line.nfcEnabled) continue;
    const urlIssue = validateNfcUrl(line.nfcUrl);
    if (urlIssue) {
      return NextResponse.json(
        { error: urlIssue.message, code: urlIssue.code },
        { status: 400 },
      );
    }
  }

  for (const key of rateKeys) {
    recordCheckoutAttempt(key, Date.now(), { windowMs: rateOpts.windowMs });
  }

  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;

  if (!configured) {
    return NextResponse.json({
      ok: true,
      orderId: "00000000-0000-0000-0000-000000000099",
      publicToken: "dev-quote-token",
      mode: "dev_only_local",
    });
  }

  const service = createServiceRoleClient();
  if (!service) {
    return NextResponse.json(
      {
        error: "Server is missing SUPABASE_SERVICE_ROLE_KEY required for quote requests.",
        code: "service_role_missing",
      },
      { status: 503 },
    );
  }

  const lineNotes = lines
    .map((line, i) => {
      const nfcNote = line.nfcEnabled
        ? `NFC +${NFC_SURCHARGE_CENTS}¢/ea → ${line.nfcUrl}`
        : "NFC off";
      return `Line ${i + 1}: qty ${line.quantity}, ${nfcNote}`;
    })
    .join(" · ");

  const notes = [
    "[QUOTE REQUEST]",
    `${lines.length} line(s)`,
    lineNotes,
    parsed.notes?.trim() || null,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 4000);

  const { data: order, error: orderErr } = await service
    .from("orders")
    .insert({
      user_id: user?.id ?? null,
      email,
      status: "pending_payment",
      currency: "usd",
      subtotal_cents: 0,
      shipping_cents: 0,
      tax_cents: 0,
      total_cents: 0,
      shipping_address: parsed.shipping,
      notes,
    })
    .select("id, public_token")
    .single();

  if (orderErr || !order) {
    return NextResponse.json(
      { error: orderErr?.message ?? "Could not create quote request", code: "order_create_failed" },
      { status: 500 },
    );
  }

  for (const line of lines) {
    const safeNfcUrl =
      line.nfcEnabled && line.nfcUrl ? line.nfcUrl.trim() : null;
    const { data: item, error: itemErr } = await service
      .from("order_items")
      .insert({
        order_id: order.id,
        design_id: line.designId ?? null,
        product_id: DEFAULT_PRODUCT_ID,
        quantity: line.quantity,
        unit_price_cents: 0,
        configuration_snapshot: {
          pivot: "2d_makerworld",
          quoteRequest: true,
          quantity: line.quantity,
          text: "",
          nfc: {
            enabled: line.nfcEnabled,
            targetUrl: safeNfcUrl,
          },
          notes: line.notes ?? null,
          shipping: parsed.shipping,
          shape: line.shape,
          cornerRoundness: line.cornerRoundness,
          holePlacement: line.holePlacement,
          nozzleMm: STORE_NOZZLE_MM,
        },
      })
      .select("id")
      .single();

    if (itemErr || !item) {
      await service.from("orders").delete().eq("id", order.id);
      return NextResponse.json(
        { error: itemErr?.message ?? "Could not create quote line", code: "order_item_failed" },
        { status: 500 },
      );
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
    actor_id: user?.id ?? null,
    action: "order.quote_requested",
    entity_type: "order",
    entity_id: order.id,
    metadata: {
      lineCount: lines.length,
      quantities: lines.map((l) => l.quantity),
    },
  });

  try {
    const supabase = await createClient();
    await supabase.from("customer_messages").insert({
      user_id: user?.id ?? null,
      email,
      subject: `Custom quote request · ${lines.length} line(s)`.slice(0, 200),
      body: notes,
      status: "open",
    });
  } catch {
    /* optional */
  }

  return NextResponse.json({
    ok: true,
    orderId: order.id,
    publicToken: order.public_token,
  });
}
