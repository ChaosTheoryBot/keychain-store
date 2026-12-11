"""Multi-level relief extrusion finishes for quantized artwork layers.

Finish options (owner):
- flat: all visible artwork flush with the body top (0 mm raise)
- embossed: foreground / names raised 0.6 mm (DEFAULT)
- deep_embossed: foreground raised 1.0 mm

Heights are quantized to the configured layer height. Region roles can be
overridden by the customer (raised vs flush) without regenerating AI art.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import StrEnum

import numpy as np

from keychain_manufacturing.artwork import ArtworkLayer, ArtworkResult


class FinishKind(StrEnum):
    FLAT = "flat"
    EMBOSSED = "embossed"
    DEEP_EMBOSSED = "deep_embossed"


class RegionRole(StrEnum):
    BACKGROUND = "background"
    LOGO = "logo"
    LETTERING = "lettering"
    BORDER = "border"
    OTHER = "other"


FINISH_RAISE_MM: dict[FinishKind, float] = {
    FinishKind.FLAT: 0.0,
    FinishKind.EMBOSSED: 0.6,
    FinishKind.DEEP_EMBOSSED: 1.0,
}

DEFAULT_FINISH = FinishKind.EMBOSSED


def quantize_height_mm(height_mm: float, layer_height_mm: float) -> float:
    if height_mm <= 0 or layer_height_mm <= 0:
        return 0.0
    n = max(1, int(round(height_mm / layer_height_mm)))
    return n * layer_height_mm


def normalize_finish(value: str | None) -> FinishKind:
    key = (value or "embossed").lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "flat": FinishKind.FLAT,
        "flush": FinishKind.FLAT,
        "embossed": FinishKind.EMBOSSED,
        "default": FinishKind.EMBOSSED,
        "deep": FinishKind.DEEP_EMBOSSED,
        "deep_embossed": FinishKind.DEEP_EMBOSSED,
        "deepembossed": FinishKind.DEEP_EMBOSSED,
    }
    return aliases.get(key, FinishKind.EMBOSSED)


@dataclass
class ReliefRegion:
    index: int
    hex: str
    role: RegionRole
    raised: bool
    height_mm: float
    pixel_count: int
    area_fraction: float
    thin_feature_warning: str | None = None


@dataclass
class ReliefPlan:
    finish: FinishKind
    raise_mm: float
    layer_height_mm: float
    regions: list[ReliefRegion] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def classify_layer_role(
    layer: ArtworkLayer,
    *,
    total_opaque: int,
    index: int,
    layer_count: int,
) -> RegionRole:
    """Heuristic role classification from mask geometry (no AI)."""
    frac = layer.pixel_count / max(total_opaque, 1)
    ys, xs = np.where(layer.mask)
    if len(xs) < 4:
        return RegionRole.OTHER
    w = int(xs.max() - xs.min() + 1)
    h = int(ys.max() - ys.min() + 1)
    aspect = max(w, h) / max(min(w, h), 1)
    # Largest area → background
    if index == 0 or frac >= 0.45:
        return RegionRole.BACKGROUND
    # Thin elongated → lettering
    if aspect >= 3.5 and frac < 0.25:
        return RegionRole.LETTERING
    # Ring-like outer band: high perimeter relative to area (rough)
    if frac < 0.12 and (w > 0.7 * layer.mask.shape[1] or h > 0.7 * layer.mask.shape[0]):
        return RegionRole.BORDER
    # Mid-size solid blobs → logo
    if frac >= 0.08:
        return RegionRole.LOGO
    return RegionRole.OTHER


def default_raised_for_role(role: RegionRole, finish: FinishKind) -> bool:
    if finish == FinishKind.FLAT:
        return False
    return role in (RegionRole.LOGO, RegionRole.LETTERING, RegionRole.OTHER)


def build_relief_plan(
    artwork: ArtworkResult | None,
    *,
    finish: FinishKind | str = DEFAULT_FINISH,
    layer_height_mm: float = 0.16,
    region_overrides: dict[str, bool] | None = None,
    min_feature_mm: float = 0.8,
    px_per_mm: float = 8.0,
) -> ReliefPlan:
    """Classify layers and assign quantized raise heights."""
    finish_k = finish if isinstance(finish, FinishKind) else normalize_finish(str(finish))
    raise_mm = quantize_height_mm(FINISH_RAISE_MM[finish_k], layer_height_mm)
    overrides = region_overrides or {}
    plan = ReliefPlan(
        finish=finish_k,
        raise_mm=raise_mm,
        layer_height_mm=layer_height_mm,
    )
    if artwork is None or not artwork.layers:
        return plan

    # Sort largest → smallest for stable background pick
    layers = sorted(artwork.layers, key=lambda L: L.pixel_count, reverse=True)
    total = sum(L.pixel_count for L in layers) or 1
    for i, layer in enumerate(layers):
        role = classify_layer_role(
            layer, total_opaque=total, index=i, layer_count=len(layers)
        )
        key = layer.hex.upper()
        raised = default_raised_for_role(role, finish_k)
        if key in overrides:
            raised = bool(overrides[key])
        elif f"idx:{i}" in overrides:
            raised = bool(overrides[f"idx:{i}"])

        height = raise_mm if raised else 0.0
        # Thin feature check (approx width in mm from mask erosion)
        warn = None
        min_px = max(1, int(round(min_feature_mm * px_per_mm)))
        # Distance transform approx via erosion count
        from keychain_manufacturing import artwork as art_mod

        # Simple: if very few pixels vs bbox, warn
        ys, xs = np.where(layer.mask)
        if len(xs) > 0:
            bw = max(int(xs.max() - xs.min() + 1), 1)
            bh = max(int(ys.max() - ys.min() + 1), 1)
            density = layer.pixel_count / float(bw * bh)
            approx_width_mm = min(bw, bh) / px_per_mm * density
            if raised and approx_width_mm + 1e-6 < min_feature_mm * 0.7:
                warn = (
                    f"region {layer.hex} may be thinner than nozzle min feature "
                    f"(~{approx_width_mm:.2f} mm < {min_feature_mm:.2f} mm)"
                )
                plan.warnings.append(warn)

        plan.regions.append(
            ReliefRegion(
                index=i,
                hex=layer.hex,
                role=role,
                raised=raised,
                height_mm=height,
                pixel_count=layer.pixel_count,
                area_fraction=layer.pixel_count / total,
                thin_feature_warning=warn,
            )
        )
    return plan


def height_for_layer_hex(plan: ReliefPlan, hex_color: str) -> float:
    key = hex_color.upper()
    for r in plan.regions:
        if r.hex.upper() == key:
            return r.height_mm
    return plan.raise_mm
