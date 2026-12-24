/**
 * Generate / regenerate a keychain plate for a studio design.
 * Vision analysis runs once per image hash + schema version; later editor
 * changes regenerate geometry without another OpenAI call.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { PNG } from "pngjs";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";
import { runAiContourPipeline } from "@/lib/studio/ai-contour";
import {
  loadMaskFromConfig,
  prepareDesignArtwork,
  downloadPng,
  pngFromDataUrl,
} from "@/lib/studio/logo-artwork";
import { studioConfig } from "@/config/studio";
import {
  buildUserObjectPath,
  createSignedUrl,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { gateGeneration, recordLocalUsage } from "@/lib/studio/usage";
import {
  isFreshStoredAnalysis,
  logoContentHash,
  parseStoredDesignAnalysis,
  toStoredDesignAnalysis,
} from "@/lib/studio/design-analysis";
import {
  isShapeStyle,
  shapeModeFromStyle,
} from "@/lib/studio/editor-settings";
import { normalizeLoopSide } from "@/lib/preview/plate-geometry";

export const dynamic = "force-dynamic";
/** Contour analysis can take several seconds on the first unique logo. */
export const maxDuration = 120;

const bodySchema = z.object({
  designId: z.string().min(1),
  assetId: z.string().min(1).optional().nullable(),
  /** Local/dev only: data URL of the current logo preview. */
  logoDataUrl: z.string().min(16).optional(),
  holePlacement: z
    .enum([
      "top",
      "left",
      "right",
      "bottom",
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
      "corner",
    ])
    .optional(),
  /** When true, skip OpenAI (tests). */
  forceGeometric: z.boolean().optional(),
  sizeMm: z.number().optional(),
  contourThicknessMm: z.number().optional(),
  smoothness: z.number().optional(),
  backingColor: z.string().optional(),
  loopDiameterMm: z.number().optional(),
  bridgeThicknessMm: z.number().optional(),
  shapeStyle: z
    .enum([
      "natural_contour",
      "simplified_contour",
      "rounded_rectangle",
      "circle",
      "square",
    ])
    .optional(),
  cornerRoundness: z.number().min(0).max(1).optional(),
});

