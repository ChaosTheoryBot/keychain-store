import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioUser, assertOwnsResource } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";
import { AMS_MAX_FILAMENT_COLORS, PRINT_DEFAULTS } from "@/config/print-defaults";
import { convertApprovedImageToKeychainAsync } from "@/lib/studio/convert-to-keychain";
import type { AiContourResult } from "@/lib/studio/ai-contour";
import { parseStoredDesignAnalysis } from "@/lib/studio/design-analysis";
import { downloadPng, loadMaskFromConfig } from "@/lib/studio/logo-artwork";
import {
  editorSettingsEqual,
  normalizeEditorSettings,
  shapeModeFromStyle,
  type EditorSettings,
} from "@/lib/studio/editor-settings";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { snapHexToInventory } from "@/config/filament-inventory";
import {
  designExceedsColorLimit,
  uniqueDesignColors,
} from "@/lib/studio/logo-colors";
import { PNG } from "pngjs";
import {
  buildUserObjectPath,
  createSignedUrl,
  uploadPrivateBytes,
} from "@/lib/storage/signed-url";
import { studioConfig } from "@/config/studio";
import {
  nfcFromDesignConfiguration,
  readStudioNfcInput,
  resolveStudioNfc,
  studioNfcLinkIssue,
} from "@/lib/studio/nfc";

export const dynamic = "force-dynamic";

const paletteSchema = z
  .array(
    z.object({
      hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
      filamentId: z.string().nullable().optional(),
      filamentName: z.string().nullable().optional(),
    }),
  )
  .max(AMS_MAX_FILAMENT_COLORS)
  .optional();

const bodySchema = z.object({
  designId: z.string().uuid(),
  /** Optional — when omitted, resolved from design.configuration.latestAssetId. */
  assetId: z.string().uuid().optional().nullable(),
  palette: paletteSchema,
  text: z.string().max(48).optional(),
  shape: z.enum(["contour", "shape"]).optional(),
  cornerRoundness: z.number().min(0).max(1).optional(),
  holePlacement: z.enum(["top", "left", "right", "bottom"]).optional(),
  sizeMm: z.number().optional(),
  contourThicknessMm: z.number().optional(),
  smoothness: z.number().optional(),
  backingColor: z.string().optional(),
  borderEnabled: z.boolean().optional(),
  borderColor: z.string().optional(),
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
  nfcEnabled: z.boolean().optional(),
  nfcUrl: z.string().max(2048).optional().nullable(),
});

function approveNfcSelection(
  raw: unknown,
  parsed: z.infer<typeof bodySchema> | null,
  stored: unknown,
) {
  const fromBody = readStudioNfcInput(
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null,
  );
  if (fromBody.specified || parsed?.nfcEnabled != null || parsed?.nfcUrl != null) {
    const enabled = parsed?.nfcEnabled ?? fromBody.enabled;
    const url = parsed?.nfcUrl ?? fromBody.url;
    return resolveStudioNfc(Boolean(enabled), url);
  }
  return nfcFromDesignConfiguration(stored);
}

