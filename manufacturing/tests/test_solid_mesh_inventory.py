"""Verify per-color solids exist with raised Z (not texture-only)."""

from __future__ import annotations

from pathlib import Path

import pytest

from keychain_geometry.contour import build_contoured_plate
from keychain_geometry.solids import build_solid_model
from keychain_geometry.vectorize import exterior_union, vectorize_artwork

LOGOS = Path(__file__).parent / "fixtures" / "logos"


@pytest.mark.parametrize(
    "name,min_parts",
    [
        ("exxonmobil-style.png", 3),
        ("marathon-style.png", 3),
        ("baymont-style.png", 2),
    ],
)
def test_assembled_meshes_have_distinct_raised_colors(name: str, min_parts: int):
    result = vectorize_artwork(LOGOS / name, max_colors=4, target_width_mm=40)
    px = result.width_px / 40.0
    union = exterior_union(result.colors)
    assert union is not None
    cx = (union.bounds[0] + union.bounds[2]) / 2
    cy = (union.bounds[1] + union.bounds[3]) / 2
    contour = build_contoured_plate(result.colors, border_mm=1.0, px_per_mm=px)
    model = build_solid_model(
        result.colors,
        contour,
        px_per_mm=px,
        pixel_bounds_center=(cx, cy),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole={"x_mm": 0.0, "y_mm": contour.plate.bounds[3] - 3.5, "diameter_mm": 5.0},
    )
    assert len(model.parts) >= min_parts
    base = next(p for p in model.parts if p.role == "base")
    assert base.mesh.bounds[0, 2] == pytest.approx(0.0, abs=1e-6)
    assert base.mesh.bounds[1, 2] == pytest.approx(3.0, abs=1e-3)
    arts = [p for p in model.parts if p.role == "artwork"]
    assert arts, "expected raised artwork meshes"
    for art in arts:
        assert art.mesh.bounds[0, 2] == pytest.approx(3.0, abs=1e-3)
        assert art.mesh.bounds[1, 2] == pytest.approx(3.6, abs=1e-3)
        # Art may share filament with B/W backing (AMS slot reuse)
        assert abs(art.mesh.volume) > 1.0
    assert base.hex.upper() in ("#000000", "#FFFFFF") or any(
        art.hex.upper() == base.hex.upper() for art in arts
    )


def test_exxon_red_exterior_has_no_origin_spike():
    result = vectorize_artwork(LOGOS / "exxonmobil-style.png", max_colors=4)
    red = next(c for c in result.colors if c.hex == "#C62828")
    poly = red.polygons[0]
    coords = list(poly.exterior.coords)
    # No edge should plunge toward image origin as a wedge chord across the disk
    cx, cy = poly.centroid.x, poly.centroid.y
    for i in range(1, len(coords)):
        a, b = coords[i - 1], coords[i]
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        # Long edges that pass near centroid are suspicious wedges
        length = ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5
        dist_c = ((mid[0] - cx) ** 2 + (mid[1] - cy) ** 2) ** 0.5
        if length > 40:
            assert dist_c > 30, f"suspicious long edge near center: {a}→{b}"
