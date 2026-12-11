"""Backing-plate redesign: bridges, solid counters, closing, B/W backing."""

from __future__ import annotations

from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union

from keychain_geometry.backing_color import choose_backing_color, limit_art_colors
from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.plate import PlateParams, build_backing_plate
from keychain_geometry.ring import attach_ring
from keychain_geometry.solids import build_solid_model
from keychain_geometry.vectorize import ColorPath


def _rect_color(hex_color: str, minx, miny, maxx, maxy) -> ColorPath:
    return ColorPath(hex=hex_color, polygons=[box(minx, miny, maxx, maxy)], source="test")


def test_min_bridge_width_at_least_5mm():
    # Two islands 3 mm apart in mm space (px_per_mm=1)
    c = [
        _rect_color("#112233", 0, 0, 20, 10),
        _rect_color("#445566", 0, 13, 20, 23),  # 3 mm gap
    ]
    result = build_backing_plate(c, px_per_mm=1.0, params=PlateParams(min_bridge_width_mm=5.0))
    plate = result.plate
    minx, miny, maxx, maxy = plate.bounds
    widths = []
    for y in [miny + (maxy - miny) * t for t in (0.35, 0.45, 0.5, 0.55, 0.65)]:
        inter = plate.intersection(LineString([(minx - 1, y), (maxx + 1, y)]))
        if not inter.is_empty:
            widths.append(float(inter.length))
    assert widths, "expected chords through plate"
    assert max(widths) >= 5.0
    mid_y = (miny + maxy) / 2.0
    mid = plate.intersection(LineString([(minx - 1, mid_y), (maxx + 1, mid_y)]))
    assert float(mid.length) + 1e-3 >= 5.0


def test_plate_has_no_letter_counter_holes():
    outer = box(0, 0, 30, 30)
    hole = box(10, 10, 20, 20)
    letter = outer.difference(hole)
    colors = [ColorPath(hex="#000000", polygons=[letter], source="test")]
    result = build_backing_plate(colors, px_per_mm=1.0)
    assert len(list(result.plate.interiors)) == 0
    assert result.plate.contains(Point(0, 0))
    assert result.plate.area > (30 * 30 - 10 * 10) / 1.0


def test_morphological_closing_merges_nearby_regions():
    left = box(0, 0, 10, 8)
    right = box(12, 0, 22, 8)  # 2 mm gap; closing_radius 2.5 fills it
    colors = [
        ColorPath(hex="#111111", polygons=[left], source="test"),
        ColorPath(hex="#222222", polygons=[right], source="test"),
    ]
    result = build_backing_plate(
        colors,
        px_per_mm=1.0,
        params=PlateParams(closing_radius_mm=2.5, border_mm=1.5, min_bridge_width_mm=5.0),
    )
    assert result.plate.geom_type == "Polygon"
    raw = unary_union([left, right])
    assert result.plate.area > raw.area / (1.0**2)


def test_distant_regions_use_stadium_not_slab():
    """Far islands get a 5 mm bridge — plate must not fill the whole gap as a block."""
    top = box(0, 20, 16, 32)
    bottom = box(0, 0, 30, 8)  # ~12 mm gap > closing cluster
    colors = [
        ColorPath(hex="#000000", polygons=[top], source="test"),
        ColorPath(hex="#111111", polygons=[bottom], source="test"),
    ]
    result = build_backing_plate(
        colors,
        px_per_mm=1.0,
        params=PlateParams(closing_radius_mm=2.5, border_mm=1.5, min_bridge_width_mm=5.0),
    )
    plate = result.plate
    # Mid-gap chord should be bridge-width-ish, not the full 30 mm slab
    minx, miny, maxx, maxy = plate.bounds
    mid_y = (miny + maxy) / 2.0
    mid = plate.intersection(LineString([(minx - 1, mid_y), (maxx + 1, mid_y)]))
    w = float(mid.length)
    assert w + 1e-3 >= 5.0
    assert w < 18.0  # not a filled rectangular slab across both islands


def test_backing_color_dark_art_gets_white():
    colors = [
        _rect_color("#0A0A0A", 0, 0, 40, 20),
        _rect_color("#1A1A1A", 5, 5, 15, 15),
    ]
    choice = choose_backing_color(colors, max_filaments=4)
    assert choice.hex == "#FFFFFF"
    assert choice.source in ("auto_dark_art", "auto_contrast")
    assert choice.art_max_colors == 3


def test_backing_color_light_art_gets_black():
    colors = [
        _rect_color("#F5F5F5", 0, 0, 40, 20),
        _rect_color("#EEEEEE", 5, 5, 15, 15),
    ]
    choice = choose_backing_color(colors, max_filaments=4)
    assert choice.hex == "#000000"
    assert choice.source in ("auto_light_art", "auto_contrast")


