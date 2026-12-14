import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioUser } from "@/lib/studio/authz";
import { resolveStudioSession } from "@/lib/studio/session";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  designId: z.string().uuid(),
});

/**
 * Best-effort owner signal when a customer confirms a 2D design.
 * Creates/updates an open message so the Orders/Messages views show activity.
 */
export async function POST(request: Request) {
  const { user: session } = await resolveStudioSession();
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

  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json({ ok: true, mode: "dev_only_local" });
  }

  const supabase = await createClient();
  await supabase.from("customer_messages").insert({
    user_id: authz.user.id,
    email: authz.user.email ?? null,
    subject: "New design confirmed",
    body: `Customer confirmed design ${parsed.designId} for MakerWorld handoff.`,
    status: "open",
  });

  return NextResponse.json({ ok: true });
}
