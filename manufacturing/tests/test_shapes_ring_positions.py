"""Owner matrix: 4 shapes × 3 ring positions — geometry QC."""

from __future__ import annotations

from pathlib import Path

import pytest
from shapely.geometry import Point

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.geometry import generate_model
from keychain_manufacturing.models import (
    ArtworkMode,
    Dimensions,
    HoleSpec,
    JobConfig,
    ShapeKind,
    Tolerances,
)
from keychain_worker.payload import (
    build_job_dict,
    normalize_hole_placement,
    ring_side_from_placement,
    shape_to_engine,
)

SHAPES = (
    ShapeKind.SILHOUETTE,
    ShapeKind.CIRCLE,
    ShapeKind.SQUARE,
    ShapeKind.RECTANGLE,
)
POSITIONS = ("left_side", "top_center", "right_side")
MAX_BOUND = 60.0
HOLE_D = 5.0
MIN_WALL = 3.0


def _cfg(shape: ShapeKind, ring_side: str, artwork_path: str | None = None) -> JobConfig:
    w, h = (48.0, 36.0) if shape == ShapeKind.RECTANGLE else (48.0, 48.0)
    return JobConfig(
        job_id=f"shape-{shape.value}-{ring_side}",
        artwork_path=artwork_path,
        dimensions=Dimensions(w, h, 4.0),
        shape=shape,
        corner_radius_mm=2.0
        if shape in (ShapeKind.SQUARE, ShapeKind.RECTANGLE)
        else 4.0,
        hole=HoleSpec(diameter_mm=HOLE_D, auto=True),
        artwork_mode=ArtworkMode.RAISED,
        artwork_height_mm=0.8,
        max_colors=4,
        colors=assign_extruders(["#F5F5F0", "#1A1A1A"]),
        base_color_hex="#F5F5F0",
        nozzle_mm=0.4,
        tolerances=Tolerances(min_wall_mm=MIN_WALL, min_hole_diameter_mm=HOLE_D),
        ring_side=ring_side,
        ring_x_bias={"left": -0.55, "right": 0.55}.get(ring_side, 0.0),
        nameplate=False,
        silhouette_border_mm=3.0,
    )


@pytest.mark.parametrize("shape", SHAPES)
@pytest.mark.parametrize("placement", POSITIONS)
def test_shape_x_position_watertight_connected_bounds(
    shape: ShapeKind,
    placement: str,
    simple_logo: Path,
):
    ring_side = ring_side_from_placement(placement)
    art = None
    artwork_path = None
    if shape == ShapeKind.SILHOUETTE:
        artwork_path = str(simple_logo)
        art = process_artwork(
            simple_logo,
            max_colors=2,
            tolerances=Tolerances(min_feature_mm=0.4),
            target_width_mm=40,
            target_height_mm=40,
            px_per_mm=8,
        )
    cfg = _cfg(shape, ring_side, artwork_path=artwork_path)
    model = generate_model(cfg, artwork=art)

    base = next(p for p in model.parts if p.name == "base")
    assert len(base.mesh.faces) > 0
    assert base.mesh.is_watertight
    # Single connected component (no leftover prior attachment)
    assert len(base.mesh.split(only_watertight=False)) == 1

    assert model.hole is not None
    assert abs(model.hole.diameter_mm - HOLE_D) < 1e-6
    assert model.body_2d is not None

    hole_pt = Point(model.hole.x_mm, model.hole.y_mm)
    hole_poly = hole_pt.buffer(HOLE_D / 2.0, quad_segs=32)
    # Hole fully inside body with ≥3 mm wall
    assert model.body_2d.contains(hole_pt)
    dist = model.body_2d.exterior.distance(hole_pt)
    for interior in model.body_2d.interiors:
        from shapely.geometry import LineString

        dist = min(dist, LineString(interior.coords).distance(hole_pt))
    assert dist + 1e-3 >= HOLE_D / 2.0 + MIN_WALL
    assert model.body_2d.contains(hole_poly) or dist + 1e-3 >= HOLE_D / 2.0 + MIN_WALL

    minx, miny, maxx, maxy = model.body_2d.bounds
    assert maxx - minx <= MAX_BOUND + 1e-3
    assert maxy - miny <= MAX_BOUND + 1e-3
    if model.body_bounds:
        bx0, by0, bz0, bx1, by1, bz1 = model.body_bounds
        assert abs(bx1 - bx0) <= MAX_BOUND + 1.5
        assert abs(by1 - by0) <= MAX_BOUND + 1.5


