import type { SupabaseClient } from "@supabase/supabase-js";
import { studioConfig } from "@/config/studio";

export function buildUserObjectPath(
  userId: string,
  filename: string,
): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${userId}/${Date.now()}-${safe}`;
}

/**
 * Create a time-limited signed URL for a private storage object.
 * Buckets are private; never return public URLs for customer artwork.
 */
export async function createSignedUrl(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
  expiresIn = studioConfig.storage.signedUrlSeconds,
): Promise<{ signedUrl: string } | { error: string }> {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresIn);

  if (error || !data?.signedUrl) {
    return { error: error?.message ?? "Failed to create signed URL" };
  }
  return { signedUrl: data.signedUrl };
}

export async function uploadPrivateBytes(
  supabase: SupabaseClient,
  opts: {
    bucket: string;
    path: string;
    bytes: Buffer | Uint8Array;
    contentType: string;
  },
): Promise<{ path: string } | { error: string }> {
  const { error } = await supabase.storage
    .from(opts.bucket)
    .upload(opts.path, opts.bytes, {
      contentType: opts.contentType,
      upsert: false,
    });

  if (error) return { error: error.message };
  return { path: opts.path };
}
