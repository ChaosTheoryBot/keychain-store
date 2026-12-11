import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { signedDownloadForFile } from "@/lib/admin/downloads";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  bucket: z.string().min(1).max(128),
  path: z.string().min(1).max(1024),
  expiresIn: z.number().int().positive().max(3600).optional(),
});

/** Owner-only signed URLs for private production / artwork files. */
export async function POST(request: Request) {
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
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const allowedBuckets = new Set([
    "production-files",
    "manufacturing-previews",
    "customer-uploads",
    "ai-outputs",
  ]);
  if (!allowedBuckets.has(parsed.data.bucket)) {
    return NextResponse.json({ error: "Bucket not allowed" }, { status: 400 });
  }

  // Reject path traversal / absolute paths — objects are always relative keys.
  const path = parsed.data.path;
  if (
    path.startsWith("/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("\0")
  ) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }

  const supabase = await createClient();
  const result = await signedDownloadForFile(supabase, {
    ...parsed.data,
    path,
  });
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: "admin.signed_download",
    entity_type: "storage",
    entity_id: null,
    metadata: {
      bucket: parsed.data.bucket,
      path: parsed.data.path,
    },
  });

  return NextResponse.json({
    signedUrl: result.signedUrl,
    expiresIn: parsed.data.expiresIn ?? 600,
  });
}
