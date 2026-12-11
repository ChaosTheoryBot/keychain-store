"""Intelligent black/white backing color (counts toward AMS max colors).

Never share a filament that would hide artwork: contrast beats AMS-slot reuse.
Dark artwork → white plate; if that exceeds the filament budget, quantize art
with an approval warning rather than painting text the same colour as the plate.
"""

from __future__ import annotations

from dataclasses import dataclass

from keychain_geometry.vectorize import ColorPath

# Same-filament or near-identical luminance is treated as hidden (black-on-black).
# Mild accents on white (e.g. yellow ΔL~55) stay visible and must not force the
# "least hide" fallback.
_MIN_VISIBLE_DELTA = 35.0


def _luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _norm_hex(hx: str) -> str:
    hx = hx.upper()
    if not hx.startswith("#"):
        hx = f"#{hx}"
    return hx


@dataclass
class BackingChoice:
    hex: str  # #000000 or #FFFFFF (or override)
    source: str  # auto_dark_art | auto_light_art | auto_contrast | override
    art_max_colors: int  # remaining AMS slots for artwork after backing
    shared_with_art: bool
    warnings: list[str]


def _areas(colors: list[ColorPath]) -> list[float]:
    return [sum(p.area for p in c.polygons) for c in colors]


def _area_weighted_contrast(colors: list[ColorPath], areas: list[float], bg_lum: float) -> float:
    total = sum(areas) or 1.0
    # Text / large dark masses count heavily: weight ∝ area, with a boost for
    # very dark or very light colours (typical wordmarks and plates).
    score = 0.0
    for c, a in zip(colors, areas):
        lum = _luminance(c.hex)
        w = a / total
        if lum < 40 or lum > 220:
            w *= 1.75  # lettering / solid fills
        score += abs(lum - bg_lum) * w
    return score


def _hidden_area_fraction(colors: list[ColorPath], areas: list[float], bg_hex: str) -> float:
    """Fraction of artwork area that would be same-filament / low-contrast on bg."""
    total = sum(areas) or 1.0
    bg_lum = _luminance(bg_hex)
    hidden = 0.0
    for c, a in zip(colors, areas):
        if c.hex.upper() == bg_hex.upper():
            hidden += a
        elif abs(_luminance(c.hex) - bg_lum) < _MIN_VISIBLE_DELTA:
            hidden += a
    return hidden / total


def choose_backing_color(
    colors: list[ColorPath],
    *,
    max_filaments: int = 4,
    override_hex: str | None = None,
) -> BackingChoice:
    """
    Pick black or white backing by area-weighted luminance/contrast.

    Dark artwork → white; light → black; mixed → higher contrast. Never choose
    a plate colour that hides significant artwork (same filament or ΔL too small).
    Backing always consumes an AMS slot when it differs from every art colour;
    exceeding the budget triggers quantize + approval_required — not hide-sharing.
    """
    warnings: list[str] = []

    if override_hex:
        hx = _norm_hex(override_hex)
        areas = _areas(colors) if colors else []
        hidden = _hidden_area_fraction(colors, areas, hx) if colors else 0.0
        shared = any(c.hex.upper() == hx for c in colors)
        if hidden > 0.02:
            warnings.append(
                f"backing_override:{hx}_hides_{hidden:.0%}_artwork;"
                "approval_required_or_choose_contrasting"
            )
        # Override still must not silently "share away" visibility: art keeps
        # its colours as separate solids; AMS accounting treats matching hex as
        # shared only when the caller accepts the hide warning above.
        art_max = max_filaments if shared else max(1, max_filaments - 1)
        if not shared and len(colors) > art_max:
            warnings.append(
                f"backing_override:{hx}_requires_art_quantize_to_{art_max}_colors;"
                "approval_required"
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

    areas = _areas(colors)
    total = sum(areas) or 1.0
    mean_lum = sum(_luminance(c.hex) * (a / total) for c, a in zip(colors, areas))

    contrast_black = _area_weighted_contrast(colors, areas, 0.0)
    contrast_white = _area_weighted_contrast(colors, areas, 255.0)
    hidden_black = _hidden_area_fraction(colors, areas, "#000000")
    hidden_white = _hidden_area_fraction(colors, areas, "#FFFFFF")

    # Spec: dark art → white, light → black; otherwise best contrast.
    if mean_lum < 90:
        ranked = [("#FFFFFF", "auto_dark_art", contrast_white, hidden_white),
                  ("#000000", "auto_contrast", contrast_black, hidden_black)]
    elif mean_lum > 170:
        ranked = [("#000000", "auto_light_art", contrast_black, hidden_black),
                  ("#FFFFFF", "auto_contrast", contrast_white, hidden_white)]
    else:
        if contrast_white >= contrast_black:
            ranked = [("#FFFFFF", "auto_contrast", contrast_white, hidden_white),
                      ("#000000", "auto_contrast", contrast_black, hidden_black)]
        else:
            ranked = [("#000000", "auto_contrast", contrast_black, hidden_black),
                      ("#FFFFFF", "auto_contrast", contrast_white, hidden_white)]

    # Prefer the option that does not hide artwork; among safe options, best contrast.
    safe = [r for r in ranked if r[3] <= 0.02]
    if safe:
        # Re-order safe by contrast desc
        safe.sort(key=lambda r: -r[2])
        hx, source, _c, _h = safe[0]
    else:
        # Both hide something (e.g. logo has black AND white) — pick least hidden area
        ranked_by_hide = sorted(ranked, key=lambda r: (r[3], -r[2]))
        hx, source, _c, hid = ranked_by_hide[0]
        warnings.append(
            f"backing_{hx}_least_hide_{hid:.0%}_of_artwork;review_contrast"
        )

    # Never treat same-filament as a free AMS win when that filament is artwork —
    # raised same-colour-on-same-colour is invisible. Always reserve a plate slot
    # whenever the chosen plate matches an art colour OR differs (both cost a slot
    # for visibility purposes: matching art must still be a distinct raised body
    # in a *different* AMS sense only if we remapped — we don't). So: if plate
    # matches an art hex, that art is hidden → we already avoided that above.
    # Plate always costs one slot separate from art colours that remain visible.
    shared = any(c.hex.upper() == hx for c in colors)
    # If we somehow still match (tiny accents), do NOT grant a free slot — keep
    # art_max = max-1 so we never encourage hide-sharing.
    art_max = max(1, max_filaments - 1)
    if shared:
        warnings.append(
            f"backing_{hx}_matches_art_filament;visibility_risk"
        )
    if len(colors) > art_max:
        warnings.append(
            f"backing_{hx}_requires_art_quantize_to_{art_max}_colors "
            f"(had_{len(colors)}_art_colors; approval_required)"
        )

    return BackingChoice(
        hex=hx,
        source=source,
        art_max_colors=art_max,
        shared_with_art=False,  # never claim safe sharing
        warnings=warnings,
    )


def limit_art_colors(colors: list[ColorPath], art_max: int) -> tuple[list[ColorPath], list[str]]:
    """Keep the largest art_max colours by area; drop small accents first."""
    if len(colors) <= art_max:
        return colors, []
    ranked = sorted(colors, key=lambda c: sum(p.area for p in c.polygons), reverse=True)
    keep = ranked[:art_max]
    drop = ranked[art_max:]
    warnings = [f"art_color_dropped:{c.hex}_for_backing_slot" for c in drop]
    return keep, warnings