def test_square_and_rectangle_have_slight_corner_radius():
    """Owner: square/rectangle plaques use slight rounding, not sharp box corners."""
    from keychain_manufacturing.geometry import build_plaque_outline

    for shape in (ShapeKind.SQUARE, ShapeKind.RECTANGLE):
        cfg = _cfg(shape, "top")
        outline = build_plaque_outline(cfg)
        # Sharp box has exactly 5 coords (closed); rounded has many more
        assert len(outline.exterior.coords) > 8
        # Corner points of the AABB are outside the rounded outline
        minx, miny, maxx, maxy = outline.bounds
        assert not outline.contains(Point(minx, miny))
        assert not outline.contains(Point(maxx, maxy))


def test_payload_default_size_is_50mm_longest_axis():
    job = build_job_dict(
        job_id="j-default-size",
        order_id="o1",
        artwork_path=None,
        configuration={
            "shape": "circle",
            "holePlacement": "top_center",
            "palette": [{"hex": "#F5F5F0"}],
            "text": "",
        },
    )
    assert job["dimensions"]["width_mm"] == 50.0
    assert job["dimensions"]["height_mm"] == 50.0


def test_payload_stores_shape_and_ring_position():
    job = build_job_dict(
        job_id="j1",
        order_id="o1",
        artwork_path=None,
        configuration={
            "shape": "square",
            "holePlacement": "left_side",
            "size": {"widthMm": 50, "heightMm": 50, "thicknessMm": 4},
            "palette": [{"hex": "#F5F5F0", "filamentName": "White"}],
            "text": "",
        },
    )
    assert job["shape"] == "square"
    assert job["hole_placement"] == "left_side"
    assert job["ring_side"] == "left"
    assert job["hole"]["diameter_mm"] == 5.0
    assert job["hole"]["auto"] is True


def test_shape_and_placement_aliases():
    assert shape_to_engine("custom_contour") == "silhouette"
    assert shape_to_engine("square") == "square"
    assert normalize_hole_placement("top_left") == "left_side"
    assert normalize_hole_placement("Right Side") == "right_side"
    assert ring_side_from_placement("top_center") == "top"


def test_changing_position_rebuilds_without_leftover(simple_logo: Path):
    """Same body base, different ring sides — hole moves; no dual bosses."""
    art = process_artwork(
        simple_logo,
        max_colors=2,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=40,
        target_height_mm=40,
        px_per_mm=8,
    )
    holes = []
    for side in ("left", "top", "right"):
        cfg = _cfg(ShapeKind.SILHOUETTE, side, artwork_path=str(simple_logo))
        model = generate_model(cfg, artwork=art)
        assert model.hole is not None
        holes.append((model.hole.x_mm, model.hole.y_mm))
        # Exactly one ring boss region expected in metadata
        assert model.ring_boss_2d is not None
    # Positions should differ across the three sides
    assert holes[0][0] < holes[1][0] < holes[2][0] or (
        holes[0][0] != holes[2][0]
    )


def test_nameplate_payload_wires_personalization_to_job():
    job = build_job_dict(
        job_id="np1",
        order_id="o1",
        artwork_path=None,
        configuration={
            "shape": "custom_contour",
            "holePlacement": "top_center",
            "size": {"widthMm": 50, "heightMm": 50, "thicknessMm": 4},
            "palette": [{"hex": "#DC2626"}, {"hex": "#F5F5F0"}],
            "namePersonalization": {
                "enabled": True,
                "mode": "same",
                "sharedName": "MAX",
                "font": "Outfit",
                "textColorHex": "#111111",
                "nameplateBgHex": "#EEEEEE",
            },
        },
    )
    assert job["nameplate"] is True
    assert job["text"]["content"] == "MAX"
    assert job["text"]["color_hex"] == "#111111"
    assert job["nameplate_bg_hex"] == "#EEEEEE"
    assert job["font"] == "Outfit"


def test_custom_contour_nameplate_is_continuous_solid(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=2,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=40,
        target_height_mm=40,
        px_per_mm=8,
    )
    from keychain_manufacturing.models import TextSpec

    cfg = _cfg(ShapeKind.SILHOUETTE, "top", artwork_path=str(simple_logo))
    cfg.nameplate = True
    cfg.text = TextSpec(content="MAX", font_size_mm=4.0, color_hex="#1A1A1A")
    cfg.auto_fit_text = True
    cfg.nameplate_bg_hex = "#F5F5F0"
    model = generate_model(cfg, artwork=art)
    base = next(p for p in model.parts if p.name == "base")
    assert base.mesh.is_watertight
    assert len(base.mesh.split(only_watertight=False)) == 1
    assert model.body_2d is not None
    minx, miny, maxx, maxy = model.body_2d.bounds
    assert maxx - minx <= MAX_BOUND + 1e-3
    assert maxy - miny <= MAX_BOUND + 1e-3
