import { NextResponse } from "next/server";
import { z } from "zod";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import {
  DEFAULT_STUDIO_STYLE,
  resolveMaxColors,
  resolveStudioStyle,
  STUDIO_STYLES,
} from "@/config/studio";
import { requireStudioUser } from "@/lib/studio/authz";
import { runStudioGeneration } from "@/lib/studio/generate-service";
import { resolveStudioSession } from "@/lib/studio/session";
import { resolveGenerationsPerDay } from "@/lib/studio/studio-settings";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { loadAvailableFilaments } from "@/lib/studio/load-filaments";
import { assertStoreNozzle } from "@/config/nozzle";
import { decodeAndValidateUpload, encodePng } from "@/lib/uploads/decode";
import { cleanUploadedLogo } from "@/lib/image-pipeline/clean-uploaded-logo";
import {
  analyzeLogoElements,
  designExceedsColorLimit,
  recolorLogoElements,
  splitLogoWordsAndGraphic,
  uniqueDesignColors,
  wordRemapCanFitDesign,
} from "@/lib/studio/logo-colors";
import {
  chooseLogoWordColor,
  nearestCandidateColor,
} from "@/lib/studio/word-contrast";
import { flattenLogoOntoContrast } from "@/lib/studio/logo-visibility";
import { snapHexToInventory } from "@/config/filament-inventory";
import {
  composeStudioInstructions,
  customerShapeToEditor,
  hasLogoOrWords,
  isCustomerShape,
  DEFAULT_CUSTOMER_LOOP_DIAMETER_MM,
  resolveCustomerLoopSide,
  resolveStoreColor,
  wordsMeetLimit,
} from "@/lib/studio/customer-flow";
import {
  parseStudioNfcEnabled,
  resolveStudioNfc,
  studioNfcLinkIssue,
} from "@/lib/studio/nfc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
/** Image generation plus pipeline work can exceed the default Worker window. */
export const maxDuration = 120;

