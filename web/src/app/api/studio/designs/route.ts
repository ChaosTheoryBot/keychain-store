import { NextResponse } from "next/server";
import { requireStudioUser } from "@/lib/studio/authz";
import { studioConfig } from "@/config/studio";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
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
    return NextResponse.json({ designs: [], storageConfigured: false });
  }

  const supabase = await createClient();
  const { data: designs, error } = await supabase
    .from("designs")
    .select(
      "id, title, status, prompt, configuration, approved_asset_id, created_at, updated_at",
    )
    .eq("user_id", authz.user.id)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "list_failed" },
      { status: 500 },
    );
  }

  const withPreviews = await Promise.all(
    (designs ?? []).map(async (design) => {
      const cfg = (design.configuration ?? {}) as {
        latestAssetId?: string;
        colors?: unknown;
        warnings?: unknown;
        style?: string;
        conversion?: { convertedAssetId?: string | null };
      };
      let previewUrl: string | null = null;
      const assetId =
        cfg.conversion?.convertedAssetId ??
        design.approved_asset_id ??
        cfg.latestAssetId;
      if (assetId) {
        const { data: asset } = await supabase
          .from("uploaded_assets")
          .select("storage_bucket, storage_path, user_id")
          .eq("id", assetId)
          .maybeSingle();
        if (asset && asset.user_id === authz.user.id) {
          const signed = await createSignedUrl(
            supabase,
            asset.storage_bucket as string,
            asset.storage_path as string,
            studioConfig.storage.signedUrlSeconds,
          );
          if ("signedUrl" in signed) previewUrl = signed.signedUrl;
        }
      }
      return {
        ...design,
        previewUrl,
      };
    }),
  );

  return NextResponse.json({ designs: withPreviews, storageConfigured: true });
}
