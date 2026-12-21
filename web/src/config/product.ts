/**
 * Catalog option labels and defaults for the configure UI.
 * Prices are NEVER defined here — they come from DB `pricing_tiers`.
 * Allowed combinations are validated server-side against product_configurations.constraints.
 */

export const DEFAULT_PRODUCT_SLUG = "custom-keychain";
export const DEFAULT_PRODUCT_ID = "11111111-1111-1111-1111-111111111111";

/**
 * Customer shape modes (launch):
 * - Contour: die-cut around the artwork silhouette
 * - Shape: auto-sized rounded rectangle with a roundness slider (0=square … 1=pill/circle)
 *
 * Legacy ids (silhouette, rounded_rect, circle, tag) remain accepted in validation
 * for old cart/order snapshots but are not shown in the customer UI.
 */
export const SHAPE_OPTIONS = [
  { id: "contour", label: "Contour" },
  { id: "shape", label: "Shape" },
] as const;

export const LEGACY_SHAPE_IDS = [
  "silhouette",
  "rounded_rect",
  "circle",
  "tag",
  "rounded_rectangle",
  "rectangle",
] as const;

export const FONT_OPTIONS = [
  { id: "Outfit", label: "Outfit" },
  { id: "DM Sans", label: "DM Sans" },
  { id: "Georgia", label: "Georgia" },
] as const;

/** Loop / ring side — works for Contour and Shape. */
export const HOLE_PLACEMENT_OPTIONS = [
  { id: "top", label: "Top" },
  { id: "left", label: "Left" },
  { id: "right", label: "Right" },
  { id: "bottom", label: "Bottom" },
  { id: "top_left", label: "Top left" },
  { id: "top_right", label: "Top right" },
  { id: "bottom_left", label: "Bottom left" },
  { id: "bottom_right", label: "Bottom right" },
] as const;

export const NFC_MOUNT_OPTIONS = [
  { id: "surface", label: "Surface-mounted sticker" },
  { id: "recessed", label: "Recessed (when geometry allows)" },
] as const;

export type ShapeId = (typeof SHAPE_OPTIONS)[number]["id"];
export type FontId = (typeof FONT_OPTIONS)[number]["id"];
export type HolePlacementId = (typeof HOLE_PLACEMENT_OPTIONS)[number]["id"];
export type NfcMountId = (typeof NFC_MOUNT_OPTIONS)[number]["id"];

/** Roundness 0 = square corners, 1 = max (pill / circle). */
export const DEFAULT_CORNER_ROUNDNESS = 0.35;

const ALL_LOOP_SIDES = [
  "top",
  "left",
  "right",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
  "corner",
] as const;

/** Fallback constraints when DB config is unavailable (dev / tests). */
export const FALLBACK_CONSTRAINTS = {
  min_width_mm: 25,
  max_width_mm: 75,
  min_height_mm: 25,
  max_height_mm: 75,
  /** Spec default 2 mm; range kept so legacy 4 mm snapshots still validate. */
  min_thickness_mm: 2,
  max_thickness_mm: 6,
  default_thickness_mm: 2,
  default_width_mm: 75,
  default_height_mm: 75,
  hole_diameter_mm: 6,
  ring_wall_mm: 2.5,
  /** AMS hard limit — total filaments incl. base/body, border, artwork, text. */
  max_colors: 4,
  min_quantity: 1,
  /** Allow 250+ for custom-quote requests; Stripe checkout caps below 250 via pricing. */
  max_quantity: 500,
  nfc_allowed: true,
  nfc_mount_types: ["surface", "recessed"] as const,
  max_text_length: 48,
  max_notes_length: 500,
  /**
   * Multicolor (≤4 AMS) carries NO surcharge. Threshold kept high so palette
   * length never flips the legacy complexity flag; color-count pricing removed.
   */
  complexity_color_threshold: 999,
  /** Customer + legacy shape ids accepted by the validator. */
  allowed_shapes: [
    "contour",
    "shape",
    "silhouette",
    "rounded_rect",
    "circle",
    "tag",
  ] as const,
  allowed_fonts: ["Outfit", "DM Sans", "Georgia"] as const,
  allowed_hole_placements: {
    contour: ALL_LOOP_SIDES,
    shape: ALL_LOOP_SIDES,
    silhouette: ALL_LOOP_SIDES,
    rounded_rect: ALL_LOOP_SIDES,
    circle: ALL_LOOP_SIDES,
    tag: ["top", "left", "top_center", "top_left"] as const,
    // Legacy placements still accepted on old snapshots
  } as const,
  /** Also accept legacy hole placement strings during validation. */
  legacy_hole_placements: [
    "top_center",
    "top_left",
    "top_right",
    "bottom_center",
    "bottom_left",
    "bottom_right",
    "corner",
  ] as const,
  default_corner_roundness: DEFAULT_CORNER_ROUNDNESS,
  min_corner_roundness: 0,
  max_corner_roundness: 1,
} as const;
