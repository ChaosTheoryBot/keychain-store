import { NextResponse } from "next/server";
import { studioConfig } from "@/config/studio";
import { requireOwnedDesign, requireStudioUser } from "@/lib/studio/authz";
import { customerPreviewAssetId } from "@/lib/studio/customer-preview";
import { readLocalPreview } from "@/lib/studio/preview-store";
import { resolveStudioSession } from "@/lib/studio/session";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function inlinePng(bytes: Buffer | Uint8Array): NextResponse {
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Authenticated inline preview. Not a customer download link. */
export async function GET(request: Request) {
  const { user: session, mode } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }

  const designId = new URL(request.url).searchParams.get("designId")?.trim();
  if (!designId) {
    return NextResponse.json(
      { error: "Missing design", code: "missing_design" },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    const local = readLocalPreview(designId, authz.user.id);
    if (!local) {
      return NextResponse.json(
        { error: "Preview not found", code: "not_found" },
        { status: 404 },
      );
    }
    return inlinePng(local);
  }

  const supabase = await createClient();
  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, approved_asset_id, configuration")
    .eq("id", designId)
    .maybeSingle();
  const owned = requireOwnedDesign(
    authz.user,
    design as { id: string; user_id: string | null } | null,
  );
  if (!owned.ok) {
    return NextResponse.json(
      { error: owned.message, code: owned.code },
      { status: owned.status },
    );
  }

  const assetId = customerPreviewAssetId({
    approvedAssetId: design?.approved_asset_id as string | null,
    configuration: design?.configuration,
  });
  if (!assetId) {
    return NextResponse.json(
      { error: "Preview not found", code: "not_found" },
      { status: 404 },
    );
  }

  const { data: asset } = await supabase
    .from("uploaded_assets")
    .select("storage_bucket, storage_path, user_id")
    .eq("id", assetId)
    .maybeSingle();
  if (!asset?.storage_path || asset.user_id !== authz.user.id) {
    return NextResponse.json(
      { error: "Preview not found", code: "not_found" },
      { status: 404 },
    );
  }

  const { data, error } = await supabase.storage
    .from(
      (asset.storage_bucket as string) || studioConfig.storage.outputsBucket,
    )
    .download(asset.storage_path as string);
  if (error || !data) {
    return NextResponse.json(
      { error: "Preview not found", code: "not_found" },
      { status: 404 },
    );
  }

  return inlinePng(Buffer.from(await data.arrayBuffer()));
}
