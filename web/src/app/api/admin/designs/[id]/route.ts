import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { deleteSavedDesign } from "@/lib/studio/delete-design";
import { uuidLike } from "@/lib/validation/uuid";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  confirm: z.literal(true),
});

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, ctx: Ctx) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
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
