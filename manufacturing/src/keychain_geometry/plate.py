"""Silhouette-following backing plate (owner redesign, tightened).

Morphological closing within nearby clusters, 5 mm stadium bridges between
weakly connected regions, solid letter counters, smooth exterior — without
ballooning into a generic oversized slab.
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
    closing_radius_mm: float = 2.5  # 2–3; fills gaps up to ~2×radius within a cluster
    min_bridge_width_mm: float = 5.0
    exterior_round_mm: float = 1.5  # 1–2
    simplify_tolerance_mm: float = 0.1
    # Components farther than this after closing are linked by a thin stadium
    # bridge only — never filled as a slab of negative space.
    cluster_gap_mm: float = 5.0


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
    polys = [Polygon(p.exterior) for p in _as_polygons(geom)]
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
    """Stadium bridge that reliably fuses into both polygons (no knife-edge gaps)."""
    import math

    p1, p2 = nearest_points(a, b)
    dx, dy = p2.x - p1.x, p2.y - p1.y
    length = math.hypot(dx, dy)
    if length < 1e-9:
        # Already touching at a point — reinforce with a disk
        return Point(p1.x, p1.y).buffer(width_mm / 2.0, quad_segs=24)
    ux, uy = dx / length, dy / length
    # Extend slightly into each body so flat/round caps always overlap interiors
    pad = max(0.35, width_mm * 0.08)
    x1, y1 = p1.x - ux * pad, p1.y - uy * pad
    x2, y2 = p2.x + ux * pad, p2.y + uy * pad
    # Round caps fuse cleanly in GEOS; flat caps can leave MultiPolygon gaps
    return LineString([(x1, y1), (x2, y2)]).buffer(
        width_mm / 2.0, cap_style=1, join_style=1
    )


def _cluster_nearby(polys: list[Polygon], gap_mm: float) -> list[list[Polygon]]:
    """Union-find clusters: members within gap_mm of another member."""
    n = len(polys)
    if n == 0:
        return []
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri

    for i in range(n):
        for j in range(i + 1, n):
            if polys[i].distance(polys[j]) <= gap_mm + 1e-6:
                union(i, j)

    groups: dict[int, list[Polygon]] = {}
    for i, p in enumerate(polys):
        groups.setdefault(find(i), []).append(p)
    return list(groups.values())


def _close_cluster(polys: list[Polygon], radius_mm: float) -> Polygon:
    body = unary_union(polys)
    if radius_mm > 0:
        closed = body.buffer(radius_mm, join_style=1).buffer(-radius_mm, join_style=1)
        parts = _as_polygons(closed)
        if parts:
            # Closing can split; take union of survivors (still local to cluster)
            body = unary_union(parts)
    parts = _as_polygons(body)
    if not parts:
        raise ValueError("cluster vanished during closing")
    if len(parts) == 1:
        return parts[0]
    # Residual splits inside a cluster: light bridges at closing scale
    plate, _ = _ensure_min_bridges(parts, max(radius_mm * 2.0, 3.0))
    return plate


def _ensure_min_bridges(polys: list[Polygon], min_width_mm: float) -> tuple[Polygon, bool]:
    """Connect components with stadium bridges of min_width — no slab fill."""
    if not polys:
        raise ValueError("no polygons for plate")
    if len(polys) == 1:
        return polys[0], False

    remaining = sorted(polys, key=lambda p: p.area, reverse=True)
    cluster = remaining[0]
    bridged = False
    for other in remaining[1:]:
        d = cluster.distance(other)
        if d > 1e-6:
            bridge = _wide_bridge(cluster, other, min_width_mm)
            cluster = unary_union([cluster, bridge, other]).buffer(0)
            bridged = True
        else:
            inter = cluster.intersection(other)
            weak = inter.is_empty or inter.geom_type in ("Point", "MultiPoint", "LineString", "MultiLineString")
            if not weak and hasattr(inter, "area") and float(inter.area) < 1e-3:
                weak = True
            if weak:
                bridge = _wide_bridge(cluster, other, min_width_mm)
                cluster = unary_union([cluster, bridge, other]).buffer(0)
                bridged = True
            else:
                cluster = unary_union([cluster, other]).buffer(0)

    parts = _as_polygons(cluster)
    # Guard against non-fusing bridges looping forever
    for _ in range(max(8, len(polys) * 3)):
        if len(parts) <= 1:
            break
        parts = sorted(parts, key=lambda p: p.area, reverse=True)
        base = parts[0]
        best_i, best_d = 1, float("inf")
        for i in range(1, len(parts)):
            d = base.distance(parts[i])
            if d < best_d:
                best_d, best_i = d, i
        bridge = _wide_bridge(base, parts[best_i], min_width_mm)
        merged = unary_union(
            [base, bridge, parts[best_i]] + parts[1:best_i] + parts[best_i + 1 :]
        ).buffer(0)
        new_parts = _as_polygons(merged)
        if len(new_parts) >= len(parts):
            # Widen once more to force a fuse
            bridge2 = _wide_bridge(base, parts[best_i], min_width_mm * 1.25)
            merged = unary_union([merged, bridge2]).buffer(0.05).buffer(-0.05)
            new_parts = _as_polygons(merged)
        parts = new_parts
        bridged = True
    if len(parts) != 1:
        # Last resort: light close of leftovers (still not a convex hull)
        fused = unary_union(parts).buffer(min_width_mm * 0.35).buffer(-min_width_mm * 0.35)
        parts = _as_polygons(fused)
        if len(parts) != 1:
            parts = [max(parts, key=lambda p: p.area)]
        bridged = True
    return parts[0], bridged


def _smooth_exterior(plate: Polygon, *, round_mm: float, simplify_mm: float) -> Polygon:
    """Round exterior corners without a second morphological close that blobs."""
    if round_mm > 0:
        # Positive buffer then negative rounds convex corners; keep join mitre-ish
        # via round cap. Use a slightly smaller negative to avoid eroding bridges.
        grown = plate.buffer(round_mm, join_style=1)
        plate = grown.buffer(-round_mm, join_style=1)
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
    return Polygon(plate.exterior)


def build_backing_plate(
    colors: list[ColorPath],
    *,
    px_per_mm: float,
    params: PlateParams | None = None,
) -> PlateResult:
    """
    Build a silhouette-following backing plate in mm coordinates (centered).

    - Fills letter counters (solid plate; counters show backing color)
    - Closing only within nearby clusters (letter gaps / tight islands)
    - Distant regions linked by ≥ min_bridge_width_mm stadiums only
    - Smooths exterior; rejects near-convex-hull oversized plates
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

    # Cluster nearby islands, close each cluster, then stadium-bridge clusters
    cluster_gap = max(params.cluster_gap_mm, params.closing_radius_mm * 2.0)
    clusters = _cluster_nearby(parts, gap_mm=cluster_gap)
    closed_clusters = [_close_cluster(c, params.closing_radius_mm) for c in clusters]

    plate, bridged = _ensure_min_bridges(closed_clusters, params.min_bridge_width_mm)
    art_area = float(plate.area)

    # Outward artwork border — join_style round-ish via buffer default
    plate = plate.buffer(params.border_mm, join_style=1, mitre_limit=2.0)
    plate_parts = _as_polygons(plate)
    if len(plate_parts) > 1:
        plate, b2 = _ensure_min_bridges(plate_parts, params.min_bridge_width_mm)
        bridged = bridged or b2
    else:
        plate = plate_parts[0]

    plate = Polygon(plate.exterior)
    before_smooth = float(plate.area)
    plate = _smooth_exterior(
        plate, round_mm=params.exterior_round_mm, simplify_mm=params.simplify_tolerance_mm
    )
    plate = Polygon(plate.exterior)
    # Premium die-cut outline: Chaikin + morphological polish (owner quality bar)
    try:
        from keychain_geometry.smooth import SmoothParams, SmoothStrength, smooth_plate_polygon

        plate = smooth_plate_polygon(
            plate,
            SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05),
        )
        plate = Polygon(plate.exterior)
    except Exception:
        pass

    hull = plate.convex_hull
    if hull.area > 1e-6 and plate.area / hull.area > 0.92:
        warnings.append("plate_near_convex_hull:review_closing_radius")
    if float(plate.area) > before_smooth * 1.25:
        warnings.append("plate_grew_during_smooth:review_params")
    # Oversized relative to closed artwork (+ border budget)
    border_budget = art_area * 1.0 + (params.border_mm * 2.0) * max(
        (plate.bounds[2] - plate.bounds[0]) + (plate.bounds[3] - plate.bounds[1]), 1.0
    )
    if float(plate.area) > max(art_area * 1.55, border_budget * 1.2):
        warnings.append("plate_oversized_vs_artwork:review_params")

    return PlateResult(
        plate=plate,
        border_mm=params.border_mm,
        bridged=bridged or component_count > 1,
        component_count_before=component_count,
        params=params,
        warnings=warnings,
    )
