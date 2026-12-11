"""Intelligent black/white backing + AMS-aware art colour fitting.

Never share a plate filament that would hide artwork. When art colours +
backing exceed the filament budget, merge the perceptually closest pair
(CIELAB ΔE, area-weighted) while protecting small high-contrast accents
(e.g. yellow windows) — never drop regions. Optional allow_extra_filament_colors
keeps every art colour when more AMS/manual swaps are available.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from keychain_geometry.vectorize import ColorPath

# Same-filament / near-identical luminance counts as hidden (black-on-black).
_MIN_VISIBLE_DELTA = 35.0
# Small accents with high chroma get merge-cost protection (yellow windows).
# Keep the area ceiling tight so mid-size brand colours (navy roof) are not
# treated as protected accents.
_ACCENT_AREA_FRAC = 0.12
_ACCENT_CHROMA = 50.0
_ACCENT_PROTECT = 5.0


def _luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _norm_hex(hx: str) -> str:
    hx = hx.upper()
    if not hx.startswith("#"):
        hx = f"#{hx}"
    return hx


def _hex_rgb(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.lstrip("#")
    return int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _rgb_to_xyz(r: float, g: float, b: float) -> tuple[float, float, float]:
    r, g, b = _srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b)
    # D65
    x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375
    y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750
    z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041
    return x, y, z


def _xyz_to_lab(x: float, y: float, z: float) -> tuple[float, float, float]:
    # D65 white point
    xn, yn, zn = 0.95047, 1.00000, 1.08883

    def f(t: float) -> float:
        return t ** (1 / 3) if t > 0.008856 else (7.787 * t + 16 / 116)

    fx, fy, fz = f(x / xn), f(y / yn), f(z / zn)
    L = 116 * fy - 16
    a = 500 * (fx - fy)
    b = 200 * (fy - fz)
    return L, a, b


def hex_to_lab(hex_color: str) -> tuple[float, float, float]:
    r, g, b = _hex_rgb(hex_color)
    return _xyz_to_lab(*_rgb_to_xyz(r, g, b))


def delta_e76(lab1: tuple[float, float, float], lab2: tuple[float, float, float]) -> float:
    return math.sqrt(
        (lab1[0] - lab2[0]) ** 2 + (lab1[1] - lab2[1]) ** 2 + (lab1[2] - lab2[2]) ** 2
    )


def delta_e_hex(a: str, b: str) -> float:
    return delta_e76(hex_to_lab(a), hex_to_lab(b))


def _chroma(lab: tuple[float, float, float]) -> float:
    return math.sqrt(lab[1] ** 2 + lab[2] ** 2)


@dataclass
class BackingChoice:
    hex: str
    source: str  # auto_dark_art | auto_light_art | auto_contrast | override
    art_max_colors: int
    shared_with_art: bool
    warnings: list[str]


@dataclass
class ArtFitResult:
    colors: list[ColorPath]
    merges: list[str]  # human-readable merge records
    warnings: list[str]


def _areas(colors: list[ColorPath]) -> list[float]:
    return [sum(p.area for p in c.polygons) for c in colors]


def _area_weighted_contrast(colors: list[ColorPath], areas: list[float], bg_lum: float) -> float:
    total = sum(areas) or 1.0
    score = 0.0
    for c, a in zip(colors, areas):
        lum = _luminance(c.hex)
        w = a / total
        if lum < 40 or lum > 220:
            w *= 1.75
        score += abs(lum - bg_lum) * w
    return score


def _hidden_area_fraction(colors: list[ColorPath], areas: list[float], bg_hex: str) -> float:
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
    allow_extra_filament_colors: bool = False,
) -> BackingChoice:
    """
    Pick black or white backing by area-weighted luminance/contrast.

    Dark artwork → white; light → black; mixed → higher contrast. Never choose
    a plate colour that hides significant artwork. Backing reserves one AMS
    slot unless allow_extra_filament_colors raises the budget.
    """
    warnings: list[str] = []
    effective_max = max_filaments
    if allow_extra_filament_colors:
        # Enough slots for every art colour + contrasting backing
        effective_max = max(max_filaments, len(colors) + 1)
        warnings.append(
            f"allow_extra_filament_colors:effective_max_{effective_max}"
        )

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
        art_max = effective_max if shared else max(1, effective_max - 1)
        if not shared and len(colors) > art_max:
            warnings.append(
                f"backing_override:{hx}_requires_art_merge_to_{art_max}_colors;"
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
            art_max_colors=max(1, effective_max - 1),
            shared_with_art=False,
            warnings=warnings + ["backing_default_white:no_artwork_colors"],
        )

    areas = _areas(colors)
    total = sum(areas) or 1.0
    mean_lum = sum(_luminance(c.hex) * (a / total) for c, a in zip(colors, areas))

    contrast_black = _area_weighted_contrast(colors, areas, 0.0)
    contrast_white = _area_weighted_contrast(colors, areas, 255.0)
    hidden_black = _hidden_area_fraction(colors, areas, "#000000")
    hidden_white = _hidden_area_fraction(colors, areas, "#FFFFFF")

    if mean_lum < 90:
        ranked = [
            ("#FFFFFF", "auto_dark_art", contrast_white, hidden_white),
            ("#000000", "auto_contrast", contrast_black, hidden_black),
        ]
    elif mean_lum > 170:
        ranked = [
            ("#000000", "auto_light_art", contrast_black, hidden_black),
            ("#FFFFFF", "auto_contrast", contrast_white, hidden_white),
        ]
    else:
        if contrast_white >= contrast_black:
            ranked = [
                ("#FFFFFF", "auto_contrast", contrast_white, hidden_white),
                ("#000000", "auto_contrast", contrast_black, hidden_black),
            ]
        else:
            ranked = [
                ("#000000", "auto_contrast", contrast_black, hidden_black),
                ("#FFFFFF", "auto_contrast", contrast_white, hidden_white),
            ]

    safe = [r for r in ranked if r[3] <= 0.02]
    if safe:
        safe.sort(key=lambda r: -r[2])
        hx, source, _c, _h = safe[0]
    else:
        ranked_by_hide = sorted(ranked, key=lambda r: (r[3], -r[2]))
        hx, source, _c, hid = ranked_by_hide[0]
        warnings.append(
            f"backing_{hx}_least_hide_{hid:.0%}_of_artwork;review_contrast"
        )

    shared = any(c.hex.upper() == hx for c in colors)
    art_max = max(1, effective_max - 1)
    if shared:
        warnings.append(f"backing_{hx}_matches_art_filament;visibility_risk")
    if len(colors) > art_max:
        warnings.append(
            f"backing_{hx}_requires_art_merge_to_{art_max}_colors "
            f"(had_{len(colors)}_art_colors; approval_required)"
        )

    return BackingChoice(
        hex=hx,
        source=source,
        art_max_colors=art_max,
        shared_with_art=False,
        warnings=warnings,
    )


def _is_protected_accent(
    color: ColorPath,
    area: float,
    total: float,
    others: list[ColorPath],
) -> bool:
    """Small high-chroma / high-contrast accents (yellow windows) stay distinct."""
    frac = area / total if total else 0.0
    if frac >= _ACCENT_AREA_FRAC:
        return False
    lab = hex_to_lab(color.hex)
    if _chroma(lab) >= _ACCENT_CHROMA:
        return True
    if others:
        mean_de = sum(delta_e_hex(color.hex, o.hex) for o in others) / len(others)
        if mean_de >= 40.0:
            return True
    return False


def _is_text_like(color: ColorPath) -> bool:
    """Near-black / low-chroma masses — typical wordmarks."""
    lab = hex_to_lab(color.hex)
    return lab[0] < 25.0 and _chroma(lab) < 25.0


def _contrasts_on_plate(hex_color: str, backing_hex: str | None) -> bool:
    if not backing_hex:
        return True
    return abs(_luminance(hex_color) - _luminance(backing_hex)) >= _MIN_VISIBLE_DELTA


def _pick_survivor(
    a: ColorPath,
    b: ColorPath,
    *,
    backing_hex: str | None,
) -> tuple[ColorPath, ColorPath]:
    """
    Choose merge survivor hex. Prefer recoloring near-black text into a dark
    chromatic neighbour that stays legible on the plate (Baymont: black→navy
    on white). Otherwise keep the larger-area hex.
    """
    aa = sum(p.area for p in a.polygons)
    ab = sum(p.area for p in b.polygons)
    # Text → legible dark neighbour (owner-approved navy text on white)
    if _is_text_like(a) and not _is_text_like(b) and _contrasts_on_plate(b.hex, backing_hex):
        return b, a
    if _is_text_like(b) and not _is_text_like(a) and _contrasts_on_plate(a.hex, backing_hex):
        return a, b
    survivor = a if aa >= ab else b
    donor = b if survivor is a else a
    return survivor, donor


def _merge_pair(
    a: ColorPath,
    b: ColorPath,
    *,
    backing_hex: str | None = None,
) -> ColorPath:
    """Merge polygons; survivor hex prefers legible text recolor when applicable."""
    survivor, donor = _pick_survivor(a, b, backing_hex=backing_hex)
    return ColorPath(
        hex=survivor.hex,
        polygons=list(survivor.polygons) + list(donor.polygons),
        source=f"merge:{donor.hex}->{survivor.hex}",
    )


def fit_art_colors(
    colors: list[ColorPath],
    art_max: int,
    *,
    backing_hex: str | None = None,
) -> ArtFitResult:
    """
    Fit artwork into art_max slots by merging closest CIELAB pairs.

    Never drops regions. Protects small high-contrast accents. Emits
    approval_required when merges change appearance.
    """
    warnings: list[str] = []
    merges: list[str] = []
    if art_max < 1:
        art_max = 1
    if len(colors) <= art_max:
        return ArtFitResult(colors=list(colors), merges=[], warnings=[])

    current = list(colors)
    while len(current) > art_max:
        areas = _areas(current)
        total = sum(areas) or 1.0
        labs = [hex_to_lab(c.hex) for c in current]
        has_text = any(_is_text_like(c) for c in current)
        best_i, best_j, best_cost = 0, 1, float("inf")
        for i in range(len(current)):
            for j in range(i + 1, len(current)):
                de = delta_e76(labs[i], labs[j])
                # Area-weight: prefer merging large similar masses (lower cost)
                area_factor = 1.0 / (1.0 + math.log1p((areas[i] + areas[j]) / total * 10.0))
                cost = de * area_factor
                # Protect small high-contrast accents
                others_i = [current[k] for k in range(len(current)) if k != i]
                others_j = [current[k] for k in range(len(current)) if k != j]
                if _is_protected_accent(current[i], areas[i], total, others_i):
                    cost *= _ACCENT_PROTECT
                if _is_protected_accent(current[j], areas[j], total, others_j):
                    cost *= _ACCENT_PROTECT
                surv, _donor = _pick_survivor(
                    current[i], current[j], backing_hex=backing_hex
                )
                # Avoid merges whose survivor would nearly match the backing
                if backing_hex and not _contrasts_on_plate(surv.hex, backing_hex):
                    cost *= 3.0
                # Prefer merges that recolor near-black text into a legible dark
                # neighbour (Baymont: black→navy on white) over merging accents.
                text_pair = _is_text_like(current[i]) ^ _is_text_like(current[j])
                if text_pair and _contrasts_on_plate(surv.hex, backing_hex):
                    cost *= 0.45  # strongly prefer text→legible-dark merge
                elif has_text and not text_pair:
                    # Don't spend the merge slot on cyan↔navy while black text
                    # still needs a home — keep text-legibility path available.
                    cost *= 1.85
                if cost < best_cost:
                    best_cost, best_i, best_j = cost, i, j

        a, b = current[best_i], current[best_j]
        survivor, donor = _pick_survivor(a, b, backing_hex=backing_hex)
        record = f"{donor.hex}->{survivor.hex}(dE={delta_e_hex(donor.hex, survivor.hex):.1f})"
        merges.append(record)
        merged = _merge_pair(a, b, backing_hex=backing_hex)
        current = [c for k, c in enumerate(current) if k not in (best_i, best_j)] + [merged]

    if merges:
        warnings.append(
            "appearance_changed:art_colors_merged_for_backing_slot;"
            f"merges={','.join(merges)};approval_required"
        )
    return ArtFitResult(colors=current, merges=merges, warnings=warnings)


def limit_art_colors(colors: list[ColorPath], art_max: int) -> tuple[list[ColorPath], list[str]]:
    """Back-compat wrapper — now merges via CIELAB instead of dropping accents."""
    result = fit_art_colors(colors, art_max)
    return result.colors, result.warnings
