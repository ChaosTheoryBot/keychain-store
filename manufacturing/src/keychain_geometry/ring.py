"""Keyring attachment: compact integrated ring tab (spec §7).

Hole Ø 5.0 mm, ≥ 2.5 mm surrounding material. Small filleted tab on the
top/left/right edge — never a thin-stem lollipop, never a large rectangular slab.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import nearest_points, unary_union

Side = Literal[
    "top",
    "left",
    "right",
    "bottom",
    "corner",
    "top_left",
    "top_right",
    "bottom_left",
    "bottom_right",
]

_CORNER_SIDES = {
    "corner",
    "top_left",
    "top_right",
    "bottom_left",
    "bottom_right",
}


def _corner_flags(side: Side) -> tuple[bool, bool]:
    """Return (is_left, is_top) for a corner attachment. Legacy corner is top-right."""
    key = "top_right" if side == "corner" else side
    return key in ("top_left", "bottom_left"), key in ("top_left", "top_right")


@dataclass
class RingAttachment:
    plate: Polygon
    hole_x_mm: float
    hole_y_mm: float
    hole_diameter_mm: float
    wall_mm: float
    side: Side
    boss: Polygon
    score: float
    reason: str


def _as_polygon(geom) -> Polygon:
    if geom.geom_type == "Polygon":
        return geom  # type: ignore[return-value]
    if geom.geom_type == "MultiPolygon":
        return max(geom.geoms, key=lambda g: g.area)
    raise ValueError(f"expected polygon, got {geom.geom_type}")


def _wall_ok(merged: Polygon, hx: float, hy: float, *, hole_r: float, wall_mm: float) -> bool:
    pt = Point(hx, hy)
    if not merged.contains(pt):
        return False
    needed = hole_r + wall_mm
    dist = merged.exterior.distance(pt)
    for interior in getattr(merged, "interiors", ()):
        dist = min(dist, LineString(interior.coords).distance(pt))
    return dist + 1e-3 >= needed


def _chord_width(body: Polygon, *, x: float | None = None, y: float | None = None) -> float:
    minx, miny, maxx, maxy = body.bounds
    if y is not None:
        line = LineString([(minx - 1.0, y), (maxx + 1.0, y)])
    elif x is not None:
        line = LineString([(x, miny - 1.0), (x, maxy + 1.0)])
    else:
        return 0.0
    inter = body.intersection(line)
    return float(inter.length) if not inter.is_empty else 0.0


def _edge_anchor(body: Polygon, side: Side) -> tuple[float, float, float]:
    """Pick a compact attachment point near the silhouette peak (not widest slab)."""
    minx, miny, maxx, maxy = body.bounds
    w, h = max(maxx - minx, 1e-6), max(maxy - miny, 1e-6)

    if side == "top":
        # Prefer a local peak: sample near the top, pick the point on the
        # exterior closest to the top-center of the bbox (typical badge peak).
        target = Point((minx + maxx) / 2.0, maxy + 1.0)
        p, _ = nearest_points(body.exterior, target)
        # Local chord just below the peak for width sense
        y = min(p.y, maxy) - 0.4
        width = _chord_width(body, y=y)
        if width < 3.0:
            width = min(12.0, w * 0.35)
        return float(p.x), float(p.y), float(width)

    if side == "left":
        target = Point(minx - 1.0, (miny + maxy) / 2.0)
        p, _ = nearest_points(body.exterior, target)
        x = max(p.x, minx) + 0.4
        width = _chord_width(body, x=x)
        if width < 3.0:
            width = min(12.0, h * 0.35)
        return float(p.x), float(p.y), float(width)

    if side == "bottom":
        target = Point((minx + maxx) / 2.0, miny - 1.0)
        p, _ = nearest_points(body.exterior, target)
        y = max(p.y, miny) + 0.4
        width = _chord_width(body, y=y)
        if width < 3.0:
            width = min(12.0, w * 0.35)
        return float(p.x), float(p.y), float(width)

    if side in _CORNER_SIDES:
        left, top = _corner_flags(side)
        target = Point(
            (minx - 1.0) if left else (maxx + 1.0),
            (maxy + 1.0) if top else (miny - 1.0),
        )
        p, _ = nearest_points(body.exterior, target)
        x_ref = minx + 0.4 if left else maxx - 0.4
        y_ref = maxy - 0.4 if top else miny + 0.4
        width = min(
            12.0,
            max(8.0, min(_chord_width(body, y=y_ref), _chord_width(body, x=x_ref))),
        )
        return float(p.x), float(p.y), float(width)

    target = Point(maxx + 1.0, (miny + maxy) / 2.0)
    p, _ = nearest_points(body.exterior, target)
    x = min(p.x, maxx) - 0.4
    width = _chord_width(body, x=x)
    if width < 3.0:
        width = min(12.0, h * 0.35)
    return float(p.x), float(p.y), float(width)


def _compact_tab_attachment(
    body: Polygon,
    side: Side,
    *,
    hole_diameter_mm: float,
    wall_mm: float,
) -> RingAttachment | None:
    hole_r = hole_diameter_mm / 2.0
    # Outer boss radius: hole + wall (+ tiny print margin)
    boss_r = hole_r + wall_mm + 0.25
    ax, ay, local_w = _edge_anchor(body, side)

    # Compact tab: only as wide as the boss needs — never a large slab
    tab_w = min(max(boss_r * 2.0 + 1.0, 8.0), 12.0, max(local_w, 8.0))
    # How far the hole sits outside the current silhouette
    protrude = boss_r * 0.55
    root_depth = min(boss_r * 0.85, 4.0)

    if side == "top":
        hx = ax
        hy = body.bounds[3] + protrude
        tab = box(
            hx - tab_w / 2.0,
            body.bounds[3] - root_depth,
            hx + tab_w / 2.0,
            hy + boss_r * 0.15,
        )
    elif side == "bottom":
        hx = ax
        hy = body.bounds[1] - protrude
        tab = box(
            hx - tab_w / 2.0,
            hy - boss_r * 0.15,
            hx + tab_w / 2.0,
            body.bounds[1] + root_depth,
        )
    elif side == "left":
        hx = body.bounds[0] - protrude
        hy = ay
        tab = box(
            hx - boss_r * 0.15,
            hy - tab_w / 2.0,
            body.bounds[0] + root_depth,
            hy + tab_w / 2.0,
        )
    elif side in _CORNER_SIDES:
        left, top = _corner_flags(side)
        minx, miny, maxx, maxy = body.bounds
        hx = (minx - protrude * 0.72) if left else (maxx + protrude * 0.72)
        hy = (maxy + protrude * 0.72) if top else (miny - protrude * 0.72)
        tab = box(
            (hx - boss_r * 0.15) if left else (maxx - root_depth),
            (maxy - root_depth) if top else (hy - boss_r * 0.15),
            (minx + root_depth) if left else (hx + boss_r * 0.15),
            (hy + boss_r * 0.15) if top else (miny + root_depth),
        )
    else:
        hx = body.bounds[2] + protrude
        hy = ay
        tab = box(
            body.bounds[2] - root_depth,
            hy - tab_w / 2.0,
            hx + boss_r * 0.15,
            hy + tab_w / 2.0,
        )

    # Mild fillet on the tab only (not the whole plate)
    tab = tab.buffer(1.0, join_style=1)
    boss = Point(hx, hy).buffer(boss_r, quad_segs=48)
    # Narrow blend from body into boss — structural but not a slab
    p_in, _ = nearest_points(body, Point(hx, hy))
    blend_w = max(boss_r * 0.85, 4.5)
    blend = LineString([(p_in.x, p_in.y), (hx, hy)]).buffer(
        blend_w, cap_style=2, join_style=1
    )

    # Union without global morphological close (that was ballooning the plate)
    raw = unary_union([body, tab, boss, blend])
    # Local corner soften only around the join
    soft = raw.buffer(0.6, join_style=1).buffer(-0.6, join_style=1)
    merged = _as_polygon(soft)
    merged = Polygon(merged.exterior)

    if not _wall_ok(merged, hx, hy, hole_r=hole_r, wall_mm=wall_mm):
        # Nudge hole farther out and retry once
        if side == "top":
            hy = body.bounds[3] + boss_r * 0.75
        elif side == "bottom":
            hy = body.bounds[1] - boss_r * 0.75
        elif side == "left":
            hx = body.bounds[0] - boss_r * 0.75
        elif side in _CORNER_SIDES:
            left, top = _corner_flags(side)
            minx, miny, maxx, maxy = body.bounds
            hx = (minx - boss_r * 0.55) if left else (maxx + boss_r * 0.55)
            hy = (maxy + boss_r * 0.55) if top else (miny - boss_r * 0.55)
        else:
            hx = body.bounds[2] + boss_r * 0.75
        boss = Point(hx, hy).buffer(boss_r, quad_segs=48)
        blend = LineString([(p_in.x, p_in.y), (hx, hy)]).buffer(
            blend_w, cap_style=2, join_style=1
        )
        soft = unary_union([body, tab, boss, blend]).buffer(0.6, join_style=1).buffer(
            -0.6, join_style=1
        )
        merged = Polygon(_as_polygon(soft).exterior)
        if not _wall_ok(merged, hx, hy, hole_r=hole_r, wall_mm=wall_mm):
            return None

    if side == "top":
        neck = _chord_width(merged, y=body.bounds[3] - 0.3)
    elif side == "bottom":
        neck = _chord_width(merged, y=body.bounds[1] + 0.3)
    elif side == "left":
        neck = _chord_width(merged, x=body.bounds[0] + 0.3)
    elif side in _CORNER_SIDES:
        left, top = _corner_flags(side)
        minx, miny, maxx, maxy = body.bounds
        neck = min(
            _chord_width(merged, x=(minx + 0.3) if left else (maxx - 0.3)),
            _chord_width(merged, y=(maxy - 0.3) if top else (miny + 0.3)),
        )
    else:
        neck = _chord_width(merged, x=body.bounds[2] - 0.3)
    if neck + 1e-3 < 5.0:
        return None

    # Prefer compact growth: penalize area added beyond the boss
    growth = float(merged.area - body.area)
    score = 20.0 - growth + neck
    return RingAttachment(
        plate=merged,
        hole_x_mm=float(hx),
        hole_y_mm=float(hy),
        hole_diameter_mm=hole_diameter_mm,
        wall_mm=wall_mm,
        side=side,
        boss=boss,
        score=score,
        reason=(
            f"{side}: compact tab {tab_w:.1f}mm, neck={neck:.1f}mm, "
            f"wall≥{wall_mm}mm, boss_r={boss_r:.2f}mm, growth={growth:.1f}mm²"
        ),
    )


def attach_ring(
    plate: Polygon,
    *,
    hole_diameter_mm: float = 5.0,
    wall_mm: float = 2.5,
    prefer: Side | None = "top",
    sides: tuple[Side, ...] = (
        "top",
        "left",
        "right",
        "bottom",
        "top_left",
        "top_right",
        "bottom_left",
        "bottom_right",
    ),
) -> RingAttachment:
    if plate.is_empty or plate.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("plate must be a non-empty polygon")
    body = Polygon(_as_polygon(plate).exterior)

    if prefer == "corner":
        prefer = "top_right"
    order: list[Side] = list(sides)
    if prefer and prefer not in order:
        order = [prefer, *order]
    if prefer and prefer in order:
        order = [prefer] + [s for s in order if s != prefer]

    best: RingAttachment | None = None
    for side in order:
        cand = _compact_tab_attachment(
            body, side, hole_diameter_mm=hole_diameter_mm, wall_mm=wall_mm
        )
        if cand is None:
            continue
        if prefer == side:
            cand.score += 4.0
        if best is None or cand.score > best.score:
            best = cand

    if best is None:
        minx, _miny, maxx, maxy = body.bounds
        hole_r = hole_diameter_mm / 2.0
        boss_r = hole_r + wall_mm + 0.25
        hx = (minx + maxx) / 2.0
        hy = maxy + boss_r * 0.55
        tab_w = 10.0
        tab = box(hx - tab_w / 2.0, maxy - 3.0, hx + tab_w / 2.0, hy + 0.5).buffer(
            1.0, join_style=1
        )
        boss = Point(hx, hy).buffer(boss_r, quad_segs=48)
        merged = Polygon(
            _as_polygon(unary_union([body, tab, boss])).exterior
        )
        if not _wall_ok(merged, hx, hy, hole_r=hole_r, wall_mm=wall_mm):
            raise ValueError(
                "could not place keyring hole with ≥2.5 mm surrounding material"
            )
        best = RingAttachment(
            plate=merged,
            hole_x_mm=float(hx),
            hole_y_mm=float(hy),
            hole_diameter_mm=hole_diameter_mm,
            wall_mm=wall_mm,
            side="top",
            boss=boss,
            score=0.0,
            reason="top:fallback compact tab",
        )

    return best
