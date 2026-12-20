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

export function paletteHasHex(
  hex: string,
  inventory: readonly FilamentPaletteEntry[],
): boolean {
  const key = hex.trim().toUpperCase();
  return inventory.some((entry) => paletteHex(entry) === key);
}

export function paletteHasName(
  name: string,
  inventory: readonly FilamentPaletteEntry[],
): boolean {
  const key = name.trim().toLowerCase();
  return inventory.some((entry) => paletteName(entry).toLowerCase() === key);
}

export type FilamentPaletteEntry = {
  name?: string;
  colorName?: string;
  hex?: string;
  colorHex?: string;
};

function paletteHex(entry: FilamentPaletteEntry): string {
  return (entry.hex ?? entry.colorHex ?? "").trim().toUpperCase();
}

function paletteName(entry: FilamentPaletteEntry): string {
  return (entry.name ?? entry.colorName ?? "").trim();
}

function hexToRgbLocal(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Snap any hex onto the nearest owner-stocked color. Never invents a new hex. */
export function snapHexToInventory(
  hex: string,
  inventory: readonly FilamentPaletteEntry[] = FILAMENT_INVENTORY,
): string {
  const list = inventory.length > 0 ? inventory : FILAMENT_INVENTORY;
  const target = hexToRgbLocal(hex);
  let best = paletteHex(list[0]!) || FILAMENT_INVENTORY[0]!.hex;
  if (!target) return best;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const entry of list) {
    const candidate = paletteHex(entry);
    const rgb = hexToRgbLocal(candidate);
    if (!rgb) continue;
    const dist =
      (rgb.r - target.r) ** 2 + (rgb.g - target.g) ** 2 + (rgb.b - target.b) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate.startsWith("#") ? candidate : `#${candidate}`;
    }
  }
  return best.toUpperCase();
}

export function formatAllowedColorList(
  inventory: readonly FilamentPaletteEntry[] = FILAMENT_INVENTORY,
): string {
  const list = inventory.length > 0 ? inventory : FILAMENT_INVENTORY;
  return list
    .map((entry) => {
      const name = paletteName(entry) || "Color";
      const hex = paletteHex(entry);
      return hex ? `${name} ${hex}` : name;
    })
    .join(", ");
}
