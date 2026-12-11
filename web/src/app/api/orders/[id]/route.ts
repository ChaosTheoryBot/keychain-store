import { NextResponse } from "next/server";
import { canAccessOrder } from "@/lib/orders/access";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Order status lookup. Authenticated owners of the order, or guest via ?token=.
 * Does not confirm payment or queue manufacturing — webhook only.
 */
export async function GET(request: Request, { params }: Params) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Not configured", code: "not_configured" },
      { status: 503 },
    );
  }

  const { id } = await params;
  const url = new URL(request.url);
  const token = url.searchParams.get("token");

  const user = await getSessionUser();
  const service = createServiceRoleClient();
  const supabase = service ?? (await createClient());

  const { data: order, error } = await supabase
    .from("orders")
    .select(
      "id, user_id, email, status, currency, subtotal_cents, shipping_cents, tax_cents, total_cents, shipping_address, notes, public_token, stripe_checkout_session_id, created_at, updated_at",
    )
    .eq("id", id)
    .maybeSingle();

  if (error || !order) {
    return NextResponse.json(
      { error: "Order not found", code: "not_found" },
      { status: 404 },
    );
  }

  if (
    !canAccessOrder(
      {
        id: order.id,
        user_id: order.user_id,
        email: order.email,
        public_token: order.public_token,
      },
      { user, publicToken: token },
    )
  ) {
    return NextResponse.json(
      { error: "Forbidden", code: "forbidden" },
      { status: 403 },
    );
  }

  const { data: items } = await supabase
    .from("order_items")
    .select(
      "id, quantity, unit_price_cents, configuration_snapshot, product_id, design_id, created_at",
    )
    .eq("order_id", order.id);

  const { data: payments } = await supabase
    .from("payments")
    .select("id, status, amount_cents, currency, provider, created_at")
    .eq("order_id", order.id);

  const { data: shipping } = await supabase
    .from("shipping_records")
    .select(
      "id, status, carrier, tracking_number, shipped_at, delivered_at, created_at",
    )
    .eq("order_id", order.id);

  // Omit public_token from the JSON body.
  const safeOrder = {
    id: order.id,
    user_id: order.user_id,
    email: order.email,
    status: order.status,
    currency: order.currency,
    subtotal_cents: order.subtotal_cents,
    shipping_cents: order.shipping_cents,
    tax_cents: order.tax_cents,
    total_cents: order.total_cents,
    shipping_address: order.shipping_address,
    notes: order.notes,
    stripe_checkout_session_id: order.stripe_checkout_session_id,
    created_at: order.created_at,
    updated_at: order.updated_at,
  };

  return NextResponse.json({
    order: safeOrder,
    items: items ?? [],
    payments: payments ?? [],
    shipping: shipping ?? [],
    access: user ? "account" : "guest_token",
  });
}
