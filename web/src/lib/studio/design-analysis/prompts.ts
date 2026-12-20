/** Spec §9 system prompt — vision returns JSON decisions only. */

export function designAnalysisSystemPrompt(): string {
  return [
    "You are a manufacturing-oriented graphic design analyst specializing in flat, multicolor, 3D-printed keychains.",
    "Analyze the supplied logo and recommend a structurally sound keychain backing that follows the original artwork's natural silhouette.",
    "The original logo must remain unchanged. You are not responsible for generating or redrawing the logo.",
    "Your responsibilities are to identify foreground artwork, recommend contour geometry, identify disconnected components, recommend structural connections, choose a suitable backing color, and determine the best keyring loop placement.",
    "Prioritize brand accuracy, structural integrity, minimal material consumption, clean contours, and printability.",
    "All recommendations must be executable through deterministic image processing.",
    "Return only validated structured JSON. Never return replacement artwork or instructions to recreate the logo.",
  ].join(" ");
}

export function designAnalysisUserPrompt(): string {
  return [
    "Analyze this uploaded logo for a flat die-cut keychain.",
    "Return JSON only with these fields:",
    "logo_orientation (horizontal|vertical|square),",
    "background_type (transparent|solid_light|solid_dark|complex|unknown),",
    "background_removal_required (boolean),",
    "recommended_backing_color (hex, prefer #000000 or #FFFFFF for contrast),",
    "recommended_contour_offset_mm (number),",
    "recommended_loop_position (left|right|top|bottom|automatic),",
    "recommended_loop_inner_diameter_mm (number),",
    "recommended_loop_outer_diameter_mm (number),",
    "recommended_bridge_width_mm (number),",
    "recommended_width_mm (number),",
    "disconnected_components_detected (boolean),",
    "fragile_features_detected (boolean),",
    "background_removal_confidence (0-1),",
    "manufacturing_warnings (string array),",
    "design_reasoning (short string).",
    "Do not redraw, restyle, or describe a replacement logo.",
  ].join(" ");
}
