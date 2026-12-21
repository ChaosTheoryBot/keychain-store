"""Build Phase 3 JobConfig JSON from a manufacturing_jobs row + related data."""

from __future__ import annotations

from typing import Any

from keychain_manufacturing.config import AMS_MAX_FILAMENT_COLORS


def hole_from_placement(
    placement: str,
    width_mm: float,
    height_mm: float,
    diameter_mm: float = 5.0,
    *,
    auto: bool = False,
) -> dict[str, float | bool]:
    """Map configure UI hole placement → JobConfig hole offsets (mm, center origin)."""
    top = height_mm / 2.0 - diameter_mm - 2.0
    bottom = -(height_mm / 2.0 - diameter_mm - 2.0)
    left = -(width_mm / 2.0 - diameter_mm - 2.0)
    right = width_mm / 2.0 - diameter_mm - 2.0
    key = placement.lower().replace(" ", "_").replace("-", "_")
    table: dict[str, tuple[float, float]] = {
        "top": (0.0, top),
        "top_center": (0.0, top),
        "top_left": (left, top),
        "top_right": (right, top),
        "corner": (right, top),
        "bottom_left": (left, bottom),
        "bottom_right": (right, bottom),
        "bottom": (0.0, bottom),
        "bottom_center": (0.0, bottom),
        "left": (left, 0.0),
        "left_center": (left, 0.0),
        "right": (right, 0.0),
        "right_center": (right, 0.0),
        "center": (0.0, 0.0),
    }
    x, y = table.get(key, (0.0, top))
    return {"x_mm": x, "y_mm": y, "diameter_mm": diameter_mm, "auto": auto}


def ring_side_from_placement(placement: str) -> str:
    """Map loop-side / hole placement → attach_ring prefer side."""
    key = placement.lower().replace(" ", "_").replace("-", "_")
    if key in ("left", "left_center", "middle_left"):
        return "left"
    if key in ("right", "right_center", "middle_right"):
        return "right"
    if key in ("bottom", "bottom_center", "bottom_middle"):
        return "bottom"
    if key in ("top_left", "topleft", "upper_left"):
        return "top_left"
    if key in ("corner", "top_right", "topright", "upper_right"):
        return "top_right"
    if key in ("bottom_left", "bottomleft", "lower_left"):
        return "bottom_left"
    if key in ("bottom_right", "bottomright", "lower_right"):
        return "bottom_right"
    return "top"


def ring_x_bias_from_placement(placement: str) -> float:
    """Horizontal bias for silhouette auto ring boss (-1 left … +1 right)."""
    key = placement.lower().replace(" ", "_").replace("-", "_")
    if key in ("top_left", "topleft", "bottom_left", "bottomleft", "left", "left_center"):
        return -0.55
    if key in ("top_right", "topright", "bottom_right", "bottomright", "corner", "right", "right_center"):
        return 0.55
    return 0.0


def shape_to_engine(shape: str) -> str:
    s = (shape or "contour").lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "contour": "silhouette",
        "silhouette": "silhouette",
        "subject": "silhouette",
        "subject_silhouette": "silhouette",
        "shape": "rounded_rectangle",
        "rounded_rect": "rounded_rectangle",
        "roundedrectangle": "rounded_rectangle",
        "rect": "rectangle",
        "tag": "rounded_rectangle",
        "circle": "circle",
        "oval": "oval",
        "rectangle": "rectangle",
        "rounded_rectangle": "rounded_rectangle",
        "square": "rounded_rectangle",
    }
    return aliases.get(s, "silhouette")


def corner_radius_from_roundness(
    width_mm: float,
    height_mm: float,
    roundness: float | None,
    *,
    fallback_mm: float = 4.0,
) -> float:
    """Map 0–1 cornerRoundness → mm radius (0=square, 1=half shorter side)."""
    if roundness is None:
        return fallback_mm
    t = max(0.0, min(1.0, float(roundness)))
    max_r = min(width_mm, height_mm) / 2.0
    if t <= 1e-6:
        return 0.0
    min_r = min(0.4, max_r)
    return min_r + t * (max_r - min_r)


