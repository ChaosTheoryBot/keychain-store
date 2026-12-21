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
 * Exact owner stock. Order is display order on marketing + pickers.
 * Navy stays distinct from Gray. Army Green is a separate olive store color.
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
  { id: "fil-army-green", name: "Army Green", hex: "#4B5320", brand: "Owner", material: "PLA" },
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

const CHROMATIC_SATURATION = 0.28;
const STORE_CHROMA = 28;

function channelChroma(rgb: { r: number; g: number; b: number }): number {
  return Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b);
}

function rgbToHsv(rgb: { r: number; g: number; b: number }): {
  h: number;
  s: number;
  v: number;
} {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

function hueDistance(left: number, right: number): number {
  const delta = Math.abs(left - right) % 360;
  return Math.min(delta, 360 - delta);
}

function chromaticDistance(
  left: { r: number; g: number; b: number },
  right: { r: number; g: number; b: number },
): number {
  const a = rgbToHsv(left);
  const b = rgbToHsv(right);
  return (
    (hueDistance(a.h, b.h) / 180) * 2.2 +
    Math.abs(a.s - b.s) * 0.8 +
    Math.abs(a.v - b.v) * 1.4
  );
}

function linearChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

function rgbToLab(rgb: { r: number; g: number; b: number }): {
  l: number;
  a: number;
  b: number;
} {
  const r = linearChannel(rgb.r);
  const g = linearChannel(rgb.g);
  const b = linearChannel(rgb.b);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const pivot = (value: number) =>
    value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  const fx = pivot(x);
  const fy = pivot(y);
  const fz = pivot(z);
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function labDistance(
  left: { r: number; g: number; b: number },
  right: { r: number; g: number; b: number },
): number {
  const a = rgbToLab(left);
  const b = rgbToLab(right);
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}

/**
 * Snap any hex onto the nearest owner-stocked color. Never invents a new hex.
 * Chromatic logo colors stay off Gray, Black, and White. Hue keeps a cyan
 * swoosh on Blue, and lightness keeps a mid navy roof on Navy.
 */
export function snapHexToInventory(
  hex: string,
  inventory: readonly FilamentPaletteEntry[] = FILAMENT_INVENTORY,
): string {
  const list = inventory.length > 0 ? inventory : FILAMENT_INVENTORY;
  const target = hexToRgbLocal(hex);
  let best = paletteHex(list[0]!) || FILAMENT_INVENTORY[0]!.hex;
  if (!target) return best;

  const chromaticStore = list.filter((entry) => {
    const rgb = hexToRgbLocal(paletteHex(entry));
    return (
      rgb != null &&
      channelChroma(rgb) >= STORE_CHROMA &&
      rgbToHsv(rgb).s >= CHROMATIC_SATURATION
    );
  });
  const chromaticSource = rgbToHsv(target).s >= CHROMATIC_SATURATION;
  const pool =
    chromaticSource && chromaticStore.length > 0 ? chromaticStore : list;

  let bestDist = Number.POSITIVE_INFINITY;
  for (const entry of pool) {
    const candidate = paletteHex(entry);
    const rgb = hexToRgbLocal(candidate);
    if (!rgb) continue;
    const dist =
      chromaticSource && chromaticStore.length > 0
        ? chromaticDistance(target, rgb)
        : labDistance(target, rgb);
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
