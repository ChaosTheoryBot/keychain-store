"""Spec §7 ring attachment: wall clearance, compact tab (no slab / lollipop)."""

from __future__ import annotations

from shapely.geometry import LineString, Point, box

from keychain_geometry.ring import attach_ring


def test_attach_ring_top_has_wall_and_compact_tab():
    plate = box(-20, -10, 20, 8).buffer(1.0, join_style=1)
    before = float(plate.area)
    att = attach_ring(plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="top")
    assert att.side == "top"
    assert att.hole_diameter_mm == 5.0
    pt = Point(att.hole_x_mm, att.hole_y_mm)
    assert att.plate.contains(pt)
    dist = att.plate.exterior.distance(pt)
    assert dist + 1e-3 >= 2.5 + 2.5
    # Structural neck at original top edge
    y = plate.bounds[3] - 0.4
    neck = att.plate.intersection(LineString([(-40, y), (40, y)]))
    assert float(neck.length) + 1e-3 >= 5.0
    # Compact growth — not a tall rectangular slab
    assert float(att.plate.area - before) < 130.0
    assert att.hole_y_mm <= plate.bounds[3] + 6.5


def test_attach_ring_can_choose_left_or_right():
    plate = box(-6, -18, 6, 18).buffer(0.8, join_style=1)
    att = attach_ring(plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="left")
    assert att.side in ("left", "top", "right")
    pt = Point(att.hole_x_mm, att.hole_y_mm)
    assert att.plate.contains(pt)
