import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { rejectOwnerOrder } from "@/lib/orders/reject";
import { getStripe } from "@/lib/stripe/client";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  confirmRefund: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

/** Owner-only reject. Paid orders refund through Stripe; unpaid orders cancel. */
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
  let confirmRefund = false;
  try {
    const raw = await request.json().catch(() => ({}));
    const parsed = bodySchema.parse(raw ?? {});
    confirmRefund = Boolean(parsed.confirmRefund);
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    const supabase = createServiceRoleClient() ?? (await createClient());
    const stripe = getStripe();

    const result = await rejectOwnerOrder(supabase, stripe, {
      orderId,
      actorId: authz.user.id,
      confirmRefund,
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

    return NextResponse.json({
      ok: true,
      orderId: result.orderId,
      status: result.status,
      refunded: result.refunded,
      alreadyProcessed: result.alreadyProcessed,
      amountRefundedCents: result.amountRefundedCents,
    });
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : "Could not reject order";
    return NextResponse.json(
      { error: message, code: "reject_failed" },
      { status: 500 },
    );
  }
}
