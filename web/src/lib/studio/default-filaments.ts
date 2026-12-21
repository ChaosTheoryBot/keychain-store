import { FILAMENT_INVENTORY } from "@/config/filament-inventory";
import type { FilamentColor } from "@/lib/image-pipeline/types";

/**
 * Fallback filament palette when Supabase is not configured.
 * Mirrors `web/src/config/filament-inventory.ts` (owner store colors).
 */
export const DEFAULT_FILAMENT_INVENTORY: FilamentColor[] = FILAMENT_INVENTORY.map(
  (sku) => ({
    id: sku.id,
    colorName: sku.name,
    colorHex: sku.hex,
    brand: sku.brand,
  }),
);
