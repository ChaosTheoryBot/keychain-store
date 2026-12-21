import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import {
  STORE_NOZZLE_MM,
  assertStoreNozzle,
  isStoreNozzleMm,
} from "@/config/nozzle";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().min(1).max(120),
  jobIds: z.array(z.string().uuid()).min(1).max(40),
  nozzleMm: z.number().positive().optional(),
  notes: z.string().max(2000).optional().nullable(),
});

/**
 * Create a print batch linking approved / ready jobs.
 * Plate packing itself runs in the Python worker (`run_plate_batch`);
 * this API records the batch for the dashboard.
 */
export async function GET() {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("print_batches")
    .select("id, name, status, nozzle_mm, notes, created_at, updated_at, plate_report")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ batches: data ?? [] });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const nozzle = assertStoreNozzle(json);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (parsed.data.nozzleMm != null && !isStoreNozzleMm(parsed.data.nozzleMm)) {
    return NextResponse.json(
      {
        error: "This store prints with a 0.2 mm nozzle only.",
        code: "nozzle_unsupported",
      },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data: jobs, error: jobsErr } = await supabase
    .from("manufacturing_jobs")
    .select("id, status")
    .in("id", parsed.data.jobIds);

  if (jobsErr) {
    return NextResponse.json({ error: jobsErr.message }, { status: 500 });
  }
  const allowed = new Set([
    "ready_for_manual_approval",
    "validated",
    "approved_for_printing",
    "needs_review",
  ]);
  const invalid = (jobs ?? []).filter((j) => !allowed.has(j.status));
  if (!jobs || jobs.length !== parsed.data.jobIds.length || invalid.length) {
    return NextResponse.json(
      {
        error:
          "All jobs must exist and be Needs Review / Validated / Ready for Manual Approval / Approved for Printing",
      },
      { status: 409 },
    );
  }

  const { data: batch, error } = await supabase
    .from("print_batches")
    .insert({
      name: parsed.data.name,
      status: "draft",
      nozzle_mm: STORE_NOZZLE_MM,
      notes:
        (parsed.data.notes ?? "") +
        "\nPlate geometry via Phase 3 keychain_manufacturing.run_plate_batch (worker).",
      created_by: authz.user.id,
      plate_report: {
        note: "Pack with python -m keychain_manufacturing batch; not print-ready until owner validates in Bambu Studio.",
        print_ready: false,
        jobIds: parsed.data.jobIds,
      },
    })
    .select("*")
    .single();

  if (error || !batch) {
    return NextResponse.json(
      { error: error?.message ?? "Failed to create batch" },
      { status: 500 },
    );
  }

  await supabase.from("print_batch_jobs").insert(
    parsed.data.jobIds.map((jid, i) => ({
      print_batch_id: batch.id,
      manufacturing_job_id: jid,
      sort_order: i,
    })),
  );

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "print_batch.create",
    entity_type: "print_batch",
    entity_id: batch.id,
    metadata: { jobIds: parsed.data.jobIds, print_ready: false },
  });

  return NextResponse.json({ batch });
}