/**
 * Approve the customer's image, then run automatic image-to-keychain conversion
 * (bg remove, AMS ≤4 color reduction, silhouette print defaults).
 */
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
  let parsed: z.infer<typeof bodySchema> | null = null;
  try {
    parsed = bodySchema.parse(raw);
  } catch {
    // Dev-local path may send non-uuid design ids
    if (!raw || typeof raw !== "object") {
      return NextResponse.json(
        { error: "Invalid body", code: "invalid_body" },
        { status: 400 },
      );
    }
  }

  const localNfc = approveNfcSelection(raw, parsed, null);
  const localNfcIssue = studioNfcLinkIssue(localNfc.enabled, localNfc.targetUrl);
  if (localNfcIssue) {
    return NextResponse.json(
      { error: localNfcIssue.message, code: localNfcIssue.code },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    const designId =
      parsed?.designId ??
      (raw && typeof raw === "object" && "designId" in raw
        ? String((raw as { designId: string }).designId)
        : "local");
    const palette =
      parsed?.palette?.slice(0, AMS_MAX_FILAMENT_COLORS) ??
      DEFAULT_FILAMENT_INVENTORY.slice(0, 2).map((f) => ({
        hex: f.colorHex,
        filamentId: f.id,
        filamentName: f.colorName,
      }));

    // Synthetic conversion for local/dev without storage.
    const png = new PNG({ width: 64, height: 64 });
    for (let i = 0; i < 64 * 64; i++) {
      const o = i << 2;
      png.data[o] = 15;
      png.data[o + 1] = 118;
      png.data[o + 2] = 110;
      png.data[o + 3] = 255;
    }
    const localShape =
      parsed?.shape ??
      (raw &&
      typeof raw === "object" &&
      "shape" in raw &&
      ((raw as { shape?: string }).shape === "shape" ||
        (raw as { shape?: string }).shape === "contour")
        ? (raw as { shape: "contour" | "shape" }).shape
        : undefined);
    const localRoundness =
      parsed?.cornerRoundness ??
      (raw &&
      typeof raw === "object" &&
      "cornerRoundness" in raw &&
      typeof (raw as { cornerRoundness?: unknown }).cornerRoundness === "number"
        ? (raw as { cornerRoundness: number }).cornerRoundness
        : undefined);
    const localHole =
      parsed?.holePlacement ??
      (raw &&
      typeof raw === "object" &&
      "holePlacement" in raw &&
      ["top", "left", "right", "bottom"].includes(
        String((raw as { holePlacement?: string }).holePlacement),
      )
        ? (raw as { holePlacement: "top" | "left" | "right" | "bottom" })
            .holePlacement
        : undefined);
    const conversion = await convertApprovedImageToKeychainAsync({
      rgba: Uint8Array.from(png.data),
      width: 64,
      height: 64,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      inventory: DEFAULT_FILAMENT_INVENTORY,
      shape: localShape,
      cornerRoundness: localRoundness,
      holePlacement: localHole,
      forceGeometricContour: true,
      preserveOriginalPixels: true,
    });
    conversion.snapshot.palette = palette;
    if (parsed?.text) conversion.snapshot.text = parsed.text;
    conversion.snapshot.nfc = {
      ...localNfc,
      mountType: localNfc.enabled ? "surface" : "none",
    };

    return NextResponse.json({
      ok: true,
      designId,
      status: "approved",
      storageConfigured: false,
      mode: "dev_only_local",
      conversion: conversion.snapshot,
      printDefaults: PRINT_DEFAULTS,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      userNote: conversion.aiContour?.userNote ?? null,
      nfc: conversion.snapshot.nfc,
    });
  }

  if (!parsed) {
    return NextResponse.json(
      { error: "Invalid body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data: design } = await supabase
    .from("designs")
    .select("id, user_id, status, configuration, approved_asset_id")
    .eq("id", parsed.designId)
    .maybeSingle();

  if (!design || !assertOwnsResource(authz.user, design.user_id as string)) {
    return NextResponse.json(
      { error: "Design not found", code: "not_found" },
      { status: 404 },
    );
  }

  const prevConfigEarly =
    design.configuration && typeof design.configuration === "object"
      ? (design.configuration as Record<string, unknown>)
      : {};
  const approvedNfc = approveNfcSelection(raw, parsed, prevConfigEarly);
  const approvedNfcIssue = studioNfcLinkIssue(
    approvedNfc.enabled,
    approvedNfc.targetUrl,
  );
  if (approvedNfcIssue) {
    return NextResponse.json(
      { error: approvedNfcIssue.message, code: approvedNfcIssue.code },
      { status: 400 },
    );
  }
  const approvedNfcConfig = {
    ...approvedNfc,
    mountType: approvedNfc.enabled ? "surface" : "none",
  };
  const resolvedAssetId =
    parsed.assetId ??
    (typeof prevConfigEarly.latestAssetId === "string"
      ? prevConfigEarly.latestAssetId
      : null) ??
    (typeof design.approved_asset_id === "string"
      ? design.approved_asset_id
      : null);

  if (!resolvedAssetId) {
    return NextResponse.json(
      {
        error:
          "No artwork asset on this design yet. Create from logo or generate first.",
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
      { error: "Asset not found for this design", code: "not_found" },
      { status: 404 },
    );
  }

  // Download approved image bytes for automatic conversion.
  const { data: fileData, error: dlErr } = await supabase.storage
    .from(asset.storage_bucket as string)
    .download(asset.storage_path as string);

  let conversionSnapshot: Record<string, unknown> | null = null;
  let convertedAssetId: string | null = null;
  let wantShape: "contour" | "shape" =
    parsed.shape === "shape" ? "shape" : "contour";
  let wantHole: "top" | "left" | "right" | "bottom" =
    parsed.holePlacement === "left" ||
    parsed.holePlacement === "right" ||
    parsed.holePlacement === "bottom"
      ? parsed.holePlacement
      : "top";
  let wantEditor: ReturnType<typeof normalizeEditorSettings> | null = null;

  if (!dlErr && fileData) {
    const buf = Buffer.from(await fileData.arrayBuffer());
    let rgba: Uint8Array;
    let width: number;
    let height: number;
    try {
      const decoded = PNG.sync.read(buf);
      width = decoded.width;
      height = decoded.height;
      rgba = Uint8Array.from(decoded.data);
      const originalPath =
        typeof prevConfigEarly.originalUploadPath === "string"
          ? prevConfigEarly.originalUploadPath
          : null;
      if (originalPath) {
        const original = await downloadPng(
          supabase,
          studioConfig.storage.outputsBucket,
          originalPath,
        );
        if (original) {
          width = original.width;
          height = original.height;
          rgba = Uint8Array.from(original.data);
        }
      }
    } catch {
      return NextResponse.json(
        { error: "Approved asset is not a readable PNG", code: "bad_asset" },
        { status: 400 },
      );
    }

    const { data: inventoryRows } = await supabase
      .from("filament_inventory")
      .select("id, color_name, color_hex, brand")
      .eq("is_available", true);

    const inventory =
      inventoryRows?.map((row) => ({
        id: row.id as string,
        colorName: row.color_name as string,
        colorHex: row.color_hex as string,
        brand: (row.brand as string) ?? undefined,
      })) ?? DEFAULT_FILAMENT_INVENTORY;

    const customerSettings =
      prevConfigEarly.customerSettings &&
      typeof prevConfigEarly.customerSettings === "object"
        ? (prevConfigEarly.customerSettings as Record<string, unknown>)
        : null;
    if (customerSettings) {
      const logoColors = Array.isArray(customerSettings.logoColors)
        ? customerSettings.logoColors.filter(
            (value): value is string => typeof value === "string",
          )
        : [];
      const borderOn =
        parsed.borderEnabled ?? Boolean(customerSettings.borderEnabled);
      const liveColors = uniqueDesignColors({
        backgroundHex: snapHexToInventory(
          parsed.backingColor ??
            String(customerSettings.backgroundColor ?? ""),
          inventory,
        ),
        wordHex:
          typeof customerSettings.wordColor === "string" &&
          customerSettings.wordColor
            ? snapHexToInventory(customerSettings.wordColor, inventory)
            : null,
        borderHex: borderOn
          ? snapHexToInventory(
              parsed.borderColor ??
                String(customerSettings.borderColor ?? ""),
              inventory,
            )
          : null,
        logoHexes: logoColors.map((hex) => snapHexToInventory(hex, inventory)),
      });
      if (designExceedsColorLimit(liveColors)) {
        return NextResponse.json(
          {
            error:
              "This design uses more than 4 colors. Change the colors until the whole design uses at most 4 store colors.",
            code: "too_many_colors",
          },
          { status: 400 },
        );
      }
    }

    // Reuse Contour already approved in Studio when loop side matches.
    const prevAi = prevConfigEarly.aiContour as
      | (Partial<AiContourResult> & {
          holePlacement?: string;
          contourAssetId?: string | null;
        })
      | undefined;
    let precomputed: AiContourResult | null = null;
    const storedEditor = prevConfigEarly.editorSettings
      ? normalizeEditorSettings(
          prevConfigEarly.editorSettings as Partial<EditorSettings>,
          inventory,
        )
      : null;
    wantEditor =
      parsed.sizeMm != null ||
      parsed.contourThicknessMm != null ||
      parsed.smoothness != null ||
      parsed.backingColor != null ||
      parsed.borderEnabled != null ||
      parsed.borderColor != null ||
      parsed.loopDiameterMm != null ||
      parsed.bridgeThicknessMm != null ||
      parsed.shapeStyle != null
        ? normalizeEditorSettings(
            {
              ...storedEditor,
              sizeMm: parsed.sizeMm,
              contourThicknessMm: parsed.contourThicknessMm,
              smoothness: parsed.smoothness,
              backingColor: parsed.backingColor,
              borderEnabled: parsed.borderEnabled,
              borderColor: parsed.borderColor,
              loopPosition: parsed.holePlacement,
              loopDiameterMm: parsed.loopDiameterMm,
              bridgeThicknessMm: parsed.bridgeThicknessMm,
              shapeStyle: parsed.shapeStyle,
              cornerRoundness: parsed.cornerRoundness,
            },
            inventory,
          )
        : storedEditor;
    wantShape = wantEditor
      ? shapeModeFromStyle(wantEditor.shapeStyle)
      : parsed.shape === "shape"
        ? "shape"
        : "contour";
    wantHole =
      (wantEditor?.loopPosition ?? parsed.holePlacement) === "left" ||
      (wantEditor?.loopPosition ?? parsed.holePlacement) === "right" ||
      (wantEditor?.loopPosition ?? parsed.holePlacement) === "bottom"
        ? ((wantEditor?.loopPosition ?? parsed.holePlacement) as
            | "left"
            | "right"
            | "bottom")
        : "top";
    const editorMatches =
      !wantEditor ||
      !storedEditor ||
      editorSettingsEqual(wantEditor, storedEditor);
    if (
      (wantShape === "contour" || Boolean(wantEditor)) &&
      editorMatches &&
      typeof prevAi?.contourAssetId === "string"
    ) {
      const { data: contourAsset } = await supabase
        .from("uploaded_assets")
        .select("storage_bucket, storage_path")
        .eq("id", prevAi.contourAssetId)
        .maybeSingle();
      if (contourAsset?.storage_path && prevAi.holePlacement === wantHole) {
        const { data: cBytes } = await supabase.storage
          .from(
            (contourAsset.storage_bucket as string) ||
              studioConfig.storage.outputsBucket,
          )
          .download(contourAsset.storage_path as string);
        if (cBytes) {
          const cBuf = Buffer.from(await cBytes.arrayBuffer());
          const cPng = PNG.sync.read(cBuf);
          precomputed = {
            png: cBuf,
            width: cPng.width,
            height: cPng.height,
            widthMm: Number(prevAi.widthMm) || 40,
            heightMm: Number(prevAi.heightMm) || 40,
            holePlacement: wantHole,
            marginMm: Number(prevAi.marginMm) || PRINT_DEFAULTS.borderMm,
            source: (prevAi.source as "ai" | "geometric") || "ai",
            userNote: prevAi.userNote ?? null,
            attempts: Array.isArray(prevAi.attempts)
              ? (prevAi.attempts as AiContourResult["attempts"])
              : [],
            bestScore: Number(prevAi.bestScore) || 0,
            totalLatencyMs: Number(prevAi.totalLatencyMs) || 0,
            totalCostCents: Number(prevAi.totalCostCents) || 0,
            usedFallback: Boolean(prevAi.usedFallback),
          };
        }
      }
    }

    const conversion = await convertApprovedImageToKeychainAsync({
      rgba,
      width,
      height,
      maxColors: AMS_MAX_FILAMENT_COLORS,
      inventory,
      shape: wantShape,
      cornerRoundness: wantEditor?.cornerRoundness ?? parsed.cornerRoundness,
      holePlacement: wantHole,
      precomputedContour: precomputed,
      editorSettings: wantEditor,
      cachedAnalysis: parseStoredDesignAnalysis(prevConfigEarly.designAnalysis),
      foregroundMask: await loadMaskFromConfig(supabase, prevConfigEarly),
      preserveOriginalPixels: Boolean(
        prevConfigEarly.preserveOriginalPixels ||
          prevConfigEarly.mode === "plain_logo" ||
          prevConfigEarly.mode === "preserve_upload",
      ),
      requiredColors: Array.isArray(customerSettings?.designColors)
        ? customerSettings.designColors.filter(
            (value): value is string => typeof value === "string",
          )
        : Array.isArray(customerSettings?.logoColors)
          ? customerSettings.logoColors.filter(
              (value): value is string => typeof value === "string",
            )
          : [],
    });

    if (parsed.palette?.length) {
      conversion.snapshot.palette = parsed.palette
        .slice(0, AMS_MAX_FILAMENT_COLORS)
        .map((swatch) => ({
          ...swatch,
          hex: snapHexToInventory(swatch.hex, inventory),
        }));
    }
    if (parsed.text?.trim()) {
      conversion.snapshot.text = parsed.text.trim().slice(0, 48);
    }

    const path = buildUserObjectPath(authz.user.id, "converted-keychain.png");
    const uploaded = await uploadPrivateBytes(supabase, {
      bucket: studioConfig.storage.outputsBucket,
      path,
      bytes: conversion.png,
      contentType: "image/png",
    });

    if (!("error" in uploaded)) {
      const { data: convertedAsset } = await supabase
        .from("uploaded_assets")
        .insert({
          user_id: authz.user.id,
          design_id: parsed.designId,
          storage_bucket: studioConfig.storage.outputsBucket,
          storage_path: path,
          mime_type: "image/png",
          byte_size: conversion.png.byteLength,
          width_px: conversion.width,
          height_px: conversion.height,
          is_private: true,
          metadata: {
            kind: "converted_artwork",
            maxColors: AMS_MAX_FILAMENT_COLORS,
            colors: conversion.colors,
          },
        })
        .select("id")
        .single();
      convertedAssetId = (convertedAsset?.id as string) ?? null;
    }

    conversionSnapshot = {
      ...conversion.snapshot,
      convertedAssetId,
    };
  }

  const prevConfig = prevConfigEarly;

  const { error } = await supabase
    .from("designs")
    .update({
      status: "approved",
      // Prefer baked plate+loop asset for MakerWorld download / preview.
      approved_asset_id: convertedAssetId ?? resolvedAssetId,
      configuration: {
        ...prevConfig,
        conversion: conversionSnapshot,
        printDefaults: PRINT_DEFAULTS,
        maxColors: AMS_MAX_FILAMENT_COLORS,
        approvedPalette: parsed.palette?.slice(0, AMS_MAX_FILAMENT_COLORS) ?? null,
        text: parsed.text?.trim() || prevConfig.text || "",
        shape: wantShape,
        cornerRoundness:
          wantEditor?.cornerRoundness ?? parsed.cornerRoundness ?? 0.35,
        holePlacement: wantHole,
        editorSettings: wantEditor ?? prevConfig.editorSettings ?? null,
        shapeStyle: wantEditor?.shapeStyle ?? prevConfig.shapeStyle ?? null,
        sourceAssetId: resolvedAssetId,
        nfc: approvedNfcConfig,
        customerSettings:
          prevConfig.customerSettings &&
          typeof prevConfig.customerSettings === "object"
            ? {
                ...(prevConfig.customerSettings as Record<string, unknown>),
                nfcEnabled: approvedNfc.enabled,
                nfcUrl: approvedNfc.targetUrl,
              }
            : prevConfig.customerSettings ?? null,
      },
    })
    .eq("id", parsed.designId)
    .eq("user_id", authz.user.id);

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "approve_failed" },
      { status: 500 },
    );
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "design.approved_and_converted",
    entity_type: "design",
    entity_id: parsed.designId,
    metadata: {
      assetId: resolvedAssetId,
      convertedAssetId,
      maxColors: AMS_MAX_FILAMENT_COLORS,
    },
  });

  let previewUrl: string | null = null;
  // Prefer baked plate+loop PNG for MakerWorld / studio preview.
  if (convertedAssetId) {
    const { data: converted } = await supabase
      .from("uploaded_assets")
      .select("storage_bucket, storage_path")
      .eq("id", convertedAssetId)
      .maybeSingle();
    if (converted?.storage_path) {
      const signed = await createSignedUrl(
        supabase,
        (converted.storage_bucket as string) ||
          studioConfig.storage.outputsBucket,
        converted.storage_path as string,
      );
      if ("signedUrl" in signed) previewUrl = signed.signedUrl;
    }
  }
  if (!previewUrl && asset.storage_bucket && asset.storage_path) {
    const signed = await createSignedUrl(
      supabase,
      asset.storage_bucket as string,
      asset.storage_path as string,
    );
    if ("signedUrl" in signed) previewUrl = signed.signedUrl;
  }

  const userNote =
    conversionSnapshot &&
    typeof (conversionSnapshot as { aiContour?: { userNote?: string | null } })
      .aiContour?.userNote === "string"
      ? (conversionSnapshot as { aiContour: { userNote: string } }).aiContour
          .userNote
      : null;

  return NextResponse.json({
    ok: true,
    designId: parsed.designId,
    status: "approved",
    storageConfigured: true,
    conversion: conversionSnapshot,
    previewUrl,
    shape: wantShape,
    cornerRoundness:
      wantEditor?.cornerRoundness ?? parsed.cornerRoundness ?? 0.35,
    holePlacement: wantHole,
    maxColors: AMS_MAX_FILAMENT_COLORS,
    userNote,
    nfc: approvedNfcConfig,
  });
}
