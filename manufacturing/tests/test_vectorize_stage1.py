"""Stage 1: segmentation + vectorization acceptance tests."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from keychain_geometry.contour import build_contoured_plate
from keychain_geometry.solids import build_solid_model
from keychain_geometry.vectorize import exterior_union, vectorize_artwork
from keychain_image_prep.pipeline import remove_solid_background

LOGOS = Path(__file__).parent / "fixtures" / "logos"


@pytest.fixture(params=["exxonmobil-style.png", "marathon-style.png", "baymont-style.png"])
def brand_logo(request) -> Path:
    return LOGOS / request.param


def test_navy_plate_not_kept_as_opaque_majority():
    img = Image.open(LOGOS / "enerprise-navy-plate.png")
    cleaned = remove_solid_background(img)
    arr = np.array(cleaned)
    # Corner transparent
    assert arr[0, 0, 3] == 0
    # Former navy plate pixel left of E cleared
    assert arr[100, 50, 3] == 0
    # Emblem remains
    assert arr[110, 80, 3] > 128


def test_exact_palette_keeps_small_fourth_color():
    """Flat logos with ≤4 opaque RGBs must not lose a small accent to quantize."""
    img = Image.new("RGBA", (80, 80), (0, 0, 0, 0))
    px = img.load()
    assert px is not None
    # Large swoosh-like region
    for y in range(10, 70):
        for x in range(10, 50):
            px[x, y] = (46, 171, 222, 255)
    # Medium roof
    for y in range(10, 40):
        for x in range(50, 70):
            px[x, y] = (35, 89, 148, 255)
    # Small yellow panes (easy for FASTOCTREE to drop)
    for y in range(45, 55):
        for x in range(55, 65):
            px[x, y] = (227, 207, 46, 255)
    # Thin black
    for y in range(60, 70):
        for x in range(55, 70):
            px[x, y] = (0, 0, 0, 255)
    result = vectorize_artwork(img, max_colors=4, bg_mode="auto", target_width_mm=40)
    hexs = {c.hex.upper() for c in result.colors}
    assert "#E3CF2E" in hexs
    assert any("palette_exact" in w for w in result.warnings)


def test_vectorize_brand_logos_produce_colors(brand_logo: Path):
    result = vectorize_artwork(brand_logo, max_colors=4, bg_mode="auto", target_width_mm=40)
    assert result.color_count >= 1
    assert result.color_count <= 4
    assert result.svg
    union = exterior_union(result.colors)
    assert union is not None and union.area > 100
    # Opaque area should be less than full frame (bg not silhouette)
    opaque = int((result.quantized_rgba[:, :, 3] >= 128).sum())
    assert opaque < result.width_px * result.height_px * 0.95


def test_transparent_png_auto_bypasses_aggressive_bg():
    # Marathon fixture is already transparent outside oval
    result = vectorize_artwork(
        LOGOS / "marathon-style.png", max_colors=4, bg_mode="auto"
    )
    assert any("bg_auto_bypass" in w for w in result.warnings) or result.background_removed


def test_svg_preserves_paths():
    result = vectorize_artwork(LOGOS / "simple-mark.svg", max_colors=4, bg_mode="auto")
    assert result.original_preserved is True
    assert result.color_count >= 1
    assert all(c.source == "svg" for c in result.colors)


def test_preserve_mode_keeps_white_plate_pixels():
    # White banner on exxon — preserve should not wipe light regions via rembg
    result = vectorize_artwork(
        LOGOS / "exxonmobil-style.png", max_colors=4, bg_mode="preserve"
    )
    assert result.background_removed is False
    assert result.rembg_used is False


def test_contour_not_convex_hull_and_has_border(brand_logo: Path):
    result = vectorize_artwork(brand_logo, max_colors=4, target_width_mm=40)
    px_per_mm = result.width_px / 40.0
    contour = build_contoured_plate(
        result.colors, border_mm=1.0, px_per_mm=px_per_mm
    )
    assert contour.border_mm == 1.0
    assert contour.plate.area > 0
    # Plate should not be a huge rectangle filling a square hull of the frame
    minx, miny, maxx, maxy = contour.plate.bounds
    bbox_area = (maxx - minx) * (maxy - miny)
    assert contour.plate.area / max(bbox_area, 1e-6) > 0.35  # somewhat filled
    # Not enormously larger than artwork union in mm
    assert (maxx - minx) < 55
    assert (maxy - miny) < 55


def test_solids_have_base_and_optional_art(brand_logo: Path):
    result = vectorize_artwork(brand_logo, max_colors=4, target_width_mm=40)
    px_per_mm = result.width_px / 40.0
    union = exterior_union(result.colors)
    assert union is not None
    minx, miny, maxx, maxy = union.bounds
    cx, cy = (minx + maxx) / 2.0, (miny + maxy) / 2.0
    contour = build_contoured_plate(result.colors, border_mm=1.0, px_per_mm=px_per_mm)
    # Place hole near top of plate
    _minx, _miny, _maxx, maxy_mm = contour.plate.bounds
    model = build_solid_model(
        result.colors,
        contour,
        px_per_mm=px_per_mm,
        pixel_bounds_center=(cx, cy),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole={"x_mm": 0.0, "y_mm": maxy_mm - 3.5, "diameter_mm": 5.0},
    )
    assert any(p.role == "base" for p in model.parts)
    assert model.thickness_mm == 3.0
    # At least one mesh with faces
    assert all(len(p.mesh.faces) > 0 for p in model.parts)
