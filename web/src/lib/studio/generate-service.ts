import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveImageGenerator } from "@/lib/ai/provider";
import type { ImageGenerationResult } from "@/lib/ai/types";
import type { StudioStyle } from "@/config/studio";
import { studioConfig } from "@/config/studio";
import { assessArtworkQuality } from "@/lib/image-pipeline/quality-gate";
import type { QualityAssessment } from "@/lib/image-pipeline/quality-gate";
import { prepareManufacturableArtwork } from "@/lib/image-pipeline/simplify";
import type { PipelineWarning } from "@/lib/image-pipeline/types";
import { decodeAndValidateUpload, encodePng } from "@/lib/uploads/decode";
import { fitRgbaToMaxEdge } from "@/lib/image-pipeline/fit-rgba";
import { cleanUploadedLogo } from "@/lib/image-pipeline/clean-uploaded-logo";
import { removeTrademarkMarks } from "@/lib/image-pipeline/trademark-marks";
import { flattenLogoOntoContrast } from "@/lib/studio/logo-visibility";
import { customerPreviewPath } from "@/lib/studio/customer-preview-path";
import { rememberLocalPreview } from "@/lib/studio/preview-store";
import type { GenerationStageId } from "@/lib/studio/generation-stages";
import {
  checksumBytes,
  computeRequestHash,
} from "@/lib/studio/request-hash";
import { requireOwnedDesign } from "@/lib/studio/authz";
import {
  findDuplicateInFlight,
  gateGeneration,
  recordLocalUsage,
} from "@/lib/studio/usage";
import {
  buildUserObjectPath,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { loadAvailableFilaments } from "@/lib/studio/load-filaments";
import { resolveStudioNfc } from "@/lib/studio/nfc";
import { PNG } from "pngjs";
import { buildMaskReviewPayload } from "@/lib/studio/logo-artwork";
import type { SessionUser } from "@/lib/auth/guards";

export type GenerateInput = {
  userId: string;
  /** Role-aware caller for server-side design ownership checks. */
  user?: SessionUser | null;
  prompt: string;
  style: StudioStyle;
  designId?: string | null;
  maxColors?: number;
  sourceBytes?: Uint8Array | null;
  sourceMime?: string | null;
  sourceFilename?: string | null;
  /** Skip AI — use the uploaded logo as the flat 2D design. */
  plainLogo?: boolean;
  /** Customer studio settings stored with the design for confirm/checkout. */
  customerSettings?: {
    words?: string;
    shape?: string;
    backgroundColor?: string;
    wordColor?: string;
    shapeStyle?: string;
    cornerRoundness?: number;
    loopPosition?: string;
    loopDiameterMm?: number;
    borderEnabled?: boolean;
    borderColor?: string | null;
    logoColors?: string[];
    designColors?: string[];
    nfcEnabled?: boolean;
    nfcUrl?: string | null;
  } | null;
};

export type GenerateSuccess = {
  ok: true;
  designId: string;
  generationId: string;
  assetId: string | null;
  provider: "openai" | "dev_only_mock";
  warnings: PipelineWarning[];
  colors: {
    hex: string;
    filamentId: string | null;
    filamentName: string | null;
  }[];
  previewUrl: string | null;
  width: number;
  height: number;
  maxColors: number;
  duplicateOf?: string;
  /** Stages completed server-side (for progress UI honesty). */
  completedStages: GenerationStageId[];
  quality?: QualityAssessment | null;
  maskReview?: {
    required: boolean;
    reviewed: boolean;
    reasons: string[];
    originalDataUrl: string | null;
    overlayDataUrl: string | null;
    maskDataUrl: string | null;
    width: number;
    height: number;
  } | null;
};

export type GenerateFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  retryAfterMs?: number;
  quality?: QualityAssessment | null;
};

