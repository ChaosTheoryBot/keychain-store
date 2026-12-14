import { NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { CUSTOM_QUOTE_MIN_QTY, NFC_SURCHARGE_CENTS } from "@/config/pricing-2d";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  designId: z.string().uuid().nullable().optional(),
  email: z.string().email(),
  quantity: z.number().int().min(CUSTOM_QUOTE_MIN_QTY).max(500),
  nfcEnabled: z.boolean(),
  nfcUrl: z.string().url().nullable().optional(),
  notes: z.string().max(500).optional(),
  shipping: z.object({
    name: z.string().min(1).max(120),
    line1: z.string().min(1).max(200),
    line2: z.string().max(200).nullable().optional(),
    city: z.string().min(1).max(100),
    state: z.string().max(50),
    postal: z.string().min(1).max(20),
    country: z.string().min(2).max(2),
  }),
});

/**
 * 100+ quantity → custom quote request (no Stripe). Creates an order row
 * visible on the owner Orders page with status pending_payment + quote flag.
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

  if (parsed.nfcEnabled) {
    if (!parsed.nfcUrl?.trim()) {
      return NextResponse.json(
        { error: "NFC requires a destination URL", code: "nfc_url_required" },
        { status: 400 },
      );
    }
  }

  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;
  const email = parsed.email.trim().toLowerCase();

  if (!configured) {
    // Local/dev without Supabase — return a synthetic token for UI testing.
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
  const nfcNote = parsed.nfcEnabled
    ? `NFC +${NFC_SURCHARGE_CENTS}¢/ea → ${parsed.nfcUrl}`
    : "NFC off";
  const notes = [
    "[QUOTE REQUEST]",
    `Qty ${parsed.quantity}`,
    nfcNote,
    parsed.notes?.trim() || null,
  ]
    .filter(Boolean)
    .join(" · ");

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

  const { data: item, error: itemErr } = await service
    .from("order_items")
    .insert({
      order_id: order.id,
      design_id: parsed.designId ?? null,
      product_id: DEFAULT_PRODUCT_ID,
      quantity: parsed.quantity,
      unit_price_cents: 0,
      configuration_snapshot: {
        pivot: "2d_makerworld",
        quoteRequest: true,
        quantity: parsed.quantity,
        nfc: {
          enabled: parsed.nfcEnabled,
          targetUrl: parsed.nfcEnabled ? parsed.nfcUrl : null,
        },
        shipping: parsed.shipping,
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

  if (parsed.nfcEnabled) {
    await service.from("nfc_configs").insert({
      order_item_id: item.id,
      enabled: true,
      target_url: parsed.nfcUrl,
      mount_type: "surface",
    });
  }

  await service.from("audit_logs").insert({
    actor_id: user?.id ?? null,
    action: "order.quote_requested",
    entity_type: "order",
    entity_id: order.id,
    metadata: { quantity: parsed.quantity, nfc: parsed.nfcEnabled },
  });

  // Best-effort owner inbox message
  try {
    const supabase = await createClient();
    await supabase.from("customer_messages").insert({
      user_id: user?.id ?? null,
      email,
      subject: `Custom quote request · qty ${parsed.quantity}`,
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
