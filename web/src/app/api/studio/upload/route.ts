import { NextResponse } from "next/server";
import { studioConfig } from "@/config/studio";
import { requireOwnedDesign, requireStudioUser } from "@/lib/studio/authz";
import { decodeAndValidateUpload } from "@/lib/uploads/decode";
import { encodePng } from "@/lib/uploads/decode";
import { checksumBytes } from "@/lib/studio/request-hash";
import {
  buildUserObjectPath,
  createSignedUrl,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const { user: session } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }

  const form = await request.formData();
  const file = form.get("file");
  const designId = (form.get("designId") as string) || null;

  if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
    return NextResponse.json(
      { error: "Missing file", code: "missing_file" },
      { status: 400 },
    );
  }

  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const validated = await decodeAndValidateUpload(bytes, {
    filename: (file as File).name,
    declaredMime: (file as File).type,
  });

  if (!validated.ok) {
    return NextResponse.json(
      { error: validated.message, code: validated.code },
      { status: 400 },
    );
  }

  // Store orientation-corrected PNG for downstream generation.
  const png = encodePng(
    validated.rgba,
    validated.widthPx,
    validated.heightPx,
  );

  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json({
      ok: true,
      assetId: null,
      widthPx: validated.widthPx,
      heightPx: validated.heightPx,
      mimeType: "image/png",
      byteSize: png.byteLength,
      orientationCorrected: validated.corrected,
      previewUrl: `data:image/png;base64,${png.toString("base64")}`,
      storageConfigured: false,
      message:
        "Supabase is not configured. Upload validated locally; private storage skipped.",
    });
  }

  const supabase = await createClient();

  // Server-side design ownership — never attach uploads to foreign designs.
  let linkedDesignId: string | null = designId;
  if (designId) {
    const { data: design } = await supabase
      .from("designs")
      .select("id, user_id, status")
      .eq("id", designId)
      .maybeSingle();
    const owned = requireOwnedDesign(authz.user, design as {
      id: string;
      user_id: string | null;
    } | null);
    if (!owned.ok || design?.status === "archived") {
      return NextResponse.json(
        {
          error: owned.ok ? "Design not found." : owned.message,
          code: owned.ok ? "not_found" : owned.code,
        },
        { status: owned.ok ? 404 : owned.status },
      );
    }
    linkedDesignId = owned.design.id;
  }

  const path = buildUserObjectPath(authz.user.id, (file as File).name || "upload.png");
  const uploaded = await uploadPrivateBytes(supabase, {
    bucket: studioConfig.storage.uploadsBucket,
    path,
    bytes: png,
    contentType: "image/png",
  });

  if ("error" in uploaded) {
    return NextResponse.json(
      { error: uploaded.error, code: "storage_upload_failed" },
      { status: 502 },
    );
  }

  const { data: asset, error } = await supabase
    .from("uploaded_assets")
    .insert({
      user_id: authz.user.id,
      design_id: linkedDesignId,
      storage_bucket: studioConfig.storage.uploadsBucket,
      storage_path: path,
      mime_type: "image/png",
      byte_size: png.byteLength,
      width_px: validated.widthPx,
      height_px: validated.heightPx,
      checksum_sha256: checksumBytes(png),
      is_private: true,
      metadata: {
        kind: "customer_upload",
        orientationCorrected: validated.corrected,
        originalMime: validated.mimeType,
      },
    })
    .select("id")
    .single();

  if (error || !asset) {
    return NextResponse.json(
      { error: error?.message ?? "Asset record failed", code: "asset_insert_failed" },
      { status: 500 },
    );
  }

  const signed = await createSignedUrl(
    supabase,
    studioConfig.storage.uploadsBucket,
    path,
  );

  return NextResponse.json({
    ok: true,
    assetId: asset.id,
    widthPx: validated.widthPx,
    heightPx: validated.heightPx,
    mimeType: "image/png",
    byteSize: png.byteLength,
    orientationCorrected: validated.corrected,
    previewUrl: "signedUrl" in signed ? signed.signedUrl : null,
    storageConfigured: true,
  });
}
