"""Build Phase 3 JobConfig JSON from a manufacturing_jobs row + related data."""

from __future__ import annotations

from typing import Any

from keychain_manufacturing.config import AMS_MAX_FILAMENT_COLORS


def normalize_hole_placement(placement: str) -> str:
    """Canonical ring placement ids used in order config + 3MF pipeline."""
    key = (placement or "top_center").lower().replace(" ", "_").replace("-", "_")
    aliases = {
        "left": "left_side",
        "left_side": "left_side",
        "side_left": "left_side",
        "top_left": "left_side",
        "topleft": "left_side",
        "right": "right_side",
        "right_side": "right_side",
        "side_right": "right_side",
        "top_right": "right_side",
        "topright": "right_side",
        "top": "top_center",
        "top_center": "top_center",
        "topcenter": "top_center",
        "center": "top_center",
    }
    return aliases.get(key, "top_center")


def hole_from_placement(
    placement: str,
    width_mm: float,
    height_mm: float,
    diameter_mm: float = 5.0,
    *,
    auto: bool = False,
) -> dict[str, float | bool]:
    """Map configure UI hole placement → JobConfig hole offsets (mm, center origin)."""
    canon = normalize_hole_placement(placement)
    top = height_mm / 2.0 - diameter_mm - 2.0
    left = -(width_mm / 2.0 - diameter_mm - 2.0)
    right = width_mm / 2.0 - diameter_mm - 2.0
    mid_y = 0.0
    table: dict[str, tuple[float, float]] = {
        "top_center": (0.0, top),
        "left_side": (left, mid_y),
        "right_side": (right, mid_y),
    }
    x, y = table.get(canon, (0.0, top))
    return {"x_mm": x, "y_mm": y, "diameter_mm": diameter_mm, "auto": auto}


def ring_x_bias_from_placement(placement: str) -> float:
    """Horizontal bias for silhouette auto ring boss (-1 left … +1 right)."""
    canon = normalize_hole_placement(placement)
    if canon == "left_side":
        return -0.55
    if canon == "right_side":
        return 0.55
    return 0.0


def ring_side_from_placement(placement: str) -> str:
    """Engine ring side: left | top | right."""
    canon = normalize_hole_placement(placement)
    if canon == "left_side":
        return "left"
    if canon == "right_side":
        return "right"
    return "top"


def shape_to_engine(shape: str) -> str:
    s = (shape or "silhouette").lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "silhouette": "silhouette",
        "custom_contour": "silhouette",
        "subject": "silhouette",
        "subject_silhouette": "silhouette",
        "rounded_rect": "rounded_rectangle",
        "roundedrectangle": "rounded_rectangle",
        "rect": "rectangle",
        "tag": "rounded_rectangle",
        "circle": "circle",
        "oval": "oval",
        "square": "square",
        "rectangle": "rectangle",
        "rounded_rectangle": "rounded_rectangle",
    }
    return aliases.get(s, "silhouette")


def _resolve_name_text(
    cfg: dict[str, Any], unit_index: int | None
) -> tuple[str, dict[str, Any]]:
    """Return (text, namePersonalization dict) from order configuration + unit index."""
    np = cfg.get("namePersonalization") or {}
    if not isinstance(np, dict):
        np = {}
    units = cfg.get("units") or []
    if not isinstance(units, list):
        units = []

    enabled = bool(np.get("enabled"))
    if enabled:
        mode = str(np.get("mode") or "same")
        if mode == "unique" and units:
            idx = int(
                unit_index if unit_index is not None else cfg.get("unitIndex") or 0
            )
            if 0 <= idx < len(units) and isinstance(units[idx], dict):
                return str(units[idx].get("name") or "").strip(), np
            names = np.get("names") or []
            if isinstance(names, list) and 0 <= idx < len(names):
                return str(names[idx] or "").strip(), np
        return str(np.get("sharedName") or cfg.get("text") or "").strip(), np

    return str(cfg.get("text") or "").strip(), np


