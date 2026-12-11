"""Fuller continuous backing plate (owner redesign).

Morphological closing + wide bridges + smooth exterior. Letter counters are
filled (backing shows through) — only the keyring hole / NFC are physical voids.
"""

from __future__ import annotations

from dataclasses import dataclass

from shapely import affinity
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points, unary_union

from keychain_geometry.vectorize import ColorPath, exterior_union


@dataclass
class PlateParams:
    """Admin-configurable plate shaping (defaults per owner redesign)."""

    border_mm: float = 1.5
    closing_radius_mm: float = 2.5  # 2–3; fills gaps up to ~2×radius
    min_bridge_width_mm: float = 5.0
    exterior_round_mm: float = 1.5  # 1–2
    simplify_tolerance_mm: float = 0.1


@dataclass
class PlateResult:
    plate: Polygon  # solid (no letter-counter holes)
    border_mm: float
    bridged: bool
    component_count_before: int
    params: PlateParams
    warnings: list[str]


def _as_polygons(geom) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if geom.geom_type == "MultiPolygon":
        return [g for g in geom.geoms if not g.is_empty and g.area > 1e-6]
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon) and g.area > 1e-6]


def _fill_counters(geom) -> Polygon | None:
    """Drop interior rings so letter counters become solid backing."""
    polys = []
    for p in _as_polygons(geom):
        polys.append(Polygon(p.exterior))
    if not polys:
        return None
    u = unary_union(polys)
    parts = _as_polygons(u)
    if not parts:
        return None
    if len(parts) == 1:
        return parts[0]
    return unary_union(parts)  # type: ignore[return-value]


def _wide_bridge(a: Polygon, b: Polygon, width_mm: float) -> Polygon:
    p1, p2 = nearest_points(a, b)
    # Stadium of required structural width
    return LineString([p1, p2]).buffer(width_mm / 2.0, cap_style=2, join_style=1)


def _connection_width(a: Polygon, b: Polygon) -> float:
    """Approximate shared/near contact width along the nearest join."""
    if a.intersects(b):
        inter = a.intersection(b)
        if inter.is_empty:
            return 0.0
        # Length of intersection boundary projection as a proxy for neck width
        return float(max(inter.bounds[2] - inter.bounds[0], inter.bounds[3] - inter.bounds[1]))
    p1, p2 = nearest_points(a, b)
    # Zero physical contact
    if Point(p1).distance(Point(p2)) > 1e-6:
        return 0.0
    return 0.0


def _ensure_min_bridges(polys: list[Polygon], min_width_mm: float) -> tuple[Polygon, bool]:
    """Connect all components with ≥ min_width_mm structural bridges."""
    if not polys:
        raise ValueError("no polygons for plate")
    if len(polys) == 1:
        return polys[0], False
    remaining = sorted(polys, key=lambda p: p.area, reverse=True)
    cluster = remaining[0]
    bridged = False
    for other in remaining[1:]:
        d = cluster.distance(other)
        width = _connection_width(cluster, other) if d == 0 else 0.0
        if d > 0 or width + 1e-3 < min_width_mm:
            bridge = _wide_bridge(cluster, other, min_width_mm)
            cluster = unary_union([cluster, bridge, other])
            bridged = True
        else:
            cluster = unary_union([cluster, other])
    parts = _as_polygons(cluster)
    if len(parts) == 1:
        return parts[0], bridged
    # Still split (far components) — bridge greedily by distance
    while len(parts) > 1:
        parts = sorted(parts, key=lambda p: p.area, reverse=True)
        base = parts[0]
        best_i, best_d = 1, float("inf")
        for i in range(1, len(parts)):
            d = base.distance(parts[i])
            if d < best_d:
                best_d, best_i = d, i
        bridge = _wide_bridge(base, parts[best_i], min_width_mm)
        merged = unary_union([base, bridge, parts[best_i]] + parts[1:best_i] + parts[best_i + 1 :])
        parts = _as_polygons(merged)
        bridged = True
    return parts[0], bridged


def _smooth_exterior(plate: Polygon, *, round_mm: float, simplify_mm: float) -> Polygon:
    # Morphological open/close lite for exterior rounding without blobs
    if round_mm > 0:
        plate = plate.buffer(round_mm, join_style=1).buffer(-round_mm, join_style=1)
    plate = plate.buffer(0)
    parts = _as_polygons(plate)
    if not parts:
        raise ValueError("plate vanished during smoothing")
    plate = max(parts, key=lambda p: p.area)
    if simplify_mm > 0:
        plate = plate.simplify(simplify_mm, preserve_topology=True)
        if plate.geom_type != "Polygon":
            parts = _as_polygons(plate)
            plate = max(parts, key=lambda p: p.area)
    # Ensure still hole-free (smoothing shouldn't reintroduce counters)
    plate = Polygon(plate.exterior)
    return plate


def build_backing_plate(
    colors: list[ColorPath],
    *,
    px_per_mm: float,
    params: PlateParams | None = None,
) -> PlateResult:
    """
    Build a fuller continuous backing plate in mm coordinates (centered).

    - Fills letter counters (solid plate; counters show backing color in print)
    - Morphological closing merges nearby regions / narrow gaps
    - Guarantees ≥ min_bridge_width_mm connections
    - Smooths exterior; never convex-hull / oversized blob
    """
    params = params or PlateParams()
    warnings: list[str] = []

    raw = exterior_union(colors)
    if raw is None:
        raise ValueError("no artwork polygons for backing plate")

    filled = _fill_counters(raw)
    if filled is None:
        raise ValueError("artwork empty after filling counters")

    minx, miny, maxx, maxy = filled.bounds
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    scale = 1.0 / max(px_per_mm, 1e-6)

    geom = affinity.translate(filled, xoff=-cx, yoff=-cy)
    geom = affinity.scale(geom, xfact=scale, yfact=-scale, origin=(0, 0))

    parts = _as_polygons(geom)
    component_count = len(parts)
    # Morphological closing in mm — fills gaps up to ~2×closing_radius
    body = unary_union(parts)
    closed = body.buffer(params.closing_radius_mm, join_style=1).buffer(
        -params.closing_radius_mm, join_style=1
    )
    closed_parts = _as_polygons(closed)
    if not closed_parts:
        closed_parts = parts

    plate, bridged = _ensure_min_bridges(closed_parts, params.min_bridge_width_mm)
    # Outward artwork border
    plate = plate.buffer(params.border_mm, join_style=1, mitre_limit=2.0)
    plate_parts = _as_polygons(plate)
    if len(plate_parts) > 1:
        plate, b2 = _ensure_min_bridges(plate_parts, params.min_bridge_width_mm)
        bridged = bridged or b2
    else:
        plate = plate_parts[0]

    # Solid — strip any interiors morphological ops may have left
    plate = Polygon(plate.exterior)
    before_area = float(plate.area)
    plate = _smooth_exterior(
        plate, round_mm=params.exterior_round_mm, simplify_mm=params.simplify_tolerance_mm
    )
    plate = Polygon(plate.exterior)

    # Guard: reject near-convex-hull oversized plates
    hull = plate.convex_hull
    if hull.area > 1e-6 and plate.area / hull.area > 0.97:
        warnings.append("plate_near_convex_hull:review_closing_radius")
    if float(plate.area) > before_area * 1.35:
        warnings.append("plate_grew_during_smooth:review_params")

    return PlateResult(
        plate=plate,
        border_mm=params.border_mm,
        bridged=bridged or component_count > 1,
        component_count_before=component_count,
        params=params,
        warnings=warnings,
    )

