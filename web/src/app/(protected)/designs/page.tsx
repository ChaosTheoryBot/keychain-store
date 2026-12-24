import Link from "next/link";
import { redirect } from "next/navigation";
import { DesignsClient } from "@/components/account/designs-client";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { studioConfig } from "@/config/studio";
import { customerPreviewAssetId } from "@/lib/studio/customer-preview";

export const dynamic = "force-dynamic";

export default async function DesignsPage() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    redirect("/login?next=/designs");
  }
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/designs");
  }

  const supabase = await createClient();
  const { data: designs } = await supabase
    .from("designs")
    .select(
      "id, title, status, prompt, approved_asset_id, configuration, created_at, updated_at",
    )
    .eq("user_id", user.id)
    .neq("status", "archived")
    .order("updated_at", { ascending: false })
    .limit(50);

  const rows = [];
  for (const d of designs ?? []) {
    let previewUrl: string | null = null;
    const assetId = customerPreviewAssetId({
      approvedAssetId: d.approved_asset_id as string | null,
      configuration: d.configuration,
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
        if (!("error" in signed)) previewUrl = signed.signedUrl;
      }
    }
    if (!previewUrl) {
      const { data: latest } = await supabase
        .from("uploaded_assets")
        .select("storage_bucket, storage_path")
        .eq("design_id", d.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latest?.storage_path) {
        const signed = await createSignedUrl(
          supabase,
          (latest.storage_bucket as string) ||
            studioConfig.storage.outputsBucket,
          latest.storage_path as string,
        );
        if (!("error" in signed)) previewUrl = signed.signedUrl;
      }
    }
    rows.push({
      id: d.id as string,
      title: (d.title as string) ?? null,
      status: d.status as string,
      prompt: (d.prompt as string) ?? null,
      previewUrl,
      createdAt: d.created_at as string,
      updatedAt: d.updated_at as string,
    });
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-accent">
            Account
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-charcoal">
            My Designs
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted">
            Confirmed flat 2D designs ready for ordering. We&apos;ll manufacture
            each image with MakerWorld.
          </p>
        </div>
        <Link
          href="/studio"
          className="rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground"
        >
          New design
        </Link>
      </div>
      <DesignsClient designs={rows} />
    </div>
  );
}
