import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioUser } from "@/lib/studio/authz";
import { resolveStudioSession } from "@/lib/studio/session";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { nfcFromDesignConfiguration } from "@/lib/studio/nfc";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  designId: z.string().uuid(),
});

/**
 * Best-effort owner signal when a customer confirms a 2D design.
 * Creates/updates an open message so the Orders/Messages views show activity.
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
    // DEV_ONLY local design ids are not UUIDs.
    if (mode !== "dev_only_local" || !raw || typeof raw !== "object") {
      return NextResponse.json(
        { error: "Invalid body", code: "invalid_body" },
        { status: 400 },
      );
    }
  }

  const { configured } = getPublicSupabaseEnv();
  if (!configured || mode === "dev_only_local") {
    return NextResponse.json({ ok: true, mode: "dev_only_local" });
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
    .select("configuration, user_id")
    .eq("id", parsed.designId)
    .maybeSingle();
  const nfc =
    design?.user_id === authz.user.id
      ? nfcFromDesignConfiguration(design.configuration)
      : { enabled: false, targetUrl: null };
  const nfcNote = nfc.enabled
    ? ` NFC tag requested. Link: ${nfc.targetUrl ?? "(missing)"}.`
    : " No NFC tag.";
  await supabase.from("customer_messages").insert({
    user_id: authz.user.id,
    email: authz.user.email ?? null,
    subject: "New design confirmed",
    body: `Customer confirmed design ${parsed.designId} for MakerWorld handoff.${nfcNote}`,
    status: "open",
  });

  return NextResponse.json({ ok: true });
}
