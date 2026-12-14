import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import {
  assertTransition,
  ORDER_STATUSES,
  type OrderStatus,
} from "@/lib/orders/status";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  status: z.enum(
    ORDER_STATUSES as unknown as [OrderStatus, ...OrderStatus[]],
  ),
});

type Ctx = { params: Promise<{ id: string }> };

/** Owner-only order status update for the 2D Orders board. */
export async function POST(request: Request, ctx: Ctx) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  const { id: orderId } = await ctx.params;
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: order } = await supabase
    .from("orders")
    .select("id, status")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  try {
    assertTransition(order.status as OrderStatus, parsed.status);
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Invalid transition",
        code: "invalid_transition",
      },
      { status: 400 },
    );
  }

  const { error } = await supabase
    .from("orders")
    .update({ status: parsed.status })
    .eq("id", orderId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await supabase.from("audit_logs").insert({
    actor_id: user?.id ?? null,
    action: "order.status_updated",
    entity_type: "order",
    entity_id: orderId,
    metadata: { from: order.status, to: parsed.status },
  });

  return NextResponse.json({ ok: true, status: parsed.status });
}
