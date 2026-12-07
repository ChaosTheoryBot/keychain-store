import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import {
  nextStatusForJobAction,
  type ManufacturingJobStatus,
} from "@/lib/manufacturing/job-status";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  action: z.enum(["approve", "retry", "regenerate", "reject"]),
  reason: z.string().max(1000).optional().nullable(),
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

  const { id: jobId } = await ctx.params;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: job } = await supabase
    .from("manufacturing_jobs")
    .select("id, status, attempts, max_attempts, order_item_id, payload")
    .eq("id", jobId)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  let nextStatus: ManufacturingJobStatus;
  try {
    nextStatus = nextStatusForJobAction(
      job.status as ManufacturingJobStatus,
      parsed.data.action,
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid action" },
      { status: 409 },
    );
  }

  const patch: Record<string, unknown> = {
    status: nextStatus,
    last_error:
      parsed.data.action === "reject"
        ? parsed.data.reason ?? "Rejected by owner"
        : null,
    owner_notes: parsed.data.reason ?? null,
    locked_at: null,
    locked_by: null,
  };

  if (parsed.data.action === "retry" || parsed.data.action === "regenerate") {
    patch.available_at = new Date().toISOString();
    patch.completed_at = null;
    patch.validation_report = null;
    // Keep attempts history visible; regenerate resets attempts for a fresh run.
    if (parsed.data.action === "regenerate") {
      patch.attempts = 0;
      patch.result = {};
    }
  }

  if (parsed.data.action === "approve") {
    patch.completed_at = new Date().toISOString();
  }

  const { error } = await supabase
    .from("manufacturing_jobs")
    .update(patch)
    .eq("id", jobId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Approving a job should move paid order into production when applicable.
  if (parsed.data.action === "approve" && job.order_item_id) {
    const { data: item } = await supabase
      .from("order_items")
      .select("order_id")
      .eq("id", job.order_item_id)
      .maybeSingle();
    if (item?.order_id) {
      await supabase
        .from("orders")
        .update({ status: "in_production" })
        .eq("id", item.order_id)
        .eq("status", "paid");
    }
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: `manufacturing_job.${parsed.data.action}`,
    entity_type: "manufacturing_job",
    entity_id: jobId,
    metadata: {
      from: job.status,
      to: nextStatus,
      reason: parsed.data.reason ?? null,
    },
  });

  return NextResponse.json({ ok: true, jobId, status: nextStatus });
}
