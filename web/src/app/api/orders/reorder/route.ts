import { NextResponse } from "next/server";
import { z } from "zod";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid().optional(),
});

/**
 * Reordering: returns the prior configuration snapshot for the configure page.
 * Does not charge or create a new order — client resumes configure → checkout.
 */
export async function POST(request: Request) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Not configured", code: "not_configured" },
      { status: 503 },
    );
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Sign in required", code: "unauthorized" },
      { status: 401 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data: order } = await supabase
    .from("orders")
    .select("id, user_id")
    .eq("id", parsed.orderId)
    .maybeSingle();

  if (!order || order.user_id !== user.id) {
    return NextResponse.json(
      { error: "Order not found", code: "not_found" },
      { status: 404 },
    );
  }

  let query = supabase
    .from("order_items")
    .select(
      "id, product_id, product_configuration_id, quantity, configuration_snapshot, design_id",
    )
    .eq("order_id", order.id);

  if (parsed.orderItemId) {
    query = query.eq("id", parsed.orderItemId);
  }

  const { data: items } = await query.limit(1);
  const item = items?.[0];
  if (!item) {
    return NextResponse.json(
      { error: "Order item not found", code: "not_found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    configuration: item.configuration_snapshot,
    productId: item.product_id,
    productConfigurationId: item.product_configuration_id,
    designId: item.design_id,
    quantity: item.quantity,
    configurePath: `/configure?reorder=${order.id}&item=${item.id}`,
  });
}