const bodySchema = z.object({
  prompt: z.string().min(3).max(2000),
  style: z.enum(STUDIO_STYLES),
  designId: z.string().uuid().optional().nullable(),
  maxColors: z.number().int().min(1).max(8).optional(),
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

  const { configured } = getPublicSupabaseEnv();
  // Match approve: DEV_ONLY local sessions must not hit Supabase RLS without a JWT.
  const supabase =
    configured && mode !== "dev_only_local" ? await createClient() : null;
  const limits = await resolveGenerationsPerDay(supabase);
  const hardMax = limits.allowExtraFilamentColors
    ? Math.max(AMS_MAX_FILAMENT_COLORS, 8)
    : AMS_MAX_FILAMENT_COLORS;

  const contentType = request.headers.get("content-type") ?? "";
  let prompt = "";
  let styleRaw: string = DEFAULT_STUDIO_STYLE;
  let designId: string | null = null;
  let maxColors: number | undefined;
  let sourceBytes: Uint8Array | null = null;
  let sourceMime: string | null = null;
  let sourceFilename: string | null = null;
  let plainLogo = false;
  let customerSettings: {
    words: string;
    shape: "corner" | "rounded" | "contour";
    backgroundColor: string;
    wordColor: string;
    loopSide:
      | "top"
      | "left"
      | "right"
      | "bottom"
      | "top_left"
      | "top_right"
      | "bottom_left"
      | "bottom_right";
    borderEnabled: boolean;
    borderColor: string;
    changes: string;
    nfcEnabled: boolean;
    nfcUrl: string;
  } | null = null;
  let snappedBackground: string | undefined;
  let snappedWordColor: string | undefined;
  let snappedBorderColor: string | null = null;
  let snappedLogoColors: string[] = [];
  let snappedDesignColors: string[] = [];
  let logoWordColorName: string | null = null;
  let logoWordColorHex: string | null = null;
  let requestedNozzle: unknown = null;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      requestedNozzle = {
        nozzleMm: form.get("nozzleMm") ?? form.get("nozzle_mm") ?? form.get("nozzle"),
      };
      prompt = String(form.get("prompt") ?? "");
      styleRaw = String(form.get("style") ?? DEFAULT_STUDIO_STYLE);
      designId = (form.get("designId") as string) || null;
      plainLogo =
        String(form.get("plainLogo") ?? "") === "1" ||
        String(form.get("plainLogo") ?? "").toLowerCase() === "true";
      const maxRaw = form.get("maxColors");
      if (maxRaw != null && String(maxRaw).length) {
        maxColors = resolveMaxColors(Number(maxRaw), hardMax);
      }
      const file = form.get("file");
      if (file && typeof file === "object" && "arrayBuffer" in file) {
        const buf = Buffer.from(await (file as File).arrayBuffer());
        if (buf.length > 0) {
          sourceBytes = new Uint8Array(buf);
          sourceMime = (file as File).type || null;
          sourceFilename = (file as File).name || null;
        }
      }
      const shapeRaw = String(form.get("shape") ?? "");
      if (isCustomerShape(shapeRaw)) {
        customerSettings = {
          words: String(form.get("words") ?? ""),
          shape: shapeRaw,
          backgroundColor: String(form.get("backgroundColor") ?? ""),
          wordColor: String(form.get("wordColor") ?? ""),
          loopSide: resolveCustomerLoopSide(form.get("loopSide")),
          borderEnabled:
            String(form.get("borderEnabled") ?? "") === "1" ||
            String(form.get("borderEnabled") ?? "").toLowerCase() === "true",
          borderColor: String(form.get("borderColor") ?? ""),
          changes: String(form.get("changes") ?? ""),
          nfcEnabled: parseStudioNfcEnabled(form.get("nfcEnabled")),
          nfcUrl: String(form.get("nfcUrl") ?? ""),
        };
      }
    } else {
      const json = await request.json();
      requestedNozzle = json;
      const parsed = bodySchema.parse(json);
      prompt = parsed.prompt;
      styleRaw = parsed.style;
      designId = parsed.designId ?? null;
      maxColors =
        parsed.maxColors != null
          ? resolveMaxColors(parsed.maxColors, hardMax)
          : undefined;
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", code: "invalid_body" },
      { status: 400 },
    );
  }

  const nozzle = assertStoreNozzle(requestedNozzle);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }

  if (customerSettings) {
    if (!hasLogoOrWords(Boolean(sourceBytes?.length), customerSettings.words)) {
      return NextResponse.json(
        {
          error: "Add a logo, words, or both before generating.",
          code: "logo_or_words_required",
        },
        { status: 400 },
      );
    }
    if (!wordsMeetLimit(customerSettings.words)) {
      return NextResponse.json(
        { error: "Words must be 48 characters or fewer.", code: "invalid_words" },
        { status: 400 },
      );
    }
    const nfcIssue = studioNfcLinkIssue(
      customerSettings.nfcEnabled,
      customerSettings.nfcUrl,
    );
    if (nfcIssue) {
      return NextResponse.json(
        { error: nfcIssue.message, code: nfcIssue.code },
        { status: 400 },
      );
    }
    const inventory = await loadAvailableFilaments(supabase);
    const background = resolveStoreColor(
      customerSettings.backgroundColor,
      inventory,
    );
    const wordColor = customerSettings.words.trim()
      ? resolveStoreColor(customerSettings.wordColor, inventory)
      : null;
    const borderColor = customerSettings.borderEnabled
      ? resolveStoreColor(customerSettings.borderColor, inventory)
      : null;

    let logoHexes: string[] = [];
    let decodedLogo: {
      rgba: Uint8Array;
      widthPx: number;
      heightPx: number;
    } | null = null;
    if (sourceBytes?.length) {
      const decoded = await decodeAndValidateUpload(sourceBytes, {
        filename: sourceFilename ?? undefined,
        declaredMime: sourceMime ?? undefined,
      });
      if (!decoded.ok) {
        return NextResponse.json(
          { error: decoded.message, code: decoded.code },
          { status: 400 },
        );
      }
      const cleaned = cleanUploadedLogo(
        decoded.rgba,
        decoded.widthPx,
        decoded.heightPx,
      );
      decodedLogo = {
        rgba: cleaned.rgba,
        widthPx: decoded.widthPx,
        heightPx: decoded.heightPx,
      };
      if (
        cleaned.simplified ||
        cleaned.backgroundRemoved ||
        cleaned.trademarksRemoved
      ) {
        sourceBytes = new Uint8Array(
          encodePng(cleaned.rgba, decoded.widthPx, decoded.heightPx),
        );
        sourceMime = "image/png";
        sourceFilename = sourceFilename ?? "logo.png";
      }
      logoHexes = [
        ...new Set(
          analyzeLogoElements(
            decodedLogo.rgba,
            decodedLogo.widthPx,
            decodedLogo.heightPx,
          ).elements.map((element) => snapHexToInventory(element.hex, inventory)),
        ),
      ];
    }

    let designColors = uniqueDesignColors({
      backgroundHex: background.hex,
      wordHex: wordColor?.hex,
      borderHex: borderColor?.hex,
      logoHexes,
    });
    if (designExceedsColorLimit(designColors) && decodedLogo) {
      const analysis = analyzeLogoElements(
        decodedLogo.rgba,
        decodedLogo.widthPx,
        decodedLogo.heightPx,
      );
      const split = splitLogoWordsAndGraphic(analysis, inventory);
      const remapFits = wordRemapCanFitDesign({
        backgroundHex: background.hex,
        wordHex: wordColor?.hex,
        borderHex: borderColor?.hex,
        graphicHexes: split.graphicHexes,
        logoWordHexes: split.wordHexes,
      });
      if (remapFits && split.wordElementIds.length > 0) {
        const graphicSourceHexes = split.graphicElementIds
          .map((id) => analysis.elements.find((element) => element.id === id)?.hex)
          .filter((hex): hex is string => Boolean(hex));
        const choice = await chooseLogoWordColor({
          backgroundHex: background.hex,
          backgroundName: background.name,
          graphicHexes: [
            ...split.graphicHexes,
            ...(borderColor ? [borderColor.hex] : []),
          ],
          graphicSourceHexes,
          currentWordHex: split.wordHexes[0] ?? "#1A1A1A",
          inventory,
          logoPng: new Uint8Array(
            encodePng(
              flattenLogoOntoContrast(
                decodedLogo.rgba,
                decodedLogo.widthPx,
                decodedLogo.heightPx,
              ),
              decodedLogo.widthPx,
              decodedLogo.heightPx,
            ),
          ),
        });
        decodedLogo.rgba = recolorLogoElements(
          decodedLogo.rgba,
          analysis.labels,
          split.wordElementIds,
          choice.hex,
        );
        const usedWithoutChoice = uniqueDesignColors({
          backgroundHex: background.hex,
          wordHex: wordColor?.hex,
          borderHex: borderColor?.hex,
          logoHexes: split.graphicHexes,
        });
        if (!usedWithoutChoice.includes(choice.hex) && split.graphicHexes.length) {
          const nearest = nearestCandidateColor(choice.hex, split.graphicHexes);
          const nearestIds = split.graphicElementIds.filter((id) => {
            const element = analysis.elements.find((entry) => entry.id === id);
            return (
              element != null &&
              snapHexToInventory(element.hex, inventory) === nearest
            );
          });
          decodedLogo.rgba = recolorLogoElements(
            decodedLogo.rgba,
            analysis.labels,
            nearestIds,
            choice.hex,
          );
        }
        sourceBytes = new Uint8Array(
          encodePng(decodedLogo.rgba, decodedLogo.widthPx, decodedLogo.heightPx),
        );
        sourceMime = "image/png";
        sourceFilename = "logo.png";
        logoWordColorName = choice.name;
        logoWordColorHex = choice.hex;
        logoHexes = [
          ...new Set(
            analyzeLogoElements(
              decodedLogo.rgba,
              decodedLogo.widthPx,
              decodedLogo.heightPx,
            ).elements.map((element) =>
              snapHexToInventory(element.hex, inventory),
            ),
          ),
        ];
        designColors = uniqueDesignColors({
          backgroundHex: background.hex,
          wordHex: wordColor?.hex,
          borderHex: borderColor?.hex,
          logoHexes,
        });
      }
    }
    if (designExceedsColorLimit(designColors)) {
      return NextResponse.json(
        {
          error:
            "This design uses more than 4 colors. Click each logo element and change it to a store color until the whole design uses at most 4 colors.",
          code: "too_many_colors",
        },
        { status: 400 },
      );
    }
    snappedLogoColors = logoHexes;
    snappedDesignColors = designColors;

    prompt = composeStudioInstructions({
      hasLogo: Boolean(sourceBytes?.length),
      words: customerSettings.words,
      shape: customerSettings.shape,
      backgroundName: background.name,
      backgroundHex: background.hex,
      wordColorName: wordColor?.name,
      wordColorHex: wordColor?.hex,
      loopSide: customerSettings.loopSide,
      logoWidthPx: decodedLogo?.widthPx,
      logoHeightPx: decodedLogo?.heightPx,
      borderEnabled: customerSettings.borderEnabled,
      borderName: borderColor?.name,
      borderHex: borderColor?.hex,
      designColors,
      logoWordColorName,
      logoWordColorHex,
      changes: customerSettings.changes,
    });
    snappedBackground = background.hex;
    snappedWordColor = wordColor?.hex;
    snappedBorderColor = borderColor?.hex ?? null;
    plainLogo = false;
  }

  const style = resolveStudioStyle(styleRaw);
  if (!style) {
    return NextResponse.json(
      { error: "Unsupported style", code: "invalid_style" },
      { status: 400 },
    );
  }

  try {
    const editor = customerSettings
      ? customerShapeToEditor(customerSettings.shape)
      : null;
    const result = await runStudioGeneration(supabase, {
      userId: authz.user.id,
      user: authz.user,
      prompt: plainLogo ? prompt || "Plain logo upload — no AI restyle" : prompt,
      style,
      designId,
      maxColors,
      sourceBytes,
      sourceMime,
      sourceFilename,
      plainLogo,
      customerSettings: customerSettings
        ? {
            words: customerSettings.words.trim(),
            shape: customerSettings.shape,
            backgroundColor: snappedBackground,
            wordColor: snappedWordColor,
            shapeStyle: editor?.shapeStyle,
            cornerRoundness: editor?.cornerRoundness,
            loopPosition: customerSettings.loopSide,
            loopDiameterMm: DEFAULT_CUSTOMER_LOOP_DIAMETER_MM,
            borderEnabled: customerSettings.borderEnabled,
            borderColor: snappedBorderColor,
            logoColors: snappedLogoColors,
            designColors: snappedDesignColors,
            nfcEnabled: customerSettings.nfcEnabled,
            nfcUrl: resolveStudioNfc(
              customerSettings.nfcEnabled,
              customerSettings.nfcUrl,
            ).targetUrl,
          }
        : null,
    });

    if (!result.ok) {
      const headers: HeadersInit = {};
      if (result.retryAfterMs) {
        headers["Retry-After"] = String(Math.ceil(result.retryAfterMs / 1000));
      }
      return NextResponse.json(
        {
          error: result.message,
          code: result.code,
          quality: result.quality ?? null,
        },
        { status: result.status, headers },
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Generation failed",
        code: "generation_failed",
      },
      { status: 502 },
    );
  }
}
