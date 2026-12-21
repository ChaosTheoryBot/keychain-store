import { NextResponse } from "next/server";
import { resolveMaxColors } from "@/config/studio";
import { STORE_NOZZLE_MM } from "@/config/nozzle";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { mergeOwnerStockFilaments } from "@/lib/studio/load-filaments";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";

export const dynamic = "force-dynamic";

/** Public read of available filament colors (RLS allows is_available). */
export async function GET() {
  const { configured } = getPublicSupabaseEnv();
  if (!configured) {
    return NextResponse.json({
      filaments: DEFAULT_FILAMENT_INVENTORY,
      maxColors: resolveMaxColors(),
      nozzleMm: STORE_NOZZLE_MM,
      source: "default_seed",
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("filament_inventory")
    .select("id, brand, color_name, color_hex, is_available")
    .order("color_name");

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "filament_list_failed" },
      { status: 500 },
    );
  }

  const filaments = mergeOwnerStockFilaments(data ?? []).map((row) => ({
    id: row.id,
    brand: row.brand,
    colorName: row.colorName,
    colorHex: row.colorHex,
  }));

  return NextResponse.json({
    filaments,
    maxColors: resolveMaxColors(),
    nozzleMm: STORE_NOZZLE_MM,
    source: "supabase",
  });
}
