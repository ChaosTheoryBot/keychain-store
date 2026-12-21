import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveGenerationsPerDay } from "@/lib/studio/studio-settings";
import { AMS_MAX_FILAMENT_COLORS } from "@/config/print-defaults";
import { STORE_NOZZLE_MM } from "@/config/nozzle";

export const dynamic = "force-dynamic";

/** Public studio limits customers may read (extra filaments only when admin-enabled). */
export async function GET() {
  const supabase = await createClient();
  const limits = await resolveGenerationsPerDay(supabase);
  const maxColors = limits.allowExtraFilamentColors
    ? Math.max(AMS_MAX_FILAMENT_COLORS, 8)
    : AMS_MAX_FILAMENT_COLORS;
  return NextResponse.json({
    allowExtraFilamentColors: limits.allowExtraFilamentColors,
    maxFilamentColors: maxColors,
    defaultAmsMax: AMS_MAX_FILAMENT_COLORS,
    nozzleMm: STORE_NOZZLE_MM,
  });
}
