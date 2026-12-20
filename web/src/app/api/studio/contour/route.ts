/**
 * Generate / approve an AI Contour plate for a studio design.
 * Reuses OpenAI + daily AI cap/spend accounting. Falls back to geometric outline.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { PNG } from "pngjs";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { studioConfig } from "@/config/studio";
import {
  buildUserObjectPath,
  createSignedUrl,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { gateGeneration, recordLocalUsage } from "@/lib/studio/usage";

export const dynamic = "force-dynamic";
/** Contour AI can take several seconds (generate + vision retries). */
export const maxDuration = 120;

const bodySchema = z.object({
  designId: z.string().uuid(),
  assetId: z.string().uuid().optional().nullable(),
  holePlacement: z.enum(["top", "left", "right", "bottom"]).optional(),
  /** When true, skip OpenAI (tests). */
  forceGeometric: z.boolean().optional(),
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

  const raw = await request.json().catch(() => null);
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(raw);
  } catch {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const holePlacement = parsed.holePlacement ?? "top";
  const { configured } = getPublicSupabaseEnv();

  // Dev-local path without Supabase: geometric-only demo plate.
  if (!configured || mode === "dev_only_local") {
    const png = new PNG({ width: 96, height: 96, colorType: 6 });
    png.data.fill(0);
    for (let y = 16; y < 80; y++) {
      for (let x = 20; x < 76; x++) {
        const i = (y * 96 + x) * 4;
        png.data[i] = 245;
        png.data[i + 1] = 245;
        png.data[i + 2] = 240;
        png.data[i + 3] = 255;
      }
    }
    // Punch a fake hole near top
    for (let y = 8; y < 28; y++) {
      for (let x = 40; x < 56; x++) {
        const dx = x - 48;
        const dy = y - 18;
        if (dx * dx + dy * dy < 49) {
          const i = (y * 96 + x) * 4;
          png.data[i + 3] = 0;
        }
      }
    }
    const bytes = PNG.sync.write(png);
    const b64 = Buffer.from(bytes).toString("base64");
    return NextResponse.json({
      ok: true,
      designId: parsed.designId,
      source: "geometric",
      usedFallback: true,
      userNote: "Standard outline used — AI Contour unavailable or not approved.",
      previewDataUrl: `data:image/png;base64,${b64}`,
      previewUrl: null,
      attempts: 0,
      bestScore: 0,
      totalLatencyMs: 0,
      totalCostCents: 0,
      holePlacement,
      mode: "dev_only_local",
    });
  }

  const supabase = await createClient();

  // Spend gate — Contour AI counts toward daily caps (unlike plain-logo create).
  const gate = await gateGeneration(supabase, authz.user.id, {
    isAuthenticated: true,
    role: authz.user.role,
    plainLogo: false,
  });
  if (!gate.ok && !parsed.forceGeometric) {
    // Cap hit → geometric fallback with note (still usable).
    // Continue with forceGeometric below after loading artwork.
  }

  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, configuration, approved_asset_id")
    .eq("id", parsed.designId)
    .maybeSingle();

  if (!design || !assertOwnsResource(authz.user, design.user_id as string)) {
    return NextResponse.json(
      { error: "Design not found", code: "not_found" },
      { status: 404 },
    );
  }

  const prevConfig =
    design.configuration && typeof design.configuration === "object"
      ? (design.configuration as Record<string, unknown>)
      : {};

  const resolvedAssetId =
    parsed.assetId ??
    (typeof prevConfig.latestAssetId === "string"
      ? prevConfig.latestAssetId
      : null) ??
    (typeof design.approved_asset_id === "string"
      ? design.approved_asset_id
      : null);

  if (!resolvedAssetId) {
    return NextResponse.json(
      {
        error: "No artwork asset yet. Generate or create from logo first.",
        code: "missing_asset",
      },
      { status: 400 },
    );
  }

  const { data: asset } = await supabase
    .from("uploaded_assets")
    .select("id, user_id, design_id, storage_bucket, storage_path")
    .eq("id", resolvedAssetId)
    .maybeSingle();

  if (
    !asset ||
    !assertOwnsResource(authz.user, asset.user_id as string) ||
    (asset.design_id && asset.design_id !== parsed.designId)
  ) {
    return NextResponse.json(
      { error: "Asset not found", code: "not_found" },
      { status: 404 },
    );
  }

  const { data: fileData, error: dlErr } = await supabase.storage
    .from(asset.storage_bucket as string)
    .download(asset.storage_path as string);

  if (dlErr || !fileData) {
    return NextResponse.json(
      { error: "Could not download artwork", code: "download_failed" },
      { status: 500 },
    );
  }

  let decoded: PNG;
  try {
    decoded = PNG.sync.read(Buffer.from(await fileData.arrayBuffer()));
  } catch {
    return NextResponse.json(
      { error: "Artwork is not a readable PNG", code: "bad_asset" },
      { status: 400 },
    );
  }

  const preserveOriginalPixels = Boolean(
    prevConfig.preserveOriginalPixels ||
      prevConfig.mode === "plain_logo" ||
      prevConfig.mode === "preserve_upload",
  );

  const prepared = prepareManufacturableArtwork({
    rgba: Uint8Array.from(decoded.data),
    width: decoded.width,
    height: decoded.height,
    maxColors: AMS_MAX_FILAMENT_COLORS,
    inventory: DEFAULT_FILAMENT_INVENTORY,
    removeBackground: true,
    preserveOriginalPixels,
  });
  const art = PNG.sync.read(prepared.png);

  const forceGeometric = Boolean(parsed.forceGeometric) || !gate.ok;

  const contour = await runAiContourPipeline({
    logoRgba: Uint8Array.from(art.data),
    logoWidth: art.width,
    logoHeight: art.height,
    holePlacement,
    forceGeometric: Boolean(forceGeometric),
    preserveOriginalPixels,
  });

  if (contour.totalCostCents > 0) {
    recordLocalUsage(authz.user.id, contour.totalCostCents);
    // Best-effort usage row for spend accounting (same table as generations).
    await supabase.from("ai_generations").insert({
      user_id: authz.user.id,
      design_id: parsed.designId,
      status: "succeeded",
      model: contour.attempts[0]?.model ?? "ai_contour",
      cost_cents_estimate: contour.totalCostCents,
      prompt: `ai_contour:${holePlacement}`,
      request_hash: `contour:${parsed.designId}:${holePlacement}:${Date.now()}`,
      token_usage: {
        kind: "ai_contour",
        source: contour.source,
        attempts: contour.attempts.length,
        bestScore: contour.bestScore,
        latencyMs: contour.totalLatencyMs,
      },
      completed_at: new Date().toISOString(),
    });
  }

  const path = buildUserObjectPath(authz.user.id, "ai-contour-plate.png");
  const uploaded = await uploadPrivateBytes(supabase, {
    bucket: studioConfig.storage.outputsBucket,
    path,
    bytes: contour.png,
    contentType: "image/png",
  });

  let contourAssetId: string | null = null;
  let previewUrl: string | null = null;
  if (!("error" in uploaded)) {
    const { data: contourAsset } = await supabase
      .from("uploaded_assets")
      .insert({
        user_id: authz.user.id,
        design_id: parsed.designId,
        storage_bucket: studioConfig.storage.outputsBucket,
        storage_path: path,
        mime_type: "image/png",
        byte_size: contour.png.byteLength,
        width_px: contour.width,
        height_px: contour.height,
        is_private: true,
        metadata: {
          kind: "ai_contour_plate",
          source: contour.source,
          holePlacement,
          bestScore: contour.bestScore,
        },
      })
      .select("id")
      .single();
    contourAssetId = (contourAsset?.id as string) ?? null;
    const signed = await createSignedUrl(
      supabase,
      studioConfig.storage.outputsBucket,
      path,
    );
    if ("signedUrl" in signed) previewUrl = signed.signedUrl;
  }

  const aiContourMeta = {
    source: contour.source,
    usedFallback: contour.usedFallback,
    userNote: contour.userNote,
    bestScore: contour.bestScore,
    attempts: contour.attempts.length,
    attemptDetails: contour.attempts,
    totalLatencyMs: contour.totalLatencyMs,
    totalCostCents: contour.totalCostCents,
    holePlacement,
    widthMm: contour.widthMm,
    heightMm: contour.heightMm,
    marginMm: contour.marginMm,
    contourAssetId,
    sourceAssetId: resolvedAssetId,
    updatedAt: new Date().toISOString(),
  };

  await supabase
    .from("designs")
    .update({
      configuration: {
        ...prevConfig,
        shape: "contour",
        holePlacement,
        aiContour: aiContourMeta,
        latestContourAssetId: contourAssetId,
      },
    })
    .eq("id", parsed.designId)
    .eq("user_id", authz.user.id);

  const previewDataUrl = previewUrl
    ? null
    : `data:image/png;base64,${contour.png.toString("base64")}`;

  return NextResponse.json({
    ok: true,
    designId: parsed.designId,
    source: contour.source,
    usedFallback: contour.usedFallback,
    userNote: contour.userNote,
    previewUrl,
    previewDataUrl,
    contourAssetId,
    attempts: contour.attempts.length,
    attemptDetails: contour.attempts,
    bestScore: contour.bestScore,
    totalLatencyMs: contour.totalLatencyMs,
    totalCostCents: contour.totalCostCents,
    holePlacement,
    gated:
      !gate.ok && !parsed.forceGeometric
        ? { code: gate.decision.code, message: gate.decision.message }
        : null,
  });
}