function editorFromBody(parsed: z.infer<typeof bodySchema>) {
  const hasEditor =
    parsed.sizeMm != null ||
    parsed.contourThicknessMm != null ||
    parsed.smoothness != null ||
    parsed.backingColor != null ||
    parsed.loopDiameterMm != null ||
    parsed.bridgeThicknessMm != null ||
    parsed.shapeStyle != null ||
    parsed.cornerRoundness != null;
  if (!hasEditor) return null;
  return {
    sizeMm: parsed.sizeMm,
    contourThicknessMm: parsed.contourThicknessMm,
    smoothness: parsed.smoothness,
    backingColor: parsed.backingColor,
    loopPosition: parsed.holePlacement
      ? normalizeLoopSide(parsed.holePlacement)
      : undefined,
    loopDiameterMm: parsed.loopDiameterMm,
    bridgeThicknessMm: parsed.bridgeThicknessMm,
    shapeStyle: parsed.shapeStyle,
    cornerRoundness: parsed.cornerRoundness,
  };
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

  // Dev-local path without Supabase: bake from the current logo preview.
  if (!configured || mode === "dev_only_local") {
    const decoded = parsed.logoDataUrl ? pngFromDataUrl(parsed.logoDataUrl) : null;
    if (!decoded) {
      return NextResponse.json(
        {
          error: "No artwork yet. Generate or confirm the foreground mask first.",
          code: "missing_artwork",
        },
        { status: 400 },
      );
    }
    const prepared = prepareDesignArtwork({
      rgba: Uint8Array.from(decoded.data),
      width: decoded.width,
      height: decoded.height,
      preserveOriginalPixels: true,
    });
    const art = PNG.sync.read(prepared.png);
    const contour = await runAiContourPipeline({
      logoRgba: Uint8Array.from(art.data),
      logoWidth: art.width,
      logoHeight: art.height,
      holePlacement,
      forceGeometric: true,
      preserveOriginalPixels: true,
      editorSettings: editorFromBody(parsed),
    });
    return NextResponse.json({
      ok: true,
      designId: parsed.designId,
      source: contour.source,
      usedFallback: contour.usedFallback,
      userNote: contour.userNote,
      previewDataUrl: `data:image/png;base64,${contour.png.toString("base64")}`,
      previewUrl: null,
      attempts: contour.attempts.length,
      bestScore: contour.bestScore,
      totalLatencyMs: contour.totalLatencyMs,
      totalCostCents: contour.totalCostCents,
      holePlacement: contour.holePlacement,
      editorSettings: contour.editorSettings ?? null,
      quality: contour.quality ?? null,
      qualityOk: contour.quality?.ok !== false,
      mode: "dev_only_local",
    });
  }

  const supabase = await createClient();

  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, status, configuration, approved_asset_id")
    .eq("id", parsed.designId)
    .maybeSingle();

  if (
    !design ||
    design.status === "archived" ||
    !assertOwnsResource(authz.user, design.user_id as string)
  ) {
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

  const originalPath =
    typeof prevConfig.originalUploadPath === "string"
      ? prevConfig.originalUploadPath
      : null;
  const originalPng = originalPath
    ? await downloadPng(
        supabase,
        studioConfig.storage.outputsBucket,
        originalPath,
      )
    : null;

  let decoded: PNG;
  if (originalPng) {
    decoded = originalPng;
  } else {
    const { data: fileData, error: dlErr } = await supabase.storage
      .from(asset.storage_bucket as string)
      .download(asset.storage_path as string);

    if (dlErr || !fileData) {
      return NextResponse.json(
        { error: "Could not download artwork", code: "download_failed" },
        { status: 500 },
      );
    }

    try {
      decoded = PNG.sync.read(Buffer.from(await fileData.arrayBuffer()));
    } catch {
      return NextResponse.json(
        { error: "Artwork is not a readable PNG", code: "bad_asset" },
        { status: 400 },
      );
    }
  }

  const preserveOriginalPixels = Boolean(
    prevConfig.preserveOriginalPixels ||
      prevConfig.mode === "plain_logo" ||
      prevConfig.mode === "preserve_upload",
  );
  const foregroundMask = await loadMaskFromConfig(supabase, prevConfig);

  const prepared = prepareDesignArtwork({
    rgba: Uint8Array.from(decoded.data),
    width: decoded.width,
    height: decoded.height,
    preserveOriginalPixels,
    foregroundMask,
  });
  const art = PNG.sync.read(prepared.png);
  const artRgba = Uint8Array.from(art.data);
  const contentHash = logoContentHash(artRgba, art.width, art.height);
  const stored = parseStoredDesignAnalysis(prevConfig.designAnalysis);
  const cacheHit = isFreshStoredAnalysis(stored, contentHash);

  // Spend gate only applies when a new vision call may run.
  const gate = cacheHit
    ? { ok: true as const }
    : await gateGeneration(supabase, authz.user.id, {
        isAuthenticated: true,
        role: authz.user.role,
        plainLogo: false,
      });

  const forceGeometric =
    Boolean(parsed.forceGeometric) || (!gate.ok && !cacheHit);

  const editorSettings = editorFromBody(parsed);
  const contour = await runAiContourPipeline({
    logoRgba: artRgba,
    logoWidth: art.width,
    logoHeight: art.height,
    holePlacement,
    forceGeometric,
    preserveOriginalPixels,
    editorSettings,
    cachedAnalysis: cacheHit ? stored : null,
  });

  if (contour.totalCostCents > 0) {
    recordLocalUsage(authz.user.id, contour.totalCostCents);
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
        cacheHit: Boolean(contour.analysis?.cacheHit),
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

  const applied = contour.editorSettings;
  const shapeStyle = isShapeStyle(applied?.shapeStyle)
    ? applied!.shapeStyle
    : "natural_contour";
  const shape = shapeModeFromStyle(shapeStyle);

  const aiContourMeta = {
    source: contour.source,
    usedFallback: contour.usedFallback,
    userNote: contour.userNote,
    bestScore: contour.bestScore,
    attempts: contour.attempts.length,
    attemptDetails: contour.attempts,
    totalLatencyMs: contour.totalLatencyMs,
    totalCostCents: contour.totalCostCents,
    holePlacement: contour.holePlacement,
    widthMm: contour.widthMm,
    heightMm: contour.heightMm,
    marginMm: contour.marginMm,
    contourAssetId,
    sourceAssetId: resolvedAssetId,
    editorSettings: applied ?? null,
    updatedAt: new Date().toISOString(),
  };

  await supabase
    .from("designs")
    .update({
      configuration: {
        ...prevConfig,
        shape,
        holePlacement: contour.holePlacement,
        shapeStyle,
        editorSettings: applied ?? prevConfig.editorSettings ?? null,
        cornerRoundness: applied?.cornerRoundness ?? prevConfig.cornerRoundness,
        aiContour: aiContourMeta,
        latestContourAssetId: contourAssetId,
        designAnalysis: contour.analysis
          ? toStoredDesignAnalysis(contour.analysis)
          : prevConfig.designAnalysis ?? null,
        lastQuality: contour.quality ?? null,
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
    holePlacement: contour.holePlacement,
    editorSettings: applied ?? null,
    analysisCacheHit: Boolean(contour.analysis?.cacheHit || cacheHit),
    quality: contour.quality ?? null,
    qualityOk: contour.quality?.ok !== false,
    gated:
      !gate.ok && !parsed.forceGeometric && !cacheHit && "decision" in gate
        ? { code: gate.decision.code, message: gate.decision.message }
        : null,
  });
}
