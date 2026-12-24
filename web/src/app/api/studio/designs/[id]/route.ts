import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioUser } from "@/lib/studio/authz";
import { getPublicSupabaseEnv } from "@/lib/env";
import { resolveStudioSession } from "@/lib/studio/session";
import { createClient } from "@/lib/supabase/server";
import { deleteSavedDesign } from "@/lib/studio/delete-design";
import { uuidLike } from "@/lib/validation/uuid";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  confirm: z.literal(true),
});

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, ctx: Ctx) {
  const { user: session, mode } = await resolveStudioSession();
  const authz = requireStudioUser(session);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.message, code: "unauthorized" },
      { status: authz.status },
    );
  }

  const { id } = await ctx.params;
  const parsedId = uuidLike.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json(
      { error: "Design not found.", code: "not_found" },
      { status: 404 },
    );
  }

  let confirm = false;
  try {
    const json: unknown = await request.json();
    confirm = bodySchema.safeParse(json).success;
  } catch {
    confirm = false;
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    return NextResponse.json(
      {
        error: "Saved designs need a signed-in store account.",
        code: "storage_unconfigured",
      },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const result = await deleteSavedDesign(supabase, {
    user: authz.user,
    designId: parsedId.data,
    confirm,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    designId: result.designId,
    keptForOrder: result.keptForOrder,
  });
}