export async function runStudioGeneration(
  supabase: SupabaseClient | null,
  input: GenerateInput,
): Promise<GenerateSuccess | GenerateFailure> {
  const prompt = input.prompt.trim();
  if (input.plainLogo) {
    if (!input.sourceBytes?.length) {
      return {
        ok: false,
        status: 400,
        code: "logo_required",
        message: "Plain logo mode requires an uploaded image.",
      };
    }
  } else if (prompt.length < 3 || prompt.length > 2000) {
    return {
      ok: false,
      status: 400,
      code: "invalid_prompt",
      message: "Prompt must be between 3 and 2000 characters.",
    };
  }

  const gate = await gateGeneration(supabase, input.userId, {
    isAuthenticated: true,
    role: input.user?.role ?? null,
    plainLogo: Boolean(input.plainLogo),
  });
  if (!gate.ok) {
    return {
      ok: false,
      status: gate.decision.code === "anonymous_blocked" ? 401 : 429,
      code: gate.decision.code,
      message: gate.decision.message,
      retryAfterMs: gate.decision.retryAfterMs,
    };
  }

  let sourceChecksum: string | undefined;
  let sourceDecoded: Awaited<ReturnType<typeof decodeAndValidateUpload>> | null =
    null;

  let uploadQuality: QualityAssessment | null = null;
  let logoSimplified = false;
  let logoBackgroundRemoved = false;
  let logoTrademarksRemoved = 0;
  const completedStages: GenerationStageId[] = ["validate"];

  if (input.sourceBytes && input.sourceBytes.length > 0) {
    sourceDecoded = await decodeAndValidateUpload(input.sourceBytes, {
      filename: input.sourceFilename ?? undefined,
      declaredMime: input.sourceMime,
    });
    if (!sourceDecoded.ok) {
      return {
        ok: false,
        status: 400,
        code: sourceDecoded.code,
        message: sourceDecoded.message,
      };
    }
    sourceChecksum = checksumBytes(input.sourceBytes);
    const fitted = fitRgbaToMaxEdge(
      sourceDecoded.rgba,
      sourceDecoded.widthPx,
      sourceDecoded.heightPx,
    );
    const cleaned = cleanUploadedLogo(
      fitted.rgba,
      fitted.width,
      fitted.height,
    );
    logoSimplified = cleaned.simplified;
    sourceDecoded = {
      ...sourceDecoded,
      rgba: cleaned.rgba,
      widthPx: fitted.width,
      heightPx: fitted.height,
    };
    if (cleaned.backgroundRemoved) {
      logoBackgroundRemoved = true;
    }
    if (cleaned.trademarksRemoved) {
      logoTrademarksRemoved = cleaned.trademarkCount;
    }
    uploadQuality = assessArtworkQuality({
      rgba: sourceDecoded.rgba,
      width: sourceDecoded.widthPx,
      height: sourceDecoded.heightPx,
      targetWidthMm: 40,
    });
    // After a photo/gradient flatten — or on an already-flat logo — do not
    // stop the customer with the old photo/gradient message. Low contrast on a
    // now-flat logo is a warning so a usable simplified upload can continue.
    if (uploadQuality.metrics.uniqueColorsApprox <= 120) {
      for (const reason of uploadQuality.reasons) {
        if (
          reason.severity === "reject" &&
          (reason.code === "photo_like" || reason.code === "low_contrast")
        ) {
          reason.severity = "warning";
        }
      }
      const hasReject = uploadQuality.reasons.some((r) => r.severity === "reject");
      const hasWarn = uploadQuality.reasons.some((r) => r.severity === "warning");
      uploadQuality = {
        ...uploadQuality,
        outcome: hasReject
          ? "reject"
          : hasWarn
            ? "accept_with_warning"
            : "accept",
      };
    }
    completedStages.push("quality");
    if (uploadQuality.outcome === "reject") {
      const top = uploadQuality.reasons.find((r) => r.severity === "reject");
      return {
        ok: false,
        status: 422,
        code: "quality_rejected",
        message:
          top?.message ??
          `This image scored ${uploadQuality.score}/100 and isn’t ready for a clean keychain. Try a sharper, flatter logo.`,
        quality: uploadQuality,
      };
    }
  }

  const requestHash = computeRequestHash({
    userId: input.userId,
    prompt,
    style: input.style,
    sourceChecksum,
    maxColors: input.maxColors,
  });

  if (supabase) {
    const dup = await findDuplicateInFlight(
      supabase,
      input.userId,
      requestHash,
    );
    if (dup) {
      return {
        ok: false,
        status: 409,
        code: "duplicate_in_flight",
        message: "An identical generation is already in progress.",
      };
    }
  }

  const inventory = await loadAvailableFilaments(supabase);

  // Customer results are AI generations. Plain-logo remains an API/test path.
  const resolved = input.plainLogo ? null : resolveImageGenerator();
  if (!input.plainLogo) {
    if (!resolved || !resolved.ok) {
      return {
        ok: false,
        status: 503,
        code:
          resolved && !resolved.ok ? resolved.reason : "missing_openai_key",
        message:
          resolved && !resolved.ok
            ? resolved.message
            : "Image generator unavailable.",
      };
    }
  }

  const modelId = input.plainLogo
    ? "plain_logo"
    : resolved && resolved.ok
      ? resolved.generator.id
      : "unknown";

  let designId = input.designId ?? null;
  let generationId: string | null = null;

  if (supabase) {
    if (!designId) {
      const { data: design, error } = await supabase
        .from("designs")
        .insert({
          user_id: input.userId,
          title: prompt.slice(0, 80),
          status: "generating",
          input_mode: input.plainLogo ? "photo_upload" : "ai_prompt",
          prompt,
          configuration: {
            style: input.style,
            maxColors: input.maxColors ?? studioConfig.maxColorsDefault,
            mode: input.plainLogo ? "plain_logo" : "ai",
            preserveOriginalPixels: Boolean(input.plainLogo),
            customerSettings: input.customerSettings ?? null,
            editorSettings: input.customerSettings
              ? {
                  backingColor: input.customerSettings.backgroundColor,
                  shapeStyle: input.customerSettings.shapeStyle,
                  cornerRoundness: input.customerSettings.cornerRoundness,
                  loopPosition: input.customerSettings.loopPosition,
                  loopDiameterMm: input.customerSettings.loopDiameterMm,
                  borderEnabled: input.customerSettings.borderEnabled,
                  borderColor: input.customerSettings.borderColor ?? undefined,
                }
              : undefined,
            nfc: input.customerSettings
              ? {
                  ...resolveStudioNfc(
                    Boolean(input.customerSettings.nfcEnabled),
                    input.customerSettings.nfcUrl,
                  ),
                  mountType: input.customerSettings.nfcEnabled
                    ? "surface"
                    : "none",
                }
              : undefined,
            pivot: "2d_makerworld",
          },
        })
        .select("id")
        .single();
      if (error || !design) {
        return {
          ok: false,
          status: 500,
          code: "design_create_failed",
          message: error?.message ?? "Could not create design.",
        };
      }
      designId = design.id as string;
    } else {
      // Explicit ownership check — do not rely on RLS alone.
      const caller: SessionUser = input.user ?? {
        id: input.userId,
        email: "",
        role: "customer",
      };
      const { data: existing } = await supabase
        .from("designs")
        .select("id, user_id")
        .eq("id", designId)
        .maybeSingle();
      const owned = requireOwnedDesign(caller, existing as {
        id: string;
        user_id: string | null;
      } | null);
      if (!owned.ok) {
        return {
          ok: false,
          status: owned.status,
          code: owned.code,
          message: owned.message,
        };
      }

      const { data: updated, error: updateErr } = await supabase
        .from("designs")
        .update({ status: "generating", prompt })
        .eq("id", designId)
        .eq("user_id", input.userId)
        .select("id")
        .maybeSingle();
      if (updateErr || !updated) {
        return {
          ok: false,
          status: 404,
          code: "not_found",
          message: "Design not found.",
        };
      }
    }

    const { data: gen, error: genErr } = await supabase
      .from("ai_generations")
      .insert({
        user_id: input.userId,
        design_id: designId,
        prompt,
        model: modelId,
        status: "processing",
        request_hash: requestHash,
        token_usage: {
          style: input.style,
          plainLogo: Boolean(input.plainLogo),
          preserveOriginalPixels: Boolean(input.plainLogo),
        },
        cost_cents_estimate: input.plainLogo
          ? 0
          : studioConfig.limits.estimatedCostCentsPerGeneration,
      })
      .select("id")
      .single();

    if (genErr || !gen) {
      return {
        ok: false,
        status: genErr?.code === "23505" ? 409 : 500,
        code: genErr?.code === "23505" ? "duplicate_in_flight" : "gen_create_failed",
        message:
          genErr?.code === "23505"
            ? "An identical generation is already in progress."
            : (genErr?.message ?? "Could not start generation."),
      };
    }
    generationId = gen.id as string;
  } else {
    designId = designId ?? `local-design-${requestHash.slice(0, 12)}`;
    generationId = `local-gen-${Date.now()}`;
  }

  try {
    completedStages.push("prompt");
    let aiResult: ImageGenerationResult;
    if (input.plainLogo) {
      if (!sourceDecoded || !sourceDecoded.ok || !input.sourceBytes) {
        throw new Error("Uploaded logo source missing after validation.");
      }
      // Keep the uploaded pixels. Never restyle or redraw an upload.
      const png = new PNG({
        width: sourceDecoded.widthPx,
        height: sourceDecoded.heightPx,
      });
      png.data = Buffer.from(sourceDecoded.rgba);
      aiResult = {
        bytes: PNG.sync.write(png),
        mimeType: "image/png",
        model: "plain_logo",
        provider: "dev_only_mock",
        estimatedCostCents: 0,
      };
    } else {
      if (!resolved || !resolved.ok) {
        throw new Error("Image generator unavailable.");
      }
      const sourceImage =
        sourceDecoded && sourceDecoded.ok
          ? {
              // Composite onto a contrasting plate so black lettering on a
              // transparent upload stays visible to the image model.
              bytes: encodePng(
                flattenLogoOntoContrast(
                  sourceDecoded.rgba,
                  sourceDecoded.widthPx,
                  sourceDecoded.heightPx,
                ),
                sourceDecoded.widthPx,
                sourceDecoded.heightPx,
              ),
              mimeType: "image/png",
            }
          : undefined;
      aiResult = await resolved.generator.generate({
        prompt,
        style: input.style,
        maxColors: input.maxColors,
        requestId: generationId!,
        sourceImage,
        allowedColors: inventory.map((c) => ({
          name: c.colorName,
          hex: c.colorHex,
        })),
      });
    }
    completedStages.push("generate");
    const decodedArtwork = await rgbaFromPngOrSource(
      aiResult.bytes,
      input.plainLogo ? sourceDecoded : null,
    );
    const artworkRgba = fitRgbaToMaxEdge(
      decodedArtwork.rgba,
      decodedArtwork.width,
      decodedArtwork.height,
    );

    const preservePixels = Boolean(input.plainLogo);
    const prepared = prepareManufacturableArtwork({
      rgba: artworkRgba.rgba,
      width: artworkRgba.width,
      height: artworkRgba.height,
      maxColors: input.maxColors,
      inventory,
      preserveOriginalPixels: preservePixels,
      requiredColors:
        input.customerSettings?.designColors ??
        input.customerSettings?.logoColors ??
        [],
    });
    const withoutMarks = removeTrademarkMarks(
      prepared.rgba,
      prepared.width,
      prepared.height,
    );
    if (withoutMarks.removed) {
      prepared.rgba = withoutMarks.rgba;
      prepared.png = encodePng(
        withoutMarks.rgba,
        prepared.width,
        prepared.height,
      );
      logoTrademarksRemoved = Math.max(
        logoTrademarksRemoved,
        withoutMarks.markCount,
      );
    }
    completedStages.push("quantize");

    let previewUrl: string | null = null;
    let assetId: string | null = null;
    let originalUploadPath: string | null = null;

    if (supabase && designId && generationId) {
      if (preservePixels && sourceDecoded?.ok && input.sourceBytes) {
        const originalPng = new PNG({
          width: sourceDecoded.widthPx,
          height: sourceDecoded.heightPx,
        });
        originalPng.data = Buffer.from(sourceDecoded.rgba);
        const originalBytes = PNG.sync.write(originalPng);
        const originalPath = buildUserObjectPath(
          input.userId,
          "original-upload.png",
        );
        const originalUploaded = await uploadPrivateBytes(supabase, {
          bucket: studioConfig.storage.outputsBucket,
          path: originalPath,
          bytes: originalBytes,
          contentType: "image/png",
        });
        if (!("error" in originalUploaded)) {
          originalUploadPath = originalPath;
        }
      }
      const path = buildUserObjectPath(input.userId, "artwork.png");
      const uploaded = await uploadPrivateBytes(supabase, {
        bucket: studioConfig.storage.outputsBucket,
        path,
        bytes: prepared.png,
        contentType: "image/png",
      });

      if ("error" in uploaded) {
        throw new Error(uploaded.error);
      }

      const { data: asset, error: assetErr } = await supabase
        .from("uploaded_assets")
        .insert({
          user_id: input.userId,
          design_id: designId,
          storage_bucket: studioConfig.storage.outputsBucket,
          storage_path: path,
          mime_type: "image/png",
          byte_size: prepared.png.byteLength,
          width_px: prepared.width,
          height_px: prepared.height,
          checksum_sha256: checksumBytes(prepared.png),
          is_private: true,
          metadata: {
            kind: "manufacturable_artwork",
            colors: prepared.colors,
            warnings: prepared.warnings,
            provider: aiResult.provider,
            style: input.style,
          },
        })
        .select("id")
        .single();

      if (assetErr || !asset) {
        throw new Error(assetErr?.message ?? "Asset insert failed");
      }

      assetId = asset.id as string;

      await supabase
        .from("ai_generations")
        .update({
          status: "succeeded",
          result_asset_id: asset.id,
          model: aiResult.model,
          cost_cents_estimate: aiResult.estimatedCostCents,
          completed_at: new Date().toISOString(),
          token_usage: {
            style: input.style,
            provider: aiResult.provider,
            revisedPrompt: aiResult.revisedPrompt ?? null,
          },
        })
        .eq("id", generationId);

      await supabase
        .from("designs")
        .update({
          status: "needs_review",
          configuration: {
            style: input.style,
            maxColors: prepared.maxColors,
            colors: prepared.colors,
            warnings: prepared.warnings,
            latestAssetId: asset.id,
            mode: input.plainLogo ? "plain_logo" : "ai",
            preserveOriginalPixels: Boolean(input.plainLogo),
            originalUploadPath,
            customerSettings: input.customerSettings ?? null,
            editorSettings: input.customerSettings
              ? {
                  backingColor: input.customerSettings.backgroundColor,
                  shapeStyle: input.customerSettings.shapeStyle,
                  cornerRoundness: input.customerSettings.cornerRoundness,
                  loopPosition: input.customerSettings.loopPosition,
                  loopDiameterMm: input.customerSettings.loopDiameterMm,
                  borderEnabled: input.customerSettings.borderEnabled,
                  borderColor: input.customerSettings.borderColor ?? undefined,
                }
              : undefined,
            nfc: input.customerSettings
              ? {
                  ...resolveStudioNfc(
                    Boolean(input.customerSettings.nfcEnabled),
                    input.customerSettings.nfcUrl,
                  ),
                  mountType: input.customerSettings.nfcEnabled
                    ? "surface"
                    : "none",
                }
              : undefined,
            maskReviewRequired: prepared.warnings.some(
              (w) => w.code === "background_ambiguous",
            ),
            maskReviewed: false,
            pivot: "2d_makerworld",
          },
        })
        .eq("id", designId)
        .eq("user_id", input.userId);

      previewUrl = customerPreviewPath(designId);
    } else {
      rememberLocalPreview(designId, input.userId, prepared.png);
      // Tests still read the pixels from this field. Customer pages draw a
      // canvas and do not expose a download or save link.
      previewUrl = `data:image/png;base64,${prepared.png.toString("base64")}`;
      recordLocalUsage(input.userId, aiResult.estimatedCostCents);
    }

    completedStages.push("store");
    // Surface upload quality notes as soft pipeline warnings (best-effort codes).
    const qualityWarnings: PipelineWarning[] = (
      uploadQuality?.reasons.filter((r) => r.severity !== "reject") ?? []
    ).map((r) => ({
      code: "low_contrast" as const,
      message: r.message,
    }));
    if (logoTrademarksRemoved > 0) {
      qualityWarnings.unshift({
        code: "trademarks_removed",
        message:
          "Tiny trademark marks were removed because they are too small to print. The words and graphic were kept.",
      });
    }
    if (logoBackgroundRemoved) {
      qualityWarnings.unshift({
        code: "background_removed",
        message:
          "The uploaded logo background was removed. The words and graphic were kept.",
      });
    }
    if (logoSimplified) {
      qualityWarnings.unshift({
        code: "logo_simplified",
        message:
          "This upload was simplified into solid colors so it can be used as a logo. The words and graphic were kept.",
      });
    }

    return {
      ok: true,
      designId: designId!,
      generationId: generationId!,
      assetId,
      provider: aiResult.provider,
      warnings: [...qualityWarnings, ...prepared.warnings],
      colors: prepared.colors.map((c) => ({
        hex: c.hex,
        filamentId: c.filamentId,
        filamentName: c.filamentName,
      })),
      previewUrl,
      width: prepared.width,
      height: prepared.height,
      maxColors: prepared.maxColors,
      completedStages: [...completedStages],
      quality: uploadQuality,
      maskReview: preservePixels
        ? buildMaskReviewPayload({
            rgba: artworkRgba.rgba,
            width: artworkRgba.width,
            height: artworkRgba.height,
          })
        : null,
    };
  } catch (err) {
    if (supabase && generationId) {
      await supabase
        .from("ai_generations")
        .update({
          status: "failed",
          error_message: err instanceof Error ? err.message : "Generation failed",
          completed_at: new Date().toISOString(),
        })
        .eq("id", generationId);
      if (designId) {
        await supabase
          .from("designs")
          .update({ status: "draft" })
          .eq("id", designId)
          .eq("user_id", input.userId);
      }
    }
    return {
      ok: false,
      status: 502,
      code: "generation_failed",
      message: err instanceof Error ? err.message : "Generation failed",
    };
  }
}

async function rgbaFromPngOrSource(
  pngBytes: Uint8Array,
  sourceDecoded: Awaited<ReturnType<typeof decodeAndValidateUpload>> | null,
): Promise<{ rgba: Uint8Array; width: number; height: number }> {
  try {
    const png = PNG.sync.read(Buffer.from(pngBytes));
    return {
      rgba: new Uint8Array(png.data),
      width: png.width,
      height: png.height,
    };
  } catch {
    if (sourceDecoded && sourceDecoded.ok) {
      return {
        rgba: sourceDecoded.rgba,
        width: sourceDecoded.widthPx,
        height: sourceDecoded.heightPx,
      };
    }
    // Last resort: solid square for DEV_ONLY 1×1 mock — expand for pipeline.
    const size = 64;
    const rgba = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      rgba[i * 4] = 15;
      rgba[i * 4 + 1] = 118;
      rgba[i * 4 + 2] = 110;
      rgba[i * 4 + 3] = 255;
    }
    // Punch a transparent corner so bg-removal / silhouette has something to do.
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        rgba[(y * size + x) * 4 + 3] = 0;
      }
    }
    return { rgba, width: size, height: size };
  }
}
