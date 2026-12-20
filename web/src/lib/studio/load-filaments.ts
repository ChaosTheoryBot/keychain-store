import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import type { FilamentColor } from "@/lib/image-pipeline/types";

/**
 * Owner-added, currently available store colors.
 * Live catalog is the source of truth. Never invent extra colors.
 */
export async function loadAvailableFilaments(
  supabase: SupabaseClient | null,
): Promise<FilamentColor[]> {
  if (!supabase) return DEFAULT_FILAMENT_INVENTORY;
  const { data } = await supabase
    .from("filament_inventory")
    .select("id, color_name, color_hex, brand")
    .eq("is_available", true);
  if (!data?.length) return DEFAULT_FILAMENT_INVENTORY;
  return data.map((row) => ({
    id: row.id as string,
    colorName: row.color_name as string,
    colorHex: row.color_hex as string,
    brand: row.brand as string | undefined,
  }));
}
