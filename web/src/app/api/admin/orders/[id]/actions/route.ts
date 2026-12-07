import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { planOrderOwnerAction } from "@/lib/admin/order-actions";
import type { ManufacturingJobStatus } from "@/lib/manufacturing/job-status";
import type { OrderStatus } from "@/lib/orders/status";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  action: z.enum([
    "approve_for_printing",
    "mark_printing",
    "mark_completed",
    "mark_shipped",
  ]),
  jobIds: z.array(z.string().uuid()).optional(),
  trackingNumber: z.string().max(128).optional().nullable(),
  carrier: z.string().max(64).optional().nullable(),
  batchId: z.string().uuid().optional().nullable(),
  batchName: z.string().max(120).optional().nullable(),
});

type Ctx = { params: Promise<{ id: string }> };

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
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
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

  const { data: items } = await supabase
    .from("order_items")
    .select("id")
    .eq("order_id", orderId);
  const itemIds = (items ?? []).map((i) => i.id);

  const { data: jobs } = itemIds.length
    ? await supabase
        .from("manufacturing_jobs")
        .select("id, status")
        .in("order_item_id", itemIds)
    : { data: [] as Array<{ id: string; status: string }> };

  let batchStatus: string | null = null;
  let batchId = parsed.data.batchId ?? null;
  if (batchId) {
    const { data: batch } = await supabase
      .from("print_batches")
      .select("id, status")
      .eq("id", batchId)
      .maybeSingle();
    batchStatus = batch?.status ?? null;
  } else {
    // Prefer an active batch linked to these jobs.
    const jobIds = (jobs ?? []).map((j) => j.id);
    if (jobIds.length) {
      const { data: links } = await supabase
        .from("print_batch_jobs")
        .select("print_batch_id")
        .in("manufacturing_job_id", jobIds)
        .limit(1);
      if (links?.[0]?.print_batch_id) {
        batchId = links[0].print_batch_id as string;
        const { data: batch } = await supabase
          .from("print_batches")
          .select("id, status")
          .eq("id", batchId)
          .maybeSingle();
        batchStatus = batch?.status ?? null;
      }
    }
  }

  let plan;
  try {
    plan = planOrderOwnerAction(parsed.data.action, {
      orderStatus: order.status as OrderStatus,
      jobStatuses: (jobs ?? []).map((j) => j.status as ManufacturingJobStatus),
      batchStatus: batchStatus as
        | "draft"
        | "ready"
        | "printing"
        | "completed"
        | "cancelled"
        | null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid transition" },
      { status: 409 },
    );
  }

  if (plan.orderStatus) {
    const { error } = await supabase
      .from("orders")
      .update({ status: plan.orderStatus })
      .eq("id", orderId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  if (plan.jobStatus === "approved_for_printing") {
    const targetIds =
      parsed.data.jobIds?.length
        ? parsed.data.jobIds
        : (jobs ?? [])
            .filter((j) =>
              ["ready_for_manual_approval", "validated", "needs_review"].includes(
                j.status,
              ),
            )
            .map((j) => j.id);
    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "No approvable jobs" },
        { status: 409 },
      );
    }
    const { error } = await supabase
      .from("manufacturing_jobs")
      .update({ status: "approved_for_printing", completed_at: new Date().toISOString() })
      .in("id", targetIds);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  if (plan.batchStatus) {
    if (!batchId) {
      const { data: created, error: createErr } = await supabase
        .from("print_batches")
        .insert({
          name: parsed.data.batchName ?? `Order ${orderId.slice(0, 8)}`,
          status: plan.batchStatus === "completed" ? "printing" : plan.batchStatus,
          created_by: authz.user.id,
        })
        .select("id, status")
        .single();
      if (createErr || !created) {
        return NextResponse.json(
          { error: createErr?.message ?? "Failed to create batch" },
          { status: 500 },
        );
      }
      batchId = created.id;
      const jobIds = (jobs ?? []).map((j) => j.id);
      if (jobIds.length) {
        await supabase.from("print_batch_jobs").upsert(
          jobIds.map((jid, i) => ({
            print_batch_id: batchId,
            manufacturing_job_id: jid,
            sort_order: i,
          })),
        );
      }
      if (plan.batchStatus === "completed") {
        await supabase
          .from("print_batches")
          .update({ status: "completed" })
          .eq("id", batchId);
      }
    } else {
      const { error } = await supabase
        .from("print_batches")
        .update({ status: plan.batchStatus })
        .eq("id", batchId);
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }
  }

  if (parsed.data.action === "mark_shipped") {
    const address = (
      await supabase
        .from("orders")
        .select("shipping_address")
        .eq("id", orderId)
        .maybeSingle()
    ).data?.shipping_address;
    await supabase.from("shipping_records").insert({
      order_id: orderId,
      status: "shipped",
      carrier: parsed.data.carrier ?? null,
      tracking_number: parsed.data.trackingNumber ?? null,
      shipped_at: new Date().toISOString(),
      address_snapshot: address ?? {},
    });
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: plan.auditAction,
    entity_type: "order",
    entity_id: orderId,
    metadata: {
      action: parsed.data.action,
      orderStatus: plan.orderStatus ?? null,
      jobStatus: plan.jobStatus ?? null,
      batchStatus: plan.batchStatus ?? null,
      batchId,
    },
  });

  return NextResponse.json({
    ok: true,
    orderId,
    plan,
    batchId,
  });
}
