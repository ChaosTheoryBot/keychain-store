import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { rejectOwnerOrder } from "@/lib/orders/reject";
import {
  assertTransition,
  ORDER_STATUSES,
  type OrderStatus,
} from "@/lib/orders/status";
import { getStripe } from "@/lib/stripe/client";
import { createServiceRoleClient } from "@/lib/supabase/admin";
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

  const supabase = createServiceRoleClient() ?? (await createClient());
  const { data: order } = await supabase
    .from("orders")
    .select("id, status")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const current = order.status as OrderStatus;

  if (parsed.status === "refunded") {
    return NextResponse.json(
      {
        error: "Use Reject on a paid order to issue a Stripe refund.",
        code: "use_reject",
      },
      { status: 409 },
    );
  }

  if (parsed.status === "cancelled") {
    if (current !== "pending_payment") {
      return NextResponse.json(
        {
          error:
            "Use Reject to cancel a paid order. Reject issues a full Stripe refund.",
          code: "use_reject",
        },
        { status: 409 },
      );
    }
    const result = await rejectOwnerOrder(supabase, getStripe(), {
      orderId,
      actorId: authz.user.id,
      confirmRefund: false,
    });
    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.code,
          orderStatus: result.orderStatus ?? null,
        },
        { status: result.status },
      );
    }
    return NextResponse.json({ ok: true, status: result.status });
  }

  try {
    assertTransition(current, parsed.status);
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
