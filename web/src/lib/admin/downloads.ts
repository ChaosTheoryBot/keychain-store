import type { SupabaseClient } from "@supabase/supabase-js";
import { createSignedUrl } from "@/lib/storage/signed-url";

export type DownloadKind = "stl" | "3mf" | "artwork" | "preview" | "other";

export function classifyProductionFile(
  fileKind: string,
  path: string,
): DownloadKind {
  const k = fileKind.toLowerCase();
  const p = path.toLowerCase();
  if (k === "stl" || p.endsWith(".stl")) return "stl";
  if (k === "3mf" || p.endsWith(".3mf")) return "3mf";
  if (k === "preview" || p.includes("preview")) return "preview";
  if (k === "artwork" || p.includes("artwork")) return "artwork";
  return "other";
}

/**
 * Owner-only signed URL for a production file or artwork asset.
 * Buckets stay private; URLs expire.
 */
export async function signedDownloadForFile(
  supabase: SupabaseClient,
  opts: {
    bucket: string;
    path: string;
    expiresIn?: number;
  },
): Promise<{ signedUrl: string } | { error: string }> {
  return createSignedUrl(
    supabase,
    opts.bucket,
    opts.path,
    opts.expiresIn ?? 600,
  );
}

export async function resolveArtworkPaths(
  supabase: SupabaseClient,
  designId: string | null | undefined,
): Promise<Array<{ bucket: string; path: string; kind: string }>> {
  if (!designId) return [];
  const { data: design } = await supabase
    .from("designs")
    .select("approved_asset_id")
    .eq("id", designId)
    .maybeSingle();
  if (!design?.approved_asset_id) return [];
  const { data: asset } = await supabase
    .from("uploaded_assets")
    .select("storage_bucket, storage_path")
    .eq("id", design.approved_asset_id)
    .maybeSingle();
  if (!asset) return [];
  return [
    {
      bucket: asset.storage_bucket as string,
      path: asset.storage_path as string,
      kind: "artwork",
    },
  ];
}