def build_job_dict(
    *,
    job_id: str,
    order_id: str | None,
    artwork_path: str | None,
    configuration: dict[str, Any] | None,
    quantity: int = 1,
    nfc: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Produce JSON accepted by ``keychain_manufacturing.run_job`` / JobConfig."""
    cfg = configuration or {}
    size = cfg.get("size") or {}
    width = float(size.get("widthMm") or size.get("width_mm") or 60)
    height = float(size.get("heightMm") or size.get("height_mm") or 60)
    thickness = float(size.get("thicknessMm") or size.get("thickness_mm") or 4)
    shape = shape_to_engine(str(cfg.get("shape") or "contour"))
    hole_placement = str(cfg.get("holePlacement") or cfg.get("hole_placement") or "top")
    # Owner decision: 6 mm hole with ≥2.5 mm wall so a key ring fits more easily.
    hole_diameter = float(
        cfg.get("holeDiameterMm") or cfg.get("hole_diameter_mm") or 6.0
    )
    # Contour + Shape both get integrated ring tabs (auto boss / attach_ring).
    hole = hole_from_placement(
        hole_placement,
        width,
        height,
        diameter_mm=hole_diameter,
        auto=True,
    )
    roundness_raw = cfg.get("cornerRoundness")
    if roundness_raw is None:
        roundness_raw = cfg.get("corner_roundness")
    try:
        roundness_val = float(roundness_raw) if roundness_raw is not None else None
    except (TypeError, ValueError):
        roundness_val = None
    # Circle legacy → full roundness
    if str(cfg.get("shape") or "").lower() in ("circle",):
        roundness_val = 1.0
    corner_radius_mm = corner_radius_from_roundness(width, height, roundness_val)

    palette = cfg.get("palette") or []
    colors: list[dict[str, Any]] = []
    # AMS hard limit: TOTAL filaments incl. base/border/artwork/text.
    for i, swatch in enumerate(palette[:AMS_MAX_FILAMENT_COLORS]):
        if not isinstance(swatch, dict):
            continue
        hex_val = str(swatch.get("hex") or "#FFFFFF")
        colors.append(
            {
                "hex": hex_val,
                "name": str(swatch.get("filamentName") or swatch.get("name") or f"Color {i + 1}"),
                "filament_id": str(swatch.get("filamentId") or ""),
                "extruder": i + 1,
            }
        )

    nfc_cfg = nfc or cfg.get("nfc") or {}
    nfc_enabled = bool(nfc_cfg.get("enabled"))
    mount = str(
        nfc_cfg.get("mountType")
        or nfc_cfg.get("mount_type")
        or nfc_cfg.get("mode")
        or "none"
    )
    if mount in ("none", ""):
        mount = "surface"
    nfc_spec = {
        "enabled": nfc_enabled,
        "mode": "recessed" if mount == "recessed" else "surface",
    }

    text_content = str(cfg.get("text") or "").strip()
    text_spec = None
    if text_content:
        # Text reuses a palette color (prefer last / darkest later in geometry).
        text_hex = colors[-1]["hex"] if colors else "#1A1A1A"
        if len(colors) >= 2:
            text_hex = colors[-1]["hex"]
        text_spec = {
            "content": text_content[:80],
            "font_size_mm": 4.0,
            "height_mm": 0.6,
            "color_hex": text_hex,
        }

    base_hex = colors[0]["hex"] if colors else "#FFFFFF"
    # Border ≥ 3 mm so the ring keeps owner-required wall around a 5 mm hole.
    border = float(cfg.get("borderMm") or cfg.get("border_mm") or 3.0)
    border = max(3.0, border)
    art_h = float(cfg.get("artworkHeightMm") or cfg.get("artwork_height_mm") or 0.8)
    art_h = min(1.6, max(0.4, art_h))
    max_colors = min(
        AMS_MAX_FILAMENT_COLORS,
        max(1, int(cfg.get("maxColors") or cfg.get("max_colors") or AMS_MAX_FILAMENT_COLORS)),
    )

    return {
        "job_id": job_id,
        "order_id": order_id,
        "artwork_path": artwork_path,
        "dimensions": {
            "width_mm": min(60.0, width),
            "height_mm": min(60.0, height),
            "thickness_mm": 4.0,
        },
        "shape": shape,
        "corner_radius_mm": corner_radius_mm,
        "corner_roundness": roundness_val if roundness_val is not None else 0.35,
        "hole": hole,
        "ring_side": ring_side_from_placement(hole_placement),
        "ring_x_bias": ring_x_bias_from_placement(hole_placement),
        "artwork_mode": "raised",
        "artwork_height_mm": art_h,
        "max_colors": max_colors,
        "colors": colors,
        "nfc": nfc_spec,
        "text": text_spec,
        "auto_fit_text": True,
        "silhouette_border_mm": border,
        "tolerances": {
            "min_wall_mm": 3.0,
            "min_hole_diameter_mm": 4.0,
        },
        "nozzle_mm": float(cfg.get("nozzleMm") or cfg.get("nozzle_mm") or 0.4),
        "base_color_hex": base_hex,
        "notes": str(cfg.get("notes") or ""),
        "quantity": quantity,
    }
