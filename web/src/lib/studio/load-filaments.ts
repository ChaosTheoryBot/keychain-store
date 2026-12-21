import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_FILAMENT_INVENTORY } from "@/lib/studio/default-filaments";
import type { FilamentColor } from "@/lib/image-pipeline/types";

type CatalogRow = {
  id?: string;
  color_name?: string | null;
  color_hex?: string | null;
  brand?: string | null;
  is_available?: boolean | null;
};

function nameKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

function hexKey(hex: string | null | undefined): string {
  return (hex ?? "").trim().toUpperCase();
}

/**
 * Live available colors, plus any owner-stock color that is not in the
 * catalog yet (for example Army Green before the seed migration is applied).
 * A color the owner turned off in admin stays off.
 */
export function mergeOwnerStockFilaments(
  rows: readonly CatalogRow[] | null | undefined,
): FilamentColor[] {
  if (!rows?.length) return DEFAULT_FILAMENT_INVENTORY;

  const seenNames = new Set(rows.map((row) => nameKey(row.color_name)));
  const seenHexes = new Set(rows.map((row) => hexKey(row.color_hex)));
  const available = rows
    .filter((row) => row.is_available !== false)
    .map((row) => ({
      id: String(row.id ?? ""),
      colorName: String(row.color_name ?? ""),
      colorHex: String(row.color_hex ?? ""),
      brand: (row.brand as string | undefined) ?? undefined,
    }))
    .filter((row) => row.colorName && row.colorHex);

  const missingOwnerStock = DEFAULT_FILAMENT_INVENTORY.filter(
    (sku) =>
      !seenNames.has(nameKey(sku.colorName)) &&
      !seenHexes.has(hexKey(sku.colorHex)),
  );

  return [...available, ...missingOwnerStock];
}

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
    .select("id, color_name, color_hex, brand, is_available");
  return mergeOwnerStockFilaments(data as CatalogRow[] | null);
}
