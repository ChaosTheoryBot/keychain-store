"""Stage 2: clean contoured backing plate from vectorized artwork.

Default contour border 1.0 mm. Minimal bridges or common plate for
disconnected regions — never convex hulls or blob plates.
"""

from __future__ import annotations

from dataclasses import dataclass

from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union

from keychain_geometry.vectorize import ColorPath, exterior_union


@dataclass
class ContourResult:
    plate: Polygon
    border_mm: float
    bridged: bool
    component_count: int


def _as_polygons(geom) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if geom.geom_type == "MultiPolygon":
        return [g for g in geom.geoms if not g.is_empty and g.area > 1e-6]
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon) and g.area > 1e-6]


def _bridge_components(polys: list[Polygon], max_bridge_mm: float) -> tuple[list[Polygon], bool]:
    """Connect nearby components with thin rectangular bridges (not a hull)."""
    if len(polys) <= 1:
        return polys, False
    # Work largest-first
    remaining = sorted(polys, key=lambda p: p.area, reverse=True)
    cluster = remaining[0]
    bridged = False
    for other in remaining[1:]:
        d = cluster.distance(other)
        if d <= max_bridge_mm and d > 0:
            # Shortest connecting segment between boundaries
            # Approximate: line between representative points, buffer slightly
            a = cluster.boundary.interpolate(cluster.boundary.project(other.centroid))
            b = other.boundary.interpolate(other.boundary.project(cluster.centroid))
            # Prefer nearest points
            # Shapely 2: use nearest_points
            from shapely.ops import nearest_points

            p1, p2 = nearest_points(cluster, other)
            bridge = LineString([p1, p2]).buffer(max(0.35, min(0.6, max_bridge_mm * 0.25)), cap_style=2)
            cluster = unary_union([cluster, bridge, other])
            bridged = True
        elif d == 0:
            cluster = unary_union([cluster, other])
        else:
            # Too far — leave as separate; caller may use common plate
            cluster = unary_union([cluster, other])
            # No oversized plate — keep components without hull
    out = _as_polygons(cluster)
    return out, bridged


def build_contoured_plate(
    colors: list[ColorPath],
    *,
    border_mm: float = 1.0,
    max_bridge_mm: float = 3.0,
    px_per_mm: float = 10.0,
) -> ContourResult:
    """
    Build contoured backing plate in **mm** coordinates.

    Input polygons from vectorize are in pixel space; we scale by 1/px_per_mm
    and center at origin.
    """
    raw = exterior_union(colors)
    if raw is None:
        raise ValueError("no artwork polygons for contoured plate")

    # Scale px → mm and center
    minx, miny, maxx, maxy = raw.bounds
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    scale = 1.0 / max(px_per_mm, 1e-6)

    from shapely import affinity

    geom = affinity.translate(raw, xoff=-cx, yoff=-cy)
    geom = affinity.scale(geom, xfact=scale, yfact=-scale, origin=(0, 0))

    polys = _as_polygons(geom)
    component_count = len(polys)
    bridged = False
    if component_count > 1:
        polys, bridged = _bridge_components(polys, max_bridge_mm=max_bridge_mm)
        component_count = len(polys)

    body = unary_union(polys)
    # Controlled outward offset — NOT a convex hull
    plate = body.buffer(border_mm, join_style=1, mitre_limit=2.0)
    if plate.geom_type == "MultiPolygon":
        # Keep as connected plate via light extra buffer only if still split
        plate = plate.buffer(0.15).buffer(-0.15)
    if plate.geom_type == "MultiPolygon":
        # Common backing: buffer of union envelope is forbidden (oversized).
        # Instead connect with bridges again at plate level.
        parts = _as_polygons(plate)
        parts, b2 = _bridge_components(parts, max_bridge_mm=max_bridge_mm + border_mm)
        bridged = bridged or b2
        plate = unary_union(parts)

    if plate.geom_type != "Polygon":
        parts = _as_polygons(plate)
        if not parts:
            raise ValueError("contoured plate empty after offset")
        plate = max(parts, key=lambda p: p.area)

    # Clean
    plate = plate.buffer(0)
    if not isinstance(plate, Polygon) or plate.is_empty:
        raise ValueError("contoured plate invalid")

    return ContourResult(
        plate=plate,
        border_mm=border_mm,
        bridged=bridged,
        component_count=component_count,
    )
