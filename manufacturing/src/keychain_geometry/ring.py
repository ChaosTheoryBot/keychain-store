"""Keyring attachment: wide integrated ring boss (spec §7).

Hole Ø 5.0 mm, ≥ 2.5 mm surrounding material. Prefers a broad filleted tab
on top/left/right — never a thin-stem lollipop on a sharp peak.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import nearest_points, unary_union

Side = Literal["top", "left", "right"]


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


def _wide_side_anchors(body: Polygon, side: Side, n: int = 14) -> list[tuple[float, float, float]]:
    minx, miny, maxx, maxy = body.bounds
    w, h = max(maxx - minx, 1e-6), max(maxy - miny, 1e-6)
    anchors: list[tuple[float, float, float]] = []
    if side == "top":
        for i in range(n):
            y = maxy - (0.04 + 0.30 * i / max(n - 1, 1)) * h
            width = _chord_width(body, y=y)
            if width < 6.0:
                continue
            line = LineString([(minx - 1.0, y), (maxx + 1.0, y)])
            inter = body.intersection(line)
            if inter.is_empty:
                continue
            bx = (inter.bounds[0] + inter.bounds[2]) / 2.0
            anchors.append((bx, y, width))
    elif side == "left":
        for i in range(n):
            x = minx + (0.04 + 0.30 * i / max(n - 1, 1)) * w
            width = _chord_width(body, x=x)
            if width < 6.0:
                continue
            line = LineString([(x, miny - 1.0), (x, maxy + 1.0)])
            inter = body.intersection(line)
            if inter.is_empty:
                continue
            by = (inter.bounds[1] + inter.bounds[3]) / 2.0
            anchors.append((x, by, width))
    else:
        for i in range(n):
            x = maxx - (0.04 + 0.30 * i / max(n - 1, 1)) * w
            width = _chord_width(body, x=x)
            if width < 6.0:
                continue
            line = LineString([(x, miny - 1.0), (x, maxy + 1.0)])
            inter = body.intersection(line)
            if inter.is_empty:
                continue
            by = (inter.bounds[1] + inter.bounds[3]) / 2.0
            anchors.append((x, by, width))
    anchors.sort(key=lambda a: -a[2])
    return anchors[:n]


def _wide_tab_attachment(
    body: Polygon,
    side: Side,
    *,
    hole_diameter_mm: float,
    wall_mm: float,
) -> RingAttachment | None:
    hole_r = hole_diameter_mm / 2.0
    boss_r = hole_r + wall_mm + 0.35
    anchors = _wide_side_anchors(body, side, n=16)
    if not anchors:
        # Fallback anchor: side mid
        minx, miny, maxx, maxy = body.bounds
        if side == "top":
            anchors = [((minx + maxx) / 2.0, maxy - 1.0, maxx - minx)]
        elif side == "left":
            anchors = [(minx + 1.0, (miny + maxy) / 2.0, maxy - miny)]
        else:
            anchors = [(maxx - 1.0, (miny + maxy) / 2.0, maxy - miny)]

    ax, ay, local_w = anchors[0]
    tab_w = max(local_w * 0.85, hole_r * 2 + wall_mm * 2 + 4.0, 12.0)
    root_depth = max(boss_r * 1.0, 5.0)
    extend = boss_r + 0.5

    if side == "top":
        hx = ax
        hy = body.bounds[3] + extend * 0.35
        tab = box(
            hx - tab_w / 2.0,
            body.bounds[3] - root_depth,
            hx + tab_w / 2.0,
            hy + boss_r + 0.2,
        )
    elif side == "left":
        hx = body.bounds[0] - extend * 0.35
        hy = ay
        tab = box(
            hx - boss_r - 0.2,
            hy - tab_w / 2.0,
            body.bounds[0] + root_depth,
            hy + tab_w / 2.0,
        )
    else:
        hx = body.bounds[2] + extend * 0.35
        hy = ay
        tab = box(
            body.bounds[2] - root_depth,
            hy - tab_w / 2.0,
            hx + boss_r + 0.2,
            hy + tab_w / 2.0,
        )

    tab = tab.buffer(2.0, join_style=1)
    boss = Point(hx, hy).buffer(boss_r, quad_segs=48)
    # Blend root: capsule from deep inside body to hole
    p_in, _ = nearest_points(body, Point(hx, hy))
    blend = LineString([(p_in.x, p_in.y), (hx, hy)]).buffer(
        max(tab_w * 0.35, boss_r * 0.9), cap_style=2, join_style=1
    )
    raw = unary_union([body, tab, boss, blend])
    merged = _as_polygon(raw.buffer(1.8, join_style=1).buffer(-1.8, join_style=1))
    # Plate stays solid except the keyring hole (cut later in solids)
    merged = Polygon(merged.exterior)

    if not _wall_ok(merged, hx, hy, hole_r=hole_r, wall_mm=wall_mm):
        return None

    # Neck width at the join must be structural
    if side == "top":
        neck = _chord_width(merged, y=body.bounds[3] - 0.5)
    elif side == "left":
        neck = _chord_width(merged, x=body.bounds[0] + 0.5)
    else:
        neck = _chord_width(merged, x=body.bounds[2] - 0.5)
    if neck < max(5.0, tab_w * 0.4):
        return None

    overlap = float(body.intersection(tab).area)
    return RingAttachment(
        plate=merged,
        hole_x_mm=float(hx),
        hole_y_mm=float(hy),
        hole_diameter_mm=hole_diameter_mm,
        wall_mm=wall_mm,
        side=side,
        boss=boss,
        score=overlap + local_w * 2.0 + neck,
        reason=(
            f"{side}: wide tab {tab_w:.1f}mm, neck={neck:.1f}mm, "
            f"wall≥{wall_mm}mm, boss_r={boss_r:.2f}mm, filleted"
        ),
    )


def attach_ring(
    plate: Polygon,
    *,
    hole_diameter_mm: float = 5.0,
    wall_mm: float = 2.5,
    prefer: Side | None = "top",
    sides: tuple[Side, ...] = ("top", "left", "right"),
) -> RingAttachment:
    if plate.is_empty or plate.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("plate must be a non-empty polygon")
    body = _as_polygon(plate)
    # Always solid body for attachment
    body = Polygon(body.exterior)

    order: list[Side] = list(sides)
    if prefer and prefer in order:
        order = [prefer] + [s for s in order if s != prefer]

    best: RingAttachment | None = None
    for side in order:
        cand = _wide_tab_attachment(
            body, side, hole_diameter_mm=hole_diameter_mm, wall_mm=wall_mm
        )
        if cand is None:
            continue
        if prefer == side:
            cand.score += 4.0
        if best is None or cand.score > best.score:
            best = cand

    if best is None:
        # Forced top wide tab
        minx, _miny, maxx, maxy = body.bounds
        hole_r = hole_diameter_mm / 2.0
        boss_r = hole_r + wall_mm + 0.35
        hx = (minx + maxx) / 2.0
        hy = maxy + boss_r * 0.55
        tab_w = max((maxx - minx) * 0.5, 12.0)
        tab = box(hx - tab_w / 2.0, maxy - boss_r, hx + tab_w / 2.0, hy + boss_r)
        tab = tab.buffer(2.0, join_style=1)
        boss = Point(hx, hy).buffer(boss_r, quad_segs=48)
        merged = _as_polygon(
            unary_union([body, tab, boss]).buffer(1.8, join_style=1).buffer(-1.8, join_style=1)
        )
        merged = Polygon(merged.exterior)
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
            reason="top:fallback wide filleted tab",
        )

    return best
