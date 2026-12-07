import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  designId: z.string().uuid(),
  assetId: z.string().uuid(),
});

export async function POST(request: Request) {
  const { user: session, mode } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    const raw = await request.json().catch(() => null);
    const designId =
      raw && typeof raw === "object" && "designId" in raw
        ? String((raw as { designId: string }).designId)
        : "local";
    return NextResponse.json({
      ok: true,
      designId,
      status: "approved",
      storageConfigured: false,
      mode: "dev_only_local",
    });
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
  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, status")
    .eq("id", parsed.designId)
    .maybeSingle();

  if (!design || !assertOwnsResource(authz.user, design.user_id as string)) {
    return NextResponse.json(
      { error: "Design not found", code: "not_found" },
      { status: 404 },
    );
  }

  const { data: asset } = await supabase
    .from("uploaded_assets")
    .select("id, user_id, design_id")
    .eq("id", parsed.assetId)
    .maybeSingle();

  if (
    !asset ||
    !assertOwnsResource(authz.user, asset.user_id as string) ||
    (asset.design_id && asset.design_id !== parsed.designId)
  ) {
    return NextResponse.json(
      { error: "Asset not found for this design", code: "not_found" },
      { status: 404 },
    );
  }

  const { error } = await supabase
    .from("designs")
    .update({
      status: "approved",
      approved_asset_id: parsed.assetId,
    })
    .eq("id", parsed.designId)
    .eq("user_id", authz.user.id);

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "approve_failed" },
      { status: 500 },
    );
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "design.approved",
    entity_type: "design",
    entity_id: parsed.designId,
    metadata: { assetId: parsed.assetId },
  });

  return NextResponse.json({
    ok: true,
    designId: parsed.designId,
    status: "approved",
    storageConfigured: true,
  });
}
