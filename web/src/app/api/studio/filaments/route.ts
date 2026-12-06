import { NextResponse } from "next/server";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import { resolveMaxColors } from "@/config/studio";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Public read of available filament colors (RLS allows is_available). */
export async function GET() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json({
      filaments: DEFAULT_FILAMENT_INVENTORY,
      maxColors: resolveMaxColors(),
      source: "default_seed",
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("filament_inventory")
    .select("id, brand, color_name, color_hex, is_available")
    .eq("is_available", true)
    .order("color_name");

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "filament_list_failed" },
      { status: 500 },
    );
  }

  return NextResponse.json({
    filaments: (data ?? []).map((row) => ({
      id: row.id,
      brand: row.brand,
      colorName: row.color_name,
      colorHex: row.color_hex,
    })),
    maxColors: resolveMaxColors(),
    source: "supabase",
  });
}
