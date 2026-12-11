"""Spec §7 ring attachment: wall clearance, no thin-stem lollipop."""

from __future__ import annotations

from shapely.geometry import Point, box

from keychain_geometry.ring import attach_ring


def test_attach_ring_top_has_wall_and_wide_neck():
    # Elongated plate similar to badge + text
    plate = box(-20, -10, 20, 8).buffer(1.0, join_style=1)
    att = attach_ring(plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="top")
    assert att.side == "top"
    assert att.hole_diameter_mm == 5.0
    # Hole center inside plate with ≥ wall clearance
    pt = Point(att.hole_x_mm, att.hole_y_mm)
    assert att.plate.contains(pt)
    dist = att.plate.exterior.distance(pt)
    assert dist + 1e-3 >= 2.5 + 2.5  # hole_r(2.5) + wall(2.5) measured to exterior
    # Boss deeply overlaps original plate (not a remote lollipop)
    overlap = plate.intersection(att.boss)
    assert not overlap.is_empty
    minx, miny, maxx, maxy = overlap.bounds
    assert max(maxx - minx, maxy - miny) >= 2.8


def test_attach_ring_can_choose_left_or_right():
    # Tall thin plate — left/right may score well
    plate = box(-6, -18, 6, 18).buffer(0.8, join_style=1)
    att = attach_ring(plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="left")
    assert att.side in ("left", "top", "right")
    pt = Point(att.hole_x_mm, att.hole_y_mm)
    assert att.plate.contains(pt)
