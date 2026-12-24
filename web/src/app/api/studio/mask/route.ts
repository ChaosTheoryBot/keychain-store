/**
 * Review and correct the foreground mask when background removal is ambiguous.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { PNG } from "pngjs";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";
import { studioConfig } from "@/config/studio";
import {
  applyForegroundMask,
  maskFromPngRgba,
} from "@/lib/image-pipeline/background-mask";
import { encodePng } from "@/lib/uploads/decode";
import {
  buildMaskReviewPayload,
  downloadPng,
  pngFromDataUrl,
} from "@/lib/studio/logo-artwork";
import {
  buildUserObjectPath,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { checksumBytes } from "@/lib/studio/request-hash";

export const dynamic = "force-dynamic";

const postSchema = z.object({
  designId: z.string().min(1),
  maskPngBase64: z.string().min(16),
  originalDataUrl: z.string().min(16).optional(),
});

async function loadDesignArtwork(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  designId: string,
) {
  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, status, configuration")
    .eq("id", designId)
    .maybeSingle();
  if (!design || design.user_id !== userId || design.status === "archived") {
    return null;
  }
  const config =
    design.configuration && typeof design.configuration === "object"
      ? (design.configuration as Record<string, unknown>)
      : {};
  const originalPath =
    typeof config.originalUploadPath === "string"
      ? config.originalUploadPath
      : null;
  let png: PNG | null = null;
  if (originalPath) {
    png = await downloadPng(
      supabase,
      studioConfig.storage.outputsBucket,
      originalPath,
    );
  }
  if (!png && typeof config.latestAssetId === "string") {
    const { data: asset } = await supabase
      .from("uploaded_assets")
      .select("storage_bucket, storage_path")
      .eq("id", config.latestAssetId)
      .maybeSingle();
    if (asset?.storage_path) {
      png = await downloadPng(
        supabase,
        (asset.storage_bucket as string) || studioConfig.storage.outputsBucket,
        asset.storage_path as string,
      );
    }
  }
  return png ? { design, config, png } : null;
}

export async function GET(request: Request) {
  const { user: session, mode } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }
  const designId = new URL(request.url).searchParams.get("designId");
  if (!designId) {
    return NextResponse.json(
      { error: "Missing designId", code: "invalid_query" },
      { status: 400 },
    );
  }
  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    return NextResponse.json({ ok: true, maskReview: null, mode: "dev_only_local" });
  }
  const supabase = await createClient();
  const loaded = await loadDesignArtwork(supabase, authz.user.id, designId);
  if (!loaded) {
    return NextResponse.json(
      { error: "Design artwork not found", code: "not_found" },
      { status: 404 },
    );
  }
  const payload = buildMaskReviewPayload({
    rgba: Uint8Array.from(loaded.png.data),
    width: loaded.png.width,
    height: loaded.png.height,
    reviewed: Boolean(loaded.config.maskReviewed),
  });
  return NextResponse.json({
    ok: true,
    maskReview: {
      ...payload,
      required:
        Boolean(loaded.config.maskReviewRequired) &&
        !loaded.config.maskReviewed,
    },
  });
}

export async function POST(request: Request) {
  const { user: session, mode } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }
  const raw = await request.json().catch(() => null);
  let parsed: z.infer<typeof postSchema>;
  try {
    parsed = postSchema.parse(raw);
  } catch {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    const original = parsed.originalDataUrl
      ? pngFromDataUrl(parsed.originalDataUrl)
      : null;
    const maskPng = pngFromDataUrl(parsed.maskPngBase64);
    if (!original || !maskPng) {
      return NextResponse.json(
        { error: "Mask or original logo is not a readable PNG", code: "bad_mask" },
        { status: 400 },
      );
    }
    if (maskPng.width !== original.width || maskPng.height !== original.height) {
      return NextResponse.json(
        { error: "Mask size must match the uploaded logo", code: "mask_size" },
        { status: 400 },
      );
    }
    const mask = maskFromPngRgba(
      Uint8Array.from(maskPng.data),
      maskPng.width,
      maskPng.height,
    );
    const masked = applyForegroundMask(
      Uint8Array.from(original.data),
      mask,
      original.width,
      original.height,
    );
    const maskedPng = encodePng(masked, original.width, original.height);
    return NextResponse.json({
      ok: true,
      designId: parsed.designId,
      previewDataUrl: `data:image/png;base64,${maskedPng.toString("base64")}`,
      mode: "dev_only_local",
    });
  }

  const supabase = await createClient();
  const loaded = await loadDesignArtwork(
    supabase,
    authz.user.id,
    parsed.designId,
  );
  if (!loaded || !assertOwnsResource(authz.user, loaded.design.user_id as string)) {
    return NextResponse.json(
      { error: "Design artwork not found", code: "not_found" },
      { status: 404 },
    );
  }

  let maskPng: PNG;
  try {
    const b64 = parsed.maskPngBase64.replace(/^data:image\/png;base64,/, "");
    maskPng = PNG.sync.read(Buffer.from(b64, "base64"));
  } catch {
    return NextResponse.json(
      { error: "Mask is not a readable PNG", code: "bad_mask" },
      { status: 400 },
    );
  }
  if (
    maskPng.width !== loaded.png.width ||
    maskPng.height !== loaded.png.height
  ) {
    return NextResponse.json(
      { error: "Mask size must match the uploaded logo", code: "mask_size" },
      { status: 400 },
    );
  }

  const mask = maskFromPngRgba(
    Uint8Array.from(maskPng.data),
    maskPng.width,
    maskPng.height,
  );
  const masked = applyForegroundMask(
    Uint8Array.from(loaded.png.data),
    mask,
    loaded.png.width,
    loaded.png.height,
  );
  const maskedPng = encodePng(masked, loaded.png.width, loaded.png.height);

  const maskPath = buildUserObjectPath(authz.user.id, "foreground-mask.png");
  const artPath = buildUserObjectPath(authz.user.id, "masked-logo.png");
  const maskUpload = await uploadPrivateBytes(supabase, {
    bucket: studioConfig.storage.outputsBucket,
    path: maskPath,
    bytes: PNG.sync.write(maskPng),
    contentType: "image/png",
  });
  const artUpload = await uploadPrivateBytes(supabase, {
    bucket: studioConfig.storage.outputsBucket,
    path: artPath,
    bytes: maskedPng,
    contentType: "image/png",
  });
  if ("error" in maskUpload || "error" in artUpload) {
    return NextResponse.json(
      { error: "Could not store the corrected mask", code: "upload_failed" },
      { status: 500 },
    );
  }

  const { data: maskAsset } = await supabase
    .from("uploaded_assets")
    .insert({
      user_id: authz.user.id,
      design_id: parsed.designId,
      storage_bucket: studioConfig.storage.outputsBucket,
      storage_path: maskPath,
      mime_type: "image/png",
      byte_size: maskPng.data.byteLength,
      width_px: maskPng.width,
      height_px: maskPng.height,
      is_private: true,
      metadata: { kind: "foreground_mask" },
    })
    .select("id")
    .single();

  const { data: artAsset } = await supabase
    .from("uploaded_assets")
    .insert({
      user_id: authz.user.id,
      design_id: parsed.designId,
      storage_bucket: studioConfig.storage.outputsBucket,
      storage_path: artPath,
      mime_type: "image/png",
      byte_size: maskedPng.byteLength,
      width_px: loaded.png.width,
      height_px: loaded.png.height,
      checksum_sha256: checksumBytes(maskedPng),
      is_private: true,
      metadata: { kind: "masked_logo" },
    })
    .select("id")
    .single();

  await supabase
    .from("designs")
    .update({
      configuration: {
        ...loaded.config,
        foregroundMaskAssetId: maskAsset?.id ?? null,
        latestAssetId: artAsset?.id ?? loaded.config.latestAssetId,
        maskReviewed: true,
        maskReviewRequired: false,
        designAnalysis: null,
      },
    })
    .eq("id", parsed.designId)
    .eq("user_id", authz.user.id);

  return NextResponse.json({
    ok: true,
    designId: parsed.designId,
    assetId: artAsset?.id ?? null,
    previewDataUrl: `data:image/png;base64,${maskedPng.toString("base64")}`,
  });
}
