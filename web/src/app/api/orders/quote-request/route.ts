import { NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_PRODUCT_ID } from "@/config/product";
import { CUSTOM_QUOTE_MIN_QTY, NFC_SURCHARGE_CENTS } from "@/config/pricing-2d";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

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
  quantity: z.number().int().min(CUSTOM_QUOTE_MIN_QTY).max(500),
  nfcEnabled: z.boolean(),
  nfcUrl: z.string().url().nullable().optional(),
  notes: z.string().max(500).optional(),
});

const bodySchema = z
  .object({
    email: z.string().email(),
    shipping: shippingSchema,
    notes: z.string().max(500).optional(),
    lines: z.array(lineSchema).min(1).max(20).optional(),
    // Legacy single-line fields
    designId: z.string().uuid().nullable().optional(),
    quantity: z.number().int().min(CUSTOM_QUOTE_MIN_QTY).max(500).optional(),
    nfcEnabled: z.boolean().optional(),
    nfcUrl: z.string().url().nullable().optional(),
  })
  .refine(
    (b) =>
      (b.lines && b.lines.length > 0) ||
      (b.quantity != null && b.nfcEnabled != null),
    { message: "lines or quantity required" },
  );

/**
 * 100+ quantity (per line) → custom quote request (no Stripe).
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

  for (const line of lines) {
    if (line.nfcEnabled && !line.nfcUrl?.trim()) {
      return NextResponse.json(
        { error: "NFC requires a destination URL on each line that uses it", code: "nfc_url_required" },
        { status: 400 },
      );
    }
  }

  const { configured } = getPublicSupabaseEnv();
  const user = configured ? await getSessionUser() : null;
  const email = parsed.email.trim().toLowerCase();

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

  for (const line of lines) {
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
            targetUrl: line.nfcEnabled ? line.nfcUrl : null,
          },
          notes: line.notes ?? null,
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

    if (line.nfcEnabled) {
      await service.from("nfc_configs").insert({
        order_item_id: item.id,
        enabled: true,
        target_url: line.nfcUrl,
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
      subject: `Custom quote request · ${lines.length} line(s)`,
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
