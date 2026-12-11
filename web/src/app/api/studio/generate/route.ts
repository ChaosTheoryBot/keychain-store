import { NextResponse } from "next/server";
import { z } from "zod";
import { isStudioStyle, resolveMaxColors, STUDIO_STYLES } from "@/config/studio";
import { requireStudioUser } from "@/lib/studio/authz";
import { runStudioGeneration } from "@/lib/studio/generate-service";
import { resolveStudioSession } from "@/lib/studio/session";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({
  prompt: z.string().min(3).max(2000),
  style: z.enum(STUDIO_STYLES),
  designId: z.string().uuid().optional().nullable(),
  maxColors: z.number().int().min(1).max(8).optional(),
});

export async function POST(request: Request) {
  const { user: session } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  let prompt = "";
  let style = "Cartoon";
  let designId: string | null = null;
  let maxColors: number | undefined;
  let sourceBytes: Uint8Array | null = null;
  let sourceMime: string | null = null;
  let sourceFilename: string | null = null;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      prompt = String(form.get("prompt") ?? "");
      style = String(form.get("style") ?? "Cartoon");
      designId = (form.get("designId") as string) || null;
      const maxRaw = form.get("maxColors");
      if (maxRaw != null && String(maxRaw).length) {
        maxColors = resolveMaxColors(Number(maxRaw));
      }
      const file = form.get("file");
      if (file && typeof file === "object" && "arrayBuffer" in file) {
        const buf = Buffer.from(await (file as File).arrayBuffer());
        sourceBytes = new Uint8Array(buf);
        sourceMime = (file as File).type || null;
        sourceFilename = (file as File).name || null;
      }
    } else {
      const json = bodySchema.parse(await request.json());
      prompt = json.prompt;
      style = json.style;
      designId = json.designId ?? null;
      maxColors = json.maxColors;
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", code: "invalid_body" },
      { status: 400 },
    );
  }

  if (!isStudioStyle(style)) {
    return NextResponse.json(
      { error: "Unsupported style", code: "invalid_style" },
      { status: 400 },
    );
  }

  const { configured } = getPublicSupabaseEnv();
  const supabase = configured ? await createClient() : null;

  const result = await runStudioGeneration(supabase, {
    userId: authz.user.id,
    user: authz.user,
    prompt,
    style,
    designId,
    maxColors,
    sourceBytes,
    sourceMime,
    sourceFilename,
  });

  if (!result.ok) {
    const headers: HeadersInit = {};
    if (result.retryAfterMs) {
      headers["Retry-After"] = String(Math.ceil(result.retryAfterMs / 1000));
    }
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.status, headers },
    );
  }

  return NextResponse.json(result);
}
