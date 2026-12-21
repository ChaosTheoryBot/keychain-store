import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/admin/authz";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import {
  STORE_NOZZLE_MM,
  compatibleStoreNozzlesMm,
} from "@/config/nozzle";

export const dynamic = "force-dynamic";

const filamentSchema = z.object({
  id: z.string().uuid().optional(),
  brand: z.string().min(1).max(120),
  material: z.string().min(1).max(120),
  color_name: z.string().min(1).max(120),
  color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  stock_grams: z.number().nonnegative(),
  estimated_cost_per_kg_cents: z.number().int().nonnegative().nullable().optional(),
  compatible_nozzles_mm: z.array(z.number().positive()).optional(),
  is_available: z.boolean(),
  metadata: z.record(z.string(), z.unknown()).optional(),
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
    .from("filament_inventory")
    .select("*")
    .order("brand")
    .order("color_name");
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ filaments: data ?? [] });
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
  const parsed = filamentSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const nozzles = compatibleStoreNozzlesMm(parsed.data.compatible_nozzles_mm);
  if (!nozzles.ok) {
    return NextResponse.json(
      { error: nozzles.error, code: nozzles.code },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const row = {
    brand: parsed.data.brand,
    material: parsed.data.material,
    color_name: parsed.data.color_name,
    color_hex: parsed.data.color_hex,
    stock_grams: parsed.data.stock_grams,
    estimated_cost_per_kg_cents:
      parsed.data.estimated_cost_per_kg_cents ?? null,
    compatible_nozzles_mm: [STORE_NOZZLE_MM],
    is_available: parsed.data.is_available,
    metadata: parsed.data.metadata ?? {},
  };

  let result;
  if (parsed.data.id) {
    result = await supabase
      .from("filament_inventory")
      .update(row)
      .eq("id", parsed.data.id)
      .select("*")
      .maybeSingle();
  } else {
    result = await supabase
      .from("filament_inventory")
      .insert(row)
      .select("*")
      .single();
  }

  if (result.error) {
    return NextResponse.json({ error: result.error.message }, { status: 500 });
  }

  await supabase.from("audit_logs").insert({
    actor_id: authz.user.id,
    action: parsed.data.id ? "filament.update" : "filament.create",
    entity_type: "filament_inventory",
    entity_id: result.data?.id ?? null,
    metadata: { color_name: row.color_name, brand: row.brand },
  });

  return NextResponse.json({ filament: result.data });
}
