/**
 * Catalog option labels and defaults for the configure UI.
 * Prices are NEVER defined here — they come from DB `pricing_tiers`.
 * Allowed combinations are validated server-side against product_configurations.constraints.
 */

export const DEFAULT_PRODUCT_SLUG = "custom-keychain";
export const DEFAULT_PRODUCT_ID = "11111111-1111-1111-1111-111111111111";

/** Owner shape cards — Custom Contour, Circle, Square, Rectangle. */
export const SHAPE_OPTIONS = [
  {
    id: "custom_contour",
    label: "Custom Contour",
    description: "Follows your logo silhouette",
    engineId: "silhouette",
  },
  {
    id: "circle",
    label: "Circle",
    description: "Round plaque body",
    engineId: "circle",
  },
  {
    id: "square",
    label: "Square",
    description: "Equal-side plaque",
    engineId: "square",
  },
  {
    id: "rectangle",
    label: "Rectangle",
    description: "Wide plaque body",
    engineId: "rectangle",
  },
] as const;

export const FONT_OPTIONS = [
  { id: "Outfit", label: "Outfit" },
  { id: "DM Sans", label: "DM Sans" },
  { id: "Georgia", label: "Georgia" },
] as const;

/** Owner ring-position cards — Left Side, Top Center (default), Right Side. */
export const HOLE_PLACEMENT_OPTIONS = [
  { id: "left_side", label: "Left Side", description: "Ring on the left" },
  {
    id: "top_center",
    label: "Top Center",
    description: "Ring on top (default)",
  },
  { id: "right_side", label: "Right Side", description: "Ring on the right" },
] as const;

export const NFC_MOUNT_OPTIONS = [
  { id: "surface", label: "Surface-mounted sticker" },
  { id: "recessed", label: "Recessed (when geometry allows)" },
] as const;

/** Multi-level relief finish cards — Flat / Embossed (default) / Deep Embossed. */
export const FINISH_OPTIONS = [
  {
    id: "flat",
    label: "Flat",
    description: "All surfaces flush with the body",
    raiseMm: 0,
  },
  {
    id: "embossed",
    label: "Embossed",
    description: "Logos & names raised 0.6 mm (default)",
    raiseMm: 0.6,
  },
  {
    id: "deep_embossed",
    label: "Deep Embossed",
    description: "Logos & names raised 1.0 mm",
    raiseMm: 1.0,
  },
] as const;

export type ShapeId = (typeof SHAPE_OPTIONS)[number]["id"];
export type FontId = (typeof FONT_OPTIONS)[number]["id"];
export type HolePlacementId = (typeof HOLE_PLACEMENT_OPTIONS)[number]["id"];
export type NfcMountId = (typeof NFC_MOUNT_OPTIONS)[number]["id"];
export type FinishId = (typeof FINISH_OPTIONS)[number]["id"];

export function normalizeFinish(value: string | null | undefined): FinishId {
  const key = String(value ?? "embossed")
    .toLowerCase()
    .replace(/[\s-]/g, "_");
  if (key === "flat" || key === "flush") return "flat";
  if (key === "deep" || key === "deep_embossed" || key === "deepembossed") {
    return "deep_embossed";
  }
  return "embossed";
}

export function finishRaiseMm(finish: FinishId): number {
  return FINISH_OPTIONS.find((f) => f.id === finish)?.raiseMm ?? 0.6;
}

const ALL_RING_POSITIONS = ["left_side", "top_center", "right_side"] as const;

/** Fallback constraints when DB config is unavailable (dev / tests). */
export const FALLBACK_CONSTRAINTS = {
  min_width_mm: 25,
  max_width_mm: 60,
  min_height_mm: 25,
  max_height_mm: 60,
  /** Owner decision: fixed 4 mm thickness (range kept for legacy DB rows). */
  min_thickness_mm: 2,
  max_thickness_mm: 6,
  default_thickness_mm: 4,
  /** Owner: default 50 mm longest axis (max still 60 including ring/nameplate). */
  default_width_mm: 50,
  default_height_mm: 50,
  hole_diameter_mm: 5,
  ring_wall_mm: 3,
  /** AMS hard limit — total filaments incl. base/body, border, artwork, text. */
  max_colors: 4,
  min_quantity: 1,
  max_quantity: 100,
  nfc_allowed: true,
  nfc_mount_types: ["surface", "recessed", "embedded"] as const,
  max_text_length: 48,
  max_notes_length: 500,
  /**
   * Multicolor (≤4 AMS) carries NO surcharge. Threshold kept high so palette
   * length never flips the legacy complexity flag; color-count pricing removed.
   */
  complexity_color_threshold: 999,
  allowed_shapes: [
    "custom_contour",
    "circle",
    "square",
    "rectangle",
    // legacy aliases still accepted by validator
    "silhouette",
    "rounded_rect",
    "tag",
  ] as const,
  allowed_fonts: ["Outfit", "DM Sans", "Georgia"] as const,
  allowed_hole_placements: {
    custom_contour: ALL_RING_POSITIONS,
    silhouette: ALL_RING_POSITIONS,
    circle: ALL_RING_POSITIONS,
    square: ALL_RING_POSITIONS,
    rectangle: ALL_RING_POSITIONS,
    rounded_rect: ALL_RING_POSITIONS,
    tag: ALL_RING_POSITIONS,
  } as const,
} as const;

/** Map UI shape id → manufacturing engine shape id. */
export function shapeToEngineId(shape: string): string {
  const match = SHAPE_OPTIONS.find((s) => s.id === shape);
  if (match) return match.engineId;
  const aliases: Record<string, string> = {
    silhouette: "silhouette",
    custom_contour: "silhouette",
    rounded_rect: "rounded_rectangle",
    tag: "rounded_rectangle",
  };
  return aliases[shape] ?? shape;
}

/** Normalize legacy hole placements to owner ring-position ids. */
export function normalizeHolePlacement(placement: string): HolePlacementId {
  const key = placement.toLowerCase().replace(/[\s-]/g, "_");
  if (key === "top_left" || key === "left" || key === "left_side") {
    return "left_side";
  }
  if (key === "top_right" || key === "right" || key === "right_side") {
    return "right_side";
  }
  return "top_center";
}
