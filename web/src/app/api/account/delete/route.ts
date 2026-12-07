import { NextResponse } from "next/server";
import { z } from "zod";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  confirm: z.literal("DELETE"),
});

/**
 * Account deletion: removes auth user (cascades profiles + owned rows).
 * Requires service role. Orders may retain email for legal/fulfillment with user_id null.
 */
export async function POST(request: Request) {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json(
      { error: "Not configured", code: "not_configured" },
      { status: 503 },
    );
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Sign in required", code: "unauthorized" },
      { status: 401 },
    );
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      {
        error: 'Send { "confirm": "DELETE" } to confirm account deletion.',
        code: "confirm_required",
      },
      { status: 400 },
    );
  }

  if (parsed.confirm !== "DELETE") {
    return NextResponse.json(
      { error: "Confirmation mismatch", code: "confirm_required" },
      { status: 400 },
    );
  }

  const service = createServiceRoleClient();
  if (!service) {
    return NextResponse.json(
      {
        error: "Account deletion requires SUPABASE_SERVICE_ROLE_KEY on the server.",
        code: "service_role_missing",
      },
      { status: 503 },
    );
  }

  // Detach orders so history can remain for fulfillment without PII profile.
  await service
    .from("orders")
    .update({ user_id: null })
    .eq("user_id", user.id);

  await service.from("audit_logs").insert({
    actor_id: user.id,
    action: "account.delete_requested",
    entity_type: "profile",
    entity_id: user.id,
    metadata: { email: user.email },
  });

  const { error } = await service.auth.admin.deleteUser(user.id);
  if (error) {
    return NextResponse.json(
      { error: error.message, code: "delete_failed" },
      { status: 500 },
    );
  }

  // Clear local session cookies.
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    /* session may already be invalid */
  }

  return NextResponse.json({ ok: true, deleted: true });
}
