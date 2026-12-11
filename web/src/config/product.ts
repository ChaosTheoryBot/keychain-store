/**
 * Catalog option labels and defaults for the configure UI.
 * Prices are NEVER defined here — they come from DB `pricing_tiers`.
 * Allowed combinations are validated server-side against product_configurations.constraints.
 */

export const DEFAULT_PRODUCT_SLUG = "custom-keychain";
export const DEFAULT_PRODUCT_ID = "11111111-1111-1111-1111-111111111111";

export const SHAPE_OPTIONS = [
  { id: "silhouette", label: "Subject silhouette (recommended)" },
  { id: "rounded_rect", label: "Rounded rectangle" },
  { id: "circle", label: "Circle" },
  { id: "tag", label: "Tag" },
] as const;

export const FONT_OPTIONS = [
  { id: "Outfit", label: "Outfit" },
  { id: "DM Sans", label: "DM Sans" },
  { id: "Georgia", label: "Georgia" },
] as const;

export const HOLE_PLACEMENT_OPTIONS = [
  { id: "top_center", label: "Top center" },
  { id: "top_left", label: "Top left" },
  { id: "top_right", label: "Top right" },
] as const;

export const NFC_MOUNT_OPTIONS = [
  { id: "surface", label: "Surface-mounted sticker" },
  { id: "recessed", label: "Recessed (when geometry allows)" },
] as const;

export type ShapeId = (typeof SHAPE_OPTIONS)[number]["id"];
export type FontId = (typeof FONT_OPTIONS)[number]["id"];
export type HolePlacementId = (typeof HOLE_PLACEMENT_OPTIONS)[number]["id"];
export type NfcMountId = (typeof NFC_MOUNT_OPTIONS)[number]["id"];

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
  default_width_mm: 60,
  default_height_mm: 60,
  hole_diameter_mm: 5,
  ring_wall_mm: 3,
  /** AMS hard limit — total filaments incl. base/body, border, artwork, text. */
  max_colors: 4,
  min_quantity: 1,
  max_quantity: 100,
  nfc_allowed: true,
  nfc_mount_types: ["surface", "recessed"] as const,
  max_text_length: 48,
  max_notes_length: 500,
  /**
   * Multicolor (≤4 AMS) carries NO surcharge. Threshold kept high so palette
   * length never flips the legacy complexity flag; color-count pricing removed.
   */
  complexity_color_threshold: 999,
  allowed_shapes: ["silhouette", "rounded_rect", "circle", "tag"] as const,
  allowed_fonts: ["Outfit", "DM Sans", "Georgia"] as const,
  allowed_hole_placements: {
    silhouette: ["top_center", "top_left", "top_right"],
    rounded_rect: ["top_center", "top_left", "top_right"],
    circle: ["top_center"],
    tag: ["top_center", "top_left"],
  } as const,
} as const;
