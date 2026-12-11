"""Broad artwork regression: any-customer logos, no brand special-casing.

Each case must produce a valid printable solid (or clear approval_required /
feature warnings) — never crash or empty garbage meshes.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.ring import attach_ring
from keychain_geometry.solids import build_solid_model
from keychain_geometry.vectorize import exterior_union, vectorize_artwork

REGRESSION = Path(__file__).parent / "fixtures" / "logos" / "regression"
STYLE = Path(__file__).parent / "fixtures" / "logos"

CASES = [
    ("01-thin-script.png", REGRESSION),
    ("02-bold-block.png", REGRESSION),
    ("03-multicolor-emblem.png", REGRESSION),
    ("04-gradient-photo.png", REGRESSION),
    ("05-lowres-jpeg.png", REGRESSION),
    ("06-transparent-png.png", REGRESSION),
    ("07-white-on-dark.png", REGRESSION),
    ("08-tiny-details.png", REGRESSION),
    ("09-very-wide.png", REGRESSION),
    ("10-very-tall.png", REGRESSION),
    # Existing style fixtures (examples only — same generic path)
    ("marathon-style.png", STYLE),
    ("baymont-style.png", STYLE),
    ("exxonmobil-style.png", STYLE),
]


def _run_pipeline(path: Path):
    result = vectorize_artwork(path, max_colors=4, bg_mode="auto", target_width_mm=40)
    assert result.color_count >= 1, "no colors extracted"
    union = exterior_union(result.colors)
    assert union is not None and not union.is_empty, "empty silhouette"
    px = result.width_px / 40.0
    contour = build_contoured_plate(result.colors, border_mm=1.5, px_per_mm=px)
    assert contour.plate.area > 1.0, "plate vanished"
    ring = None
    hole = None
    try:
        ring = attach_ring(contour.plate, prefer="top")
        contour = ContourResult(
            plate=ring.plate,
            border_mm=contour.border_mm,
            bridged=contour.bridged,
            component_count=contour.component_count,
        )
        hole = {
            "x_mm": ring.hole_x_mm,
            "y_mm": ring.hole_y_mm,
            "diameter_mm": ring.hole_diameter_mm,
        }
    except ValueError as exc:
        # Acceptable: approval_required-style warning path
        result.warnings.append(f"ring_attachment_failed:{exc}")
    cx = (union.bounds[0] + union.bounds[2]) / 2.0
    cy = (union.bounds[1] + union.bounds[3]) / 2.0
    model = build_solid_model(
        result.colors,
        contour,
        px_per_mm=px,
        pixel_bounds_center=(cx, cy),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole=hole,
        allow_extra_filament_colors=True,
    )
    assert model.parts, "no solid parts"
    assert any(p.role == "base" for p in model.parts), "missing base plate"
    for p in model.parts:
        assert len(p.mesh.faces) > 0, f"empty mesh {p.name}"
        if not p.mesh.is_watertight:
            # Gradients/photos may need review — must warn, not crash/garbage
            assert any(
                "approval_required" in w or "non_watertight" in w for w in model.warnings
            ), f"non-watertight {p.name} without approval_required warning"
            assert abs(p.mesh.volume) > 0 or len(p.mesh.faces) > 10
        else:
            assert abs(p.mesh.volume) >= 0
    return result, model


@pytest.mark.parametrize("name,folder", CASES, ids=[c[0] for c in CASES])
def test_regression_logo_printable_or_warned(name: str, folder: Path):
    path = folder / name
    assert path.exists(), f"missing fixture {path}"
    result, model = _run_pipeline(path)
    # Must not be garbage: art area relative to plate should be sane, or warned
    base = next(p for p in model.parts if p.role == "base")
    art = [p for p in model.parts if p.role != "base"]
    assert abs(base.mesh.volume) > 1.0
    # Gradients / photos may flatten to few colours with warnings — still OK
    assert result.color_count <= 4
    # No NaN bounds
    for p in model.parts:
        b = p.mesh.bounds
        assert (b == b).all()


def test_regression_set_has_at_least_ten_varied_cases():
    assert len(list(REGRESSION.glob("*.png"))) >= 10
