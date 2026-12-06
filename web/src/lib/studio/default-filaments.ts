import type { FilamentColor } from "@/lib/image-pipeline/types";

/**
 * Fallback filament palette when Supabase is not configured.
 * Mirrors Phase 1 seed (Overture Matte PLA) — not a substitute for live inventory.
 */
export const DEFAULT_FILAMENT_INVENTORY: FilamentColor[] = [
  {
    id: "local-white",
    colorName: "Matte White",
    colorHex: "#F5F5F0",
    brand: "Overture",
  },
  {
    id: "local-black",
    colorName: "Matte Black",
    colorHex: "#1A1A1A",
    brand: "Overture",
  },
  {
    id: "local-red",
    colorName: "Matte Red",
    colorHex: "#B91C1C",
    brand: "Overture",
  },
  {
    id: "local-blue",
    colorName: "Matte Blue",
    colorHex: "#1D4ED8",
    brand: "Overture",
  },
  {
    id: "local-green",
    colorName: "Matte Green",
    colorHex: "#15803D",
    brand: "Overture",
  },
  {
    id: "local-yellow",
    colorName: "Matte Yellow",
    colorHex: "#CA8A04",
    brand: "Overture",
  },
];
