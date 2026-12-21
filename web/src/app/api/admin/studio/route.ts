import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { studioConfig } from "@/config/studio";
import {
  resetUsageForUserDay,
  resolveGenerationsPerDay,
} from "@/lib/studio/studio-settings";
import { uuidLike } from "@/lib/validation/uuid";
import { utcDayKey } from "@/lib/studio/rate-limit";
import { STORE_NOZZLE_MM, assertStoreNozzle } from "@/config/nozzle";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  generationsPerDay: z.number().int().min(1).max(1000).optional(),
  allowExtraFilamentColors: z.boolean().optional(),
});

const resetSchema = z.object({
  action: z.literal("reset_usage"),
  /** Defaults to the calling owner. */
  userId: uuidLike.optional(),
  email: z.string().email().optional(),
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
  const limits = await resolveGenerationsPerDay(supabase);
  const dayStart = `${utcDayKey()}T00:00:00.000Z`;

  const { count } = await supabase
    .from("ai_generations")
    .select("id", { count: "exact", head: true })
    .eq("user_id", authz.user.id)
    .gte("created_at", dayStart)
    .in("status", ["pending", "processing", "succeeded"]);

  return NextResponse.json({
    generationsPerDay: limits.generationsPerDay,
    fromDatabase: limits.fromDatabase,
    envDefault: studioConfig.limits.generationsPerDay,
    allowExtraFilamentColors: limits.allowExtraFilamentColors,
    ownerExemptFromDailyLimit: true,
    myUsageToday: count ?? 0,
    utcDay: utcDayKey(),
    nozzleMm: STORE_NOZZLE_MM,
  });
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

  const nozzle = assertStoreNozzle(json);
  if (!nozzle.ok) {
    return NextResponse.json(
      { error: nozzle.error, code: nozzle.code },
      { status: 400 },
    );
  }

  const parsed = patchSchema.safeParse(json);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return NextResponse.json(
      {
        error: "Provide generationsPerDay and/or allowExtraFilamentColors",
        code: "invalid_body",
      },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const current = await resolveGenerationsPerDay(supabase);
  const row: Record<string, unknown> = {
    id: 1,
    updated_at: new Date().toISOString(),
    updated_by: authz.user.id,
    generations_per_day:
      parsed.data.generationsPerDay ?? current.generationsPerDay,
    allow_extra_filament_colors:
      parsed.data.allowExtraFilamentColors ?? current.allowExtraFilamentColors,
  };

  const { data, error } = await supabase
    .from("studio_settings")
    .upsert(row, { onConflict: "id" })
    .select("generations_per_day, allow_extra_filament_colors, updated_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    generationsPerDay: data.generations_per_day,
    allowExtraFilamentColors: data.allow_extra_filament_colors,
    updatedAt: data.updated_at,
    nozzleMm: STORE_NOZZLE_MM,
  });
}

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

  const parsed = resetSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid reset payload", code: "invalid_body" },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  let targetUserId = parsed.data.userId ?? authz.user.id;

  if (parsed.data.email) {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("id, email, role")
      .eq("email", parsed.data.email.toLowerCase())
      .maybeSingle();
    if (error || !profile) {
      return NextResponse.json(
        { error: "Profile not found for email", code: "not_found" },
        { status: 404 },
      );
    }
    targetUserId = profile.id as string;
  }

  try {
    const result = await resetUsageForUserDay(supabase, targetUserId);
    return NextResponse.json({
      ok: true,
      userId: targetUserId,
      updated: result.updated,
      utcDay: utcDayKey(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Reset failed" },
      { status: 500 },
    );
  }
}
