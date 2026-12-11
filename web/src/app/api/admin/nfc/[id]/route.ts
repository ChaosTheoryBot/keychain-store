import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  programmed: z.boolean().optional(),
  tested: z.boolean().optional(),
  notes: z.string().max(2000).optional().nullable(),
});

type Ctx = { params: Promise<{ id: string }> };

/**
 * NFC programming/testing tracking. Never claim NFC ready until physically tested.
 */
export async function PATCH(request: Request, ctx: Ctx) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  const { id } = await ctx.params;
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

  const patch: Record<string, unknown> = {};
  if (parsed.data.programmed !== undefined) patch.programmed = parsed.data.programmed;
  if (parsed.data.tested !== undefined) patch.tested = parsed.data.tested;
  if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nfc_configs")
    .update(patch)
    .eq("id", id)
    .select(
      "id, order_item_id, enabled, programmed, tested, notes, target_url, mount_type",
    )
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "NFC config not found" }, { status: 404 });
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "nfc.update",
    entity_type: "nfc_config",
    entity_id: id,
    metadata: {
      ...patch,
      note: "NFC is not ready until physically tested",
    },
  });

  return NextResponse.json({
    ok: true,
    nfc: data,
    readyClaim: false,
    message:
      data.tested
        ? "Marked tested — still verify in the field before promising NFC to customers."
        : "Programming/testing flags updated. Do not claim NFC ready until physically tested.",
  });
}
