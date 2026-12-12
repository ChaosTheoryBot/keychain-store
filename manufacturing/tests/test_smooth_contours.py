"""Contour smoothing: Chaikin, metrics, manifold plate."""

from __future__ import annotations

from shapely.geometry import box

from keychain_geometry.smooth import (
    SmoothParams,
    SmoothStrength,
    smooth_polygon,
    smooth_plate_polygon,
    smoothness_metrics,
)
from keychain_geometry.vectorize import ColorPath, vectorize_artwork
from pathlib import Path


def test_chaikin_reduces_curvature_variance_on_jagged_box():
    # Stair-stepped ring approximating a circle-ish box
    jagged = [
        (0, 0),
        (1, 0.05),
        (2, -0.04),
        (3, 0.06),
        (4, 0),
        (4.05, 1),
        (3.95, 2),
        (4.02, 3),
        (4, 4),
        (3, 4.04),
        (2, 3.96),
        (1, 4.05),
        (0, 4),
        (-0.04, 3),
        (0.05, 2),
        (-0.03, 1),
        (0, 0),
    ]
    from shapely.geometry import Polygon

    raw = Polygon(jagged)
    sm = smooth_polygon(raw, SmoothParams(strength=SmoothStrength.high, tolerance_mm=2.0))
    m = smoothness_metrics(raw, sm, tolerance=2.0)
    assert m.mean_curvature_var_after <= m.mean_curvature_var_before * 1.05 + 1e-6
    assert sm.is_valid and not sm.is_empty
    assert sm.geom_type == "Polygon"


def test_plate_smooth_stays_solid_and_valid():
    plate = box(-20, -10, 20, 10).buffer(1.0, join_style=1)
    # Add artificial jaggedness via simplify inverse — buffer then simplify lightly
    jagged = plate.simplify(0.01)
    sm = smooth_plate_polygon(
        jagged, SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05)
    )
    assert sm.is_valid
    assert len(list(sm.interiors)) == 0
    assert sm.area > 0


def test_smooth_strength_high_is_default():
    p = SmoothParams()
    assert p.strength == SmoothStrength.high
    assert p.tolerance_mm == 0.05
