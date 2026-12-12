"""Stage 2: contoured backing plate (delegates to fuller plate redesign).

Public API kept as ContourResult / build_contoured_plate for existing callers.
New work should prefer keychain_geometry.plate.build_backing_plate.
"""

from __future__ import annotations

from dataclasses import dataclass

from shapely.geometry import Polygon

from keychain_geometry.vectorize import ColorPath


@dataclass
class ContourResult:
    plate: Polygon
    border_mm: float
    bridged: bool
    component_count: int


def build_contoured_plate(
    colors: list[ColorPath],
    *,
    border_mm: float = 1.5,
    max_bridge_mm: float = 5.0,
    px_per_mm: float = 10.0,
    closing_radius_mm: float = 2.5,
    exterior_round_mm: float = 1.5,
    simplify_tolerance_mm: float = 0.1,
) -> ContourResult:
    """
    Build contoured backing plate in **mm** coordinates.

    Defaults match owner redesign: 1.5 mm border, ≥5 mm bridges, morphological
    closing, solid counters, smoothed exterior.
    """
    from keychain_geometry.plate import PlateParams, build_backing_plate
    from keychain_geometry.smooth import SmoothParams, SmoothStrength, smooth_color_paths

    # Smooth artwork contours first (Chaikin / densify) so plate follows soft paths
    smoothed, _metrics = smooth_color_paths(
        colors,
        SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05),
        px_per_mm=px_per_mm,
    )

    params = PlateParams(
        border_mm=border_mm,
        closing_radius_mm=closing_radius_mm,
        min_bridge_width_mm=max(max_bridge_mm, 5.0),
        exterior_round_mm=exterior_round_mm,
        simplify_tolerance_mm=simplify_tolerance_mm,
    )
    result = build_backing_plate(smoothed, px_per_mm=px_per_mm, params=params)
    return ContourResult(
        plate=result.plate,
        border_mm=result.border_mm,
        bridged=result.bridged,
        component_count=result.component_count_before,
    )
