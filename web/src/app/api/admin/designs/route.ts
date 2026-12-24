import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { studioConfig } from "@/config/studio";
import { customerPreviewAssetId } from "@/lib/studio/customer-preview";
import { isLibraryDesign } from "@/lib/studio/delete-design";

export const dynamic = "force-dynamic";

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
  const { data: designs, error } = await supabase
    .from("designs")
    .select(
      "id, user_id, title, status, prompt, configuration, approved_asset_id, created_at, updated_at",
    )
    .neq("status", "archived")
    .order("updated_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "list_failed" },
      { status: 500 },
    );
  }

  const rows = (designs ?? []).filter((design) =>
    isLibraryDesign(design.status as string),
  );
  const userIds = [...new Set(rows.map((row) => String(row.user_id)))];
  const emails = new Map<string, string | null>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, email")
      .in("id", userIds);
    for (const profile of profiles ?? []) {
      emails.set(String(profile.id), (profile.email as string | null) ?? null);
    }
  }

  const designIds = rows.map((row) => String(row.id));
  const ordered = new Set<string>();
  if (designIds.length > 0) {
    const { data: items } = await supabase
      .from("order_items")
      .select("design_id")
      .in("design_id", designIds);
    for (const item of items ?? []) {
      if (item.design_id) ordered.add(String(item.design_id));
    }
  }

  const withPreviews = await Promise.all(
    rows.map(async (design) => {
      let previewUrl: string | null = null;
      const assetId = customerPreviewAssetId({
        approvedAssetId: design.approved_asset_id as string | null,
        configuration: design.configuration,
      });
      if (assetId) {
        const { data: asset } = await supabase
          .from("uploaded_assets")
          .select("storage_bucket, storage_path")
          .eq("id", assetId)
          .maybeSingle();
        if (asset?.storage_path) {
          const signed = await createSignedUrl(
            supabase,
            (asset.storage_bucket as string) ||
              studioConfig.storage.outputsBucket,
            asset.storage_path as string,
          );
          if ("signedUrl" in signed) previewUrl = signed.signedUrl;
        }
      }
      return {
        id: design.id as string,
        userId: design.user_id as string,
        email: emails.get(String(design.user_id)) ?? null,
        title: (design.title as string | null) ?? null,
        prompt: (design.prompt as string | null) ?? null,
        status: design.status as string,
        previewUrl,
        onOrder: ordered.has(String(design.id)),
        createdAt: design.created_at as string,
        updatedAt: design.updated_at as string,
      };
    }),
  );

  return NextResponse.json({ designs: withPreviews });
}
