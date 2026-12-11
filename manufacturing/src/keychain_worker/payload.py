"""Build Phase 3 JobConfig JSON from a manufacturing_jobs row + related data."""

from __future__ import annotations

from typing import Any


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
    left = -(width_mm / 2.0 - diameter_mm - 2.0)
    right = width_mm / 2.0 - diameter_mm - 2.0
    table: dict[str, tuple[float, float]] = {
        "top": (0.0, top),
        "top-center": (0.0, top),
        "top_center": (0.0, top),
        "top-left": (left, top),
        "top_left": (left, top),
        "top-right": (right, top),
        "top_right": (right, top),
        "center": (0.0, 0.0),
    }
    x, y = table.get(placement.lower().replace(" ", "-"), (0.0, top))
    return {"x_mm": x, "y_mm": y, "diameter_mm": diameter_mm, "auto": auto}


def shape_to_engine(shape: str) -> str:
    s = (shape or "silhouette").lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "silhouette": "silhouette",
        "subject": "silhouette",
        "subject_silhouette": "silhouette",
        "rounded_rect": "rounded_rectangle",
        "roundedrectangle": "rounded_rectangle",
        "rect": "rectangle",
        "tag": "rounded_rectangle",
        "circle": "circle",
        "oval": "oval",
        "rectangle": "rectangle",
        "rounded_rectangle": "rounded_rectangle",
    }
    return aliases.get(s, "silhouette")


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
    shape = shape_to_engine(str(cfg.get("shape") or "silhouette"))
    hole_placement = str(cfg.get("holePlacement") or cfg.get("hole_placement") or "top")
    hole = hole_from_placement(
        hole_placement,
        width,
        height,
        auto=(shape == "silhouette"),
    )

    palette = cfg.get("palette") or []
    colors: list[dict[str, Any]] = []
    for i, swatch in enumerate(palette[:8]):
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
    mount = str(nfc_cfg.get("mountType") or nfc_cfg.get("mount_type") or nfc_cfg.get("mode") or "none")
    if mount in ("none", ""):
        mount = "surface"
    nfc_spec = {
        "enabled": nfc_enabled,
        "mode": "recessed" if mount == "recessed" else "surface",
    }

    text_content = str(cfg.get("text") or "").strip()
    text_spec = None
    if text_content:
        text_spec = {
            "content": text_content[:80],
            "font_size_mm": 4.0,
            "height_mm": 0.6,
        }

    base_hex = colors[0]["hex"] if colors else "#FFFFFF"

    return {
        "job_id": job_id,
        "order_id": order_id,
        "artwork_path": artwork_path,
        "dimensions": {
            "width_mm": width,
            "height_mm": height,
            "thickness_mm": thickness,
        },
        "shape": shape,
        "corner_radius_mm": 4.0,
        "hole": hole,
        "artwork_mode": "raised",
        "artwork_height_mm": 0.8,
        "max_colors": 4,
        "colors": colors,
        "nfc": nfc_spec,
        "text": text_spec,
        "auto_fit_text": True,
        "silhouette_border_mm": 1.6,
        "nozzle_mm": float(cfg.get("nozzleMm") or cfg.get("nozzle_mm") or 0.4),
        "base_color_hex": base_hex,
        "notes": str(cfg.get("notes") or ""),
        "quantity": quantity,
    }
