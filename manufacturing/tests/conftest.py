"""Shared fixtures — real images and geometry, no mesh mocks."""

from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image, ImageDraw


@pytest.fixture
def tmp_out(tmp_path: Path) -> Path:
    d = tmp_path / "out"
    d.mkdir()
    return d


@pytest.fixture
def simple_logo(tmp_path: Path) -> Path:
    """Two-color logo: blue circle + red bar, thick features."""
    img = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([40, 40, 160, 160], fill=(21, 101, 192, 255))  # blue
    draw.rectangle([60, 90, 140, 120], fill=(198, 40, 40, 255))  # red bar
    path = tmp_path / "logo.png"
    img.save(path)
    return path


@pytest.fixture
def thin_line_art(tmp_path: Path) -> Path:
    """1px line — should warn on min feature thickness."""
    img = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.line([(10, 50), (90, 50)], fill=(0, 0, 0, 255), width=1)
    path = tmp_path / "thin.png"
    img.save(path)
    return path


@pytest.fixture
def base_job(simple_logo: Path) -> dict:
    return {
        "job_id": "test-job-001",
        "artwork_path": str(simple_logo),
        "dimensions": {"width_mm": 40, "height_mm": 40, "thickness_mm": 4.0},
        "shape": "rounded_rectangle",
        "corner_radius_mm": 4.0,
        "hole": {"x_mm": 0.0, "y_mm": 12.0, "diameter_mm": 5.0, "auto": False},
        "artwork_mode": "raised",
        "artwork_height_mm": 0.8,
        "max_colors": 4,
        "base_color_hex": "#F5F5F0",
        "nozzle_mm": 0.4,
        "nfc": {"enabled": False},
        "tolerances": {"min_wall_mm": 3.0, "min_hole_diameter_mm": 5.0},
    }
