import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const replySchema = z.object({
  id: z.string().uuid(),
  ownerReply: z.string().min(1).max(5000),
  status: z.enum(["open", "in_progress", "closed"]).optional(),
});

export async function GET() {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_messages")
    .select(
      "id, order_id, user_id, email, subject, body, status, owner_reply, replied_at, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ messages: data ?? [] });
}

export async function PATCH(request: Request) {
  const user = await getSessionUser();
  const authz = requireAdminApi(user);
  if (!authz.ok) {
    return NextResponse.json(
      { error: authz.error, code: authz.code },
      { status: authz.status },
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = replySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_messages")
    .update({
      owner_reply: parsed.data.ownerReply,
      status: parsed.data.status ?? "closed",
      replied_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.id)
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Message not found" }, { status: 404 });
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "customer_message.reply",
    entity_type: "customer_message",
    entity_id: parsed.data.id,
    metadata: { status: data.status },
  });

  return NextResponse.json({ message: data });
}
