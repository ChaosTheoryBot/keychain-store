/**
 * Owner filament inventory — single source of truth for preview hex + print name.
 * Add colors here (and mirror in manufacturing + DB seed) when stock expands.
 * Customers may use at most AMS_MAX_FILAMENT_COLORS (4) distinct entries per keychain.
 */

export type FilamentSku = {
  /** Stable local id used when Supabase is unavailable. */
  id: string;
  /** Display + 3MF / print-queue filament name. */
  name: string;
  /** Preview / UI hex (uppercase #RRGGBB). */
  hex: string;
  brand?: string;
  material?: string;
};

/**
 * Exact owner stock (8 colors). Order is display order on marketing + pickers.
 */
export const FILAMENT_INVENTORY = [
  { id: "fil-black", name: "Black", hex: "#1A1A1A", brand: "Owner", material: "PLA" },
  { id: "fil-white", name: "White", hex: "#F5F5F0", brand: "Owner", material: "PLA" },
  { id: "fil-navy", name: "Navy", hex: "#1B2A4A", brand: "Owner", material: "PLA" },
  { id: "fil-blue", name: "Blue", hex: "#2563EB", brand: "Owner", material: "PLA" },
  { id: "fil-red", name: "Red", hex: "#DC2626", brand: "Owner", material: "PLA" },
  { id: "fil-yellow", name: "Yellow", hex: "#EAB308", brand: "Owner", material: "PLA" },
  { id: "fil-purple", name: "Purple", hex: "#7C3AED", brand: "Owner", material: "PLA" },
  { id: "fil-gray", name: "Gray", hex: "#6B7280", brand: "Owner", material: "PLA" },
] as const satisfies readonly FilamentSku[];

export type FilamentInventoryId = (typeof FILAMENT_INVENTORY)[number]["id"];
export type FilamentInventoryName = (typeof FILAMENT_INVENTORY)[number]["name"];

export const FILAMENT_INVENTORY_HEXES = new Set(
  FILAMENT_INVENTORY.map((f) => f.hex.toUpperCase()),
);

export const FILAMENT_INVENTORY_NAMES = new Set(
  FILAMENT_INVENTORY.map((f) => f.name.toLowerCase()),
);

/** Default body + accent when no conversion palette exists. */
export const DEFAULT_KEYCHAIN_PALETTE = [
  FILAMENT_INVENTORY[1], // White
  FILAMENT_INVENTORY[0], // Black
] as const;

export function findFilamentByHex(hex: string): (typeof FILAMENT_INVENTORY)[number] | undefined {
  const normalized = hex.trim().toUpperCase();
  return FILAMENT_INVENTORY.find((f) => f.hex.toUpperCase() === normalized);
}

export function findFilamentByName(
  name: string,
): (typeof FILAMENT_INVENTORY)[number] | undefined {
  const key = name.trim().toLowerCase();
  return FILAMENT_INVENTORY.find((f) => f.name.toLowerCase() === key);
}

export function isAllowedFilamentHex(hex: string): boolean {
  return FILAMENT_INVENTORY_HEXES.has(hex.trim().toUpperCase());
}

export function isAllowedFilamentName(name: string): boolean {
  return FILAMENT_INVENTORY_NAMES.has(name.trim().toLowerCase());
}