def build_job_dict(
    *,
    job_id: str,
    order_id: str | None,
    artwork_path: str | None,
    configuration: dict[str, Any] | None,
    quantity: int = 1,
    nfc: dict[str, Any] | None = None,
    unit_index: int | None = None,
) -> dict[str, Any]:
    """Produce JSON accepted by ``keychain_manufacturing.run_job`` / JobConfig."""
    cfg = configuration or {}
    size = cfg.get("size") or {}
    # Owner default: 50 mm longest axis when size omitted (max envelope 60).
    width = float(size.get("widthMm") or size.get("width_mm") or 50)
    height = float(size.get("heightMm") or size.get("height_mm") or 50)
    shape = shape_to_engine(str(cfg.get("shape") or "silhouette"))
    hole_placement = normalize_hole_placement(
        str(cfg.get("holePlacement") or cfg.get("hole_placement") or "top_center")
    )
    hole_diameter = 5.0
    hole = hole_from_placement(
        hole_placement,
        width,
        height,
        diameter_mm=hole_diameter,
        auto=True,
    )

    palette = cfg.get("palette") or []
    colors: list[dict[str, Any]] = []
    for i, swatch in enumerate(palette[:AMS_MAX_FILAMENT_COLORS]):
        if not isinstance(swatch, dict):
            continue
        hex_val = str(swatch.get("hex") or "#FFFFFF")
        colors.append(
            {
                "hex": hex_val,
                "name": str(
                    swatch.get("filamentName") or swatch.get("name") or f"Color {i + 1}"
                ),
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
        mount = "embedded" if nfc_enabled else "surface"
    if mount == "embedded" or (nfc_enabled and mount == "surface"):
        mode = "embedded"
    elif mount == "recessed":
        mode = "recessed"
    else:
        mode = "surface"
    # Owner/admin cavity defaults (overridable via configuration.nfcCavity)
    cavity = cfg.get("nfcCavity") or cfg.get("nfc_cavity") or {}
    nfc_spec = {
        "enabled": nfc_enabled,
        "mode": mode if nfc_enabled else "surface",
        "diameter_mm": float(cavity.get("diameter_mm") or 25.5),
        "depth_mm": float(cavity.get("depth_mm") or 0.5),
        "exterior_wall_mm": float(cavity.get("exterior_wall_mm") or 0.8),
        "width_mm": float(cavity.get("diameter_mm") or 25.5),
        "height_mm": float(cavity.get("diameter_mm") or 25.5),
    }

    text_content, np = _resolve_name_text(cfg, unit_index)
    name_enabled = bool(np.get("enabled")) and bool(text_content)
    text_spec = None
    nameplate_bg = None
    if text_content:
        text_hex = str(np.get("textColorHex") or "").strip()
        if not text_hex or not text_hex.startswith("#"):
            text_hex = colors[-1]["hex"] if colors else "#1A1A1A"
            if len(colors) >= 2:
                text_hex = colors[-1]["hex"]
        if colors and text_hex.upper() not in {c["hex"].upper() for c in colors}:
            if len(colors) < AMS_MAX_FILAMENT_COLORS:
                colors.append(
                    {
                        "hex": text_hex,
                        "name": "Name text",
                        "filament_id": "",
                        "extruder": len(colors) + 1,
                    }
                )
            else:
                text_hex = colors[-1]["hex"]
        text_spec = {
            "content": text_content[:80],
            "font_size_mm": 4.0,
            "height_mm": 0.6,
            "color_hex": text_hex,
        }
        bg = str(np.get("nameplateBgHex") or "").strip()
        if bg.startswith("#"):
            nameplate_bg = bg
            if colors and bg.upper() not in {c["hex"].upper() for c in colors}:
                if len(colors) < AMS_MAX_FILAMENT_COLORS:
                    colors.append(
                        {
                            "hex": bg,
                            "name": "Nameplate",
                            "filament_id": "",
                            "extruder": len(colors) + 1,
                        }
                    )

    base_hex = colors[0]["hex"] if colors else "#FFFFFF"
    border = float(cfg.get("borderMm") or cfg.get("border_mm") or 3.0)
    border = max(3.0, border)
    finish_raw = str(
        cfg.get("finish") or cfg.get("reliefFinish") or cfg.get("relief_finish") or "embossed"
    ).lower().replace("-", "_")
    finish_aliases = {
        "flat": "flat",
        "flush": "flat",
        "embossed": "embossed",
        "default": "embossed",
        "deep": "deep_embossed",
        "deep_embossed": "deep_embossed",
        "deepembossed": "deep_embossed",
    }
    finish = finish_aliases.get(finish_raw, "embossed")
    finish_raise = {"flat": 0.0, "embossed": 0.6, "deep_embossed": 1.0}[finish]
    art_h_raw = cfg.get("artworkHeightMm")
    if art_h_raw is None:
        art_h_raw = cfg.get("artwork_height_mm")
    if art_h_raw is None:
        art_h = finish_raise if finish_raise > 0 else 0.0
    else:
        art_h = float(art_h_raw)
        if finish == "flat":
            art_h = 0.0
        else:
            art_h = min(1.6, max(0.4, art_h))
    region_overrides_raw = (
        cfg.get("regionOverrides") or cfg.get("region_overrides") or {}
    )
    region_overrides = {
        str(k).upper(): bool(v) for k, v in dict(region_overrides_raw).items()
    }
    max_colors = min(
        AMS_MAX_FILAMENT_COLORS,
        max(
            1,
            int(cfg.get("maxColors") or cfg.get("max_colors") or AMS_MAX_FILAMENT_COLORS),
        ),
    )

    if shape == "square":
        side = min(60.0, width, height)
        width = height = side
    elif shape == "circle":
        side = min(60.0, width, height)
        width = height = side

    want_nameplate = name_enabled and shape == "silhouette"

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
        "corner_radius_mm": 2.0 if shape in ("square", "rectangle") else 4.0,
        "hole": hole,
        "ring_x_bias": ring_x_bias_from_placement(hole_placement),
        "ring_side": ring_side_from_placement(hole_placement),
        "hole_placement": hole_placement,
        "artwork_mode": "raised",
        "artwork_height_mm": art_h,
        "finish": finish,
        "region_overrides": region_overrides,
        "max_colors": max_colors,
        "colors": colors,
        "nfc": nfc_spec,
        "text": text_spec,
        "auto_fit_text": True,
        "nameplate": want_nameplate,
        "nameplate_bg_hex": nameplate_bg,
        "font": str(np.get("font") or cfg.get("font") or "Outfit"),
        "silhouette_border_mm": border,
        "tolerances": {
            "min_wall_mm": 3.0,
            "min_hole_diameter_mm": 5.0,
        },
        "nozzle_mm": float(cfg.get("nozzleMm") or cfg.get("nozzle_mm") or 0.4),
        "base_color_hex": base_hex,
        "notes": str(cfg.get("notes") or ""),
        "quantity": 1 if unit_index is not None else quantity,
        "unit_index": unit_index,
    }
