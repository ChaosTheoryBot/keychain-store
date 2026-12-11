"""Intelligent black/white backing color (counts toward AMS max colors)."""

from __future__ import annotations

from dataclasses import dataclass

from keychain_geometry.vectorize import ColorPath


def _luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    # Rec. 709 relative luminance
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


@dataclass
class BackingChoice:
    hex: str  # #000000 or #FFFFFF (or override)
    source: str  # auto_dark_art | auto_light_art | auto_contrast | auto_shared | override
    art_max_colors: int  # remaining AMS slots for artwork after backing
    shared_with_art: bool
    warnings: list[str]


def choose_backing_color(
    colors: list[ColorPath],
    *,
    max_filaments: int = 4,
    override_hex: str | None = None,
) -> BackingChoice:
    """
    Pick black or white backing by artwork luminance/contrast.

    Dark artwork → white plate; light artwork → black plate; mixed → whichever
    yields higher mean contrast. Backing consumes an AMS slot unless artwork
    already uses that exact filament (shared).

    When the contrast-preferred plate would force art quantization, prefer a
    shared B/W filament if its contrast stays within 70% of the preferred —
    preserves original logo colors (owner: keep logo colors).
    """
    warnings: list[str] = []
    if override_hex:
        hx = override_hex.upper()
        if not hx.startswith("#"):
            hx = f"#{hx}"
        shared = any(c.hex.upper() == hx for c in colors)
        art_max = max_filaments if shared else max(1, max_filaments - 1)
        if not shared and len(colors) > art_max:
            warnings.append(
                f"backing_override:{hx}_requires_art_quantize_to_{art_max}_colors"
            )
        return BackingChoice(
            hex=hx,
            source="override",
            art_max_colors=art_max,
            shared_with_art=shared,
            warnings=warnings,
        )

    if not colors:
        return BackingChoice(
            hex="#FFFFFF",
            source="auto_contrast",
            art_max_colors=max(1, max_filaments - 1),
            shared_with_art=False,
            warnings=["backing_default_white:no_artwork_colors"],
        )

    areas = [sum(p.area for p in c.polygons) for c in colors]
    total = sum(areas) or 1.0
    mean_lum = sum(_luminance(c.hex) * (a / total) for c, a in zip(colors, areas))

    def mean_contrast(bg_lum: float) -> float:
        return sum(abs(_luminance(c.hex) - bg_lum) * (a / total) for c, a in zip(colors, areas))

    contrast_black = mean_contrast(0.0)
    contrast_white = mean_contrast(255.0)

    if mean_lum < 90:
        preferred, source = "#FFFFFF", "auto_dark_art"
        preferred_contrast = contrast_white
        other, other_contrast = "#000000", contrast_black
    elif mean_lum > 170:
        preferred, source = "#000000", "auto_light_art"
        preferred_contrast = contrast_black
        other, other_contrast = "#FFFFFF", contrast_white
    else:
        if contrast_white >= contrast_black:
            preferred, source = "#FFFFFF", "auto_contrast"
            preferred_contrast = contrast_white
            other, other_contrast = "#000000", contrast_black
        else:
            preferred, source = "#000000", "auto_contrast"
            preferred_contrast = contrast_black
            other, other_contrast = "#FFFFFF", contrast_white

    def _shared(hx: str) -> bool:
        return any(c.hex.upper() == hx for c in colors)

    def _art_max(hx: str) -> int:
        return max_filaments if _shared(hx) else max(1, max_filaments - 1)

    hx = preferred
    # Preserve logo colors: if preferred plate would force art quantization,
    # use a shared B/W filament already in the artwork (no slot stolen).
    if len(colors) > _art_max(preferred) and _shared(other):
        hx = other
        source = "auto_shared"
        warnings.append(
            f"backing_shared:{hx}_to_preserve_{len(colors)}_art_colors "
            f"(contrast={other_contrast:.1f}_vs_preferred_{preferred_contrast:.1f})"
        )
    elif len(colors) > _art_max(preferred) and _shared(preferred):
        pass  # preferred already shared — keep it

    shared = _shared(hx)
    art_max = _art_max(hx)
    if not shared and len(colors) > art_max:
        warnings.append(
            f"backing_{hx}_requires_art_quantize_to_{art_max}_colors "
            f"(had_{len(colors)}_art_colors; approval_required)"
        )
    return BackingChoice(
        hex=hx,
        source=source,
        art_max_colors=art_max,
        shared_with_art=shared,
        warnings=warnings,
    )


def limit_art_colors(colors: list[ColorPath], art_max: int) -> tuple[list[ColorPath], list[str]]:
    """Keep the largest art_max colors by area; warn when dropping."""
    if len(colors) <= art_max:
        return colors, []
    ranked = sorted(colors, key=lambda c: sum(p.area for p in c.polygons), reverse=True)
    keep = ranked[:art_max]
    drop = ranked[art_max:]
    warnings = [
        f"art_color_dropped:{c.hex}_for_backing_slot" for c in drop
    ]
    return keep, warnings
