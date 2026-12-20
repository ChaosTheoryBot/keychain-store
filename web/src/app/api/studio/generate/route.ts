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
import {
  composeStudioInstructions,
  customerShapeToEditor,
  hasLogoOrWords,
  isCustomerShape,
  resolveCustomerLoopDiameterMm,
  resolveCustomerLoopSide,
  resolveStoreColor,
  wordsMeetLimit,
} from "@/lib/studio/customer-flow";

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
    loopSide: "top" | "left" | "right" | "bottom";
    loopDiameterMm: number;
    changes: string;
  } | null = null;
  let snappedBackground: string | undefined;
  let snappedWordColor: string | undefined;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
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
          loopDiameterMm: resolveCustomerLoopDiameterMm(
            form.get("loopDiameterMm"),
          ),
          changes: String(form.get("changes") ?? ""),
        };
      }
    } else {
      const json = bodySchema.parse(await request.json());
      prompt = json.prompt;
      styleRaw = json.style;
      designId = json.designId ?? null;
      maxColors =
        json.maxColors != null
          ? resolveMaxColors(json.maxColors, hardMax)
          : undefined;
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", code: "invalid_body" },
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
    const inventory = await loadAvailableFilaments(supabase);
    const background = resolveStoreColor(
      customerSettings.backgroundColor,
      inventory,
    );
    const wordColor = customerSettings.words.trim()
      ? resolveStoreColor(customerSettings.wordColor, inventory)
      : null;
    prompt = composeStudioInstructions({
      hasLogo: Boolean(sourceBytes?.length),
      words: customerSettings.words,
      shape: customerSettings.shape,
      backgroundName: background.name,
      backgroundHex: background.hex,
      wordColorName: wordColor?.name,
      wordColorHex: wordColor?.hex,
      loopSide: customerSettings.loopSide,
      loopDiameterMm: customerSettings.loopDiameterMm,
      changes: customerSettings.changes,
    });
    snappedBackground = background.hex;
    snappedWordColor = wordColor?.hex;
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
            loopDiameterMm: customerSettings.loopDiameterMm,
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