def test_backing_override_and_quantize_warning():
    colors = [
        _rect_color("#C62828", 0, 0, 30, 20),
        _rect_color("#1565C0", 5, 5, 15, 12),
        _rect_color("#F9A825", 16, 5, 25, 12),
        _rect_color("#2E7D32", 8, 14, 22, 18),
    ]
    choice = choose_backing_color(colors, max_filaments=4, override_hex="#FFFFFF")
    assert choice.hex == "#FFFFFF"
    assert choice.source == "override"
    assert choice.art_max_colors == 3
    assert any("approval" in w or "quantize" in w for w in choice.warnings)
    kept, drops = limit_art_colors(colors, choice.art_max_colors)
    assert len(kept) == 3
    assert len(drops) == 1


def test_backing_never_hides_dark_text_with_black_plate():
    """Baymont-like: black text + accents → white plate, quantize if needed."""
    colors = [
        _rect_color("#000000", 0, 0, 40, 12),  # text — large
        _rect_color("#2EABDE", 5, 14, 35, 22),
        _rect_color("#235994", 8, 23, 30, 28),
        _rect_color("#E3CF2E", 12, 16, 18, 20),
    ]
    choice = choose_backing_color(colors, max_filaments=4)
    assert choice.hex == "#FFFFFF"
    assert choice.shared_with_art is False
    assert choice.art_max_colors == 3
    assert any("approval_required" in w or "quantize" in w for w in choice.warnings)
    kept, drops = limit_art_colors(colors, choice.art_max_colors)
    assert all(c.hex.upper() != "#FFFFFF" for c in kept)
    assert any(c.hex.upper() == "#000000" for c in kept)  # text kept (largest)


def test_artwork_not_same_filament_as_plate_beneath():
    colors = [
        _rect_color("#000000", 0, 0, 40, 12),
        _rect_color("#2EABDE", 5, 14, 35, 22),
        _rect_color("#235994", 8, 23, 30, 28),
        _rect_color("#E3CF2E", 12, 16, 18, 20),
    ]
    contour = build_contoured_plate(colors, border_mm=1.5, px_per_mm=1.0)
    model = build_solid_model(
        colors,
        contour,
        px_per_mm=1.0,
        pixel_bounds_center=(20.0, 16.0),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        max_filaments=4,
    )
    base = next(p for p in model.parts if p.role == "base")
    assert base.hex == "#FFFFFF"
    arts = [p for p in model.parts if p.role == "artwork"]
    assert arts
    for art in arts:
        assert art.hex.upper() != base.hex.upper()
    # Black text must remain as raised art
    assert any(a.hex.upper() == "#000000" for a in arts)


def test_solids_only_hole_is_ring_not_counters():
    outer = box(0, 0, 40, 30)
    hole = box(12, 8, 28, 22)
    letter = outer.difference(hole)
    colors = [ColorPath(hex="#102A56", polygons=[letter], source="test")]
    contour = build_contoured_plate(colors, border_mm=1.5, px_per_mm=1.0)
    att = attach_ring(contour.plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="top")
    contour = ContourResult(
        plate=att.plate,
        border_mm=contour.border_mm,
        bridged=contour.bridged,
        component_count=contour.component_count,
    )
    model = build_solid_model(
        colors,
        contour,
        px_per_mm=1.0,
        pixel_bounds_center=(20.0, 15.0),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole={
            "x_mm": att.hole_x_mm,
            "y_mm": att.hole_y_mm,
            "diameter_mm": 5.0,
        },
    )
    base = next(p for p in model.parts if p.role == "base")
    assert base.hex in ("#000000", "#FFFFFF")
    assert len(list(att.plate.interiors)) == 0
    annular_approx = (40 * 30 - 16 * 14) * 3.0
    assert abs(base.mesh.volume) > annular_approx * 0.9


def test_ring_has_compact_integrated_neck():
    plate = box(-22, -12, 22, 10).buffer(1.2, join_style=1)
    before = float(plate.area)
    att = attach_ring(plate, hole_diameter_mm=5.0, wall_mm=2.5, prefer="top")
    pt = Point(att.hole_x_mm, att.hole_y_mm)
    assert att.plate.contains(pt)
    dist = att.plate.exterior.distance(pt)
    assert dist + 1e-3 >= 5.0
    y = plate.bounds[3] - 0.5
    neck = att.plate.intersection(LineString([(-40, y), (40, y)]))
    assert float(neck.length) >= 5.0
    # Compact: ring must not balloon the plate into a huge slab
    growth = float(att.plate.area - before)
    assert growth < 120.0
    assert att.hole_y_mm <= plate.bounds[3] + 6.0
