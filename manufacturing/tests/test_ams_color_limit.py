"""AMS hard limit: 4 total filament colors including base/border/text."""

from __future__ import annotations

from pathlib import Path

import pytest

from keychain_manufacturing.config import AMS_MAX_FILAMENT_COLORS, assign_extruders
from keychain_manufacturing.models import JobConfig, TextSpec
from keychain_manufacturing.runner import run_job
from keychain_worker.payload import build_job_dict


def test_ams_max_constant_is_four():
    assert AMS_MAX_FILAMENT_COLORS == 4


def test_assign_extruders_rejects_more_than_four():
    with pytest.raises(ValueError, match="AMS hard limit"):
        assign_extruders(
            ["#111111", "#222222", "#333333", "#444444", "#555555"],
            max_slots=4,
        )


def test_jobconfig_clamps_max_colors_above_four():
    cfg = JobConfig.from_dict(
        {
            "job_id": "clamp-colors",
            "max_colors": 16,
            "dimensions": {"width_mm": 40, "height_mm": 40, "thickness_mm": 4},
            "colors": [
                {"hex": "#F5F5F0", "extruder": 1},
                {"hex": "#1A1A1A", "extruder": 2},
                {"hex": "#C62828", "extruder": 3},
                {"hex": "#1565C0", "extruder": 4},
                {"hex": "#F9A825", "extruder": 5},
            ],
        }
    )
    assert cfg.max_colors == 4
    assert len(cfg.colors) == 4


def test_payload_palette_capped_at_four_and_text_reuses_palette():
    job = build_job_dict(
        job_id="ams-4",
        order_id=None,
        artwork_path="/tmp/art.png",
        configuration={
            "shape": "silhouette",
            "size": {"widthMm": 40, "heightMm": 40, "thicknessMm": 4},
            "holePlacement": "top_left",
            "holeDiameterMm": 5,
            "borderMm": 3,
            "palette": [
                {"hex": "#F5F5F0", "filamentName": "White"},
                {"hex": "#1A1A1A", "filamentName": "Black"},
                {"hex": "#C62828", "filamentName": "Red"},
                {"hex": "#1565C0", "filamentName": "Blue"},
                {"hex": "#F9A825", "filamentName": "Yellow"},  # must drop
            ],
            "text": "MAX",
            "maxColors": 4,
        },
    )
    assert job["max_colors"] == 4
    assert len(job["colors"]) == 4
    assert job["text"]["color_hex"] in {c["hex"] for c in job["colors"]}
    assert job["ring_x_bias"] < 0
    assert job["hole"]["diameter_mm"] == 5.0
    assert job["dimensions"]["thickness_mm"] == 4.0
    assert job["tolerances"]["min_wall_mm"] == 3.0


def test_export_unique_colors_at_most_four(tmp_path: Path, simple_logo: Path):
    """End-to-end: exported parts never exceed 4 distinct filament hexes."""
    out = tmp_path / "ams4"
    out.mkdir()
    cfg = JobConfig.from_dict(
        {
            "job_id": "ams4-export",
            "artwork_path": str(simple_logo),
            "shape": "silhouette",
            "dimensions": {"width_mm": 40, "height_mm": 40, "thickness_mm": 4},
            "max_colors": 4,
            "silhouette_border_mm": 3.0,
            "hole": {"diameter_mm": 5.0, "auto": True},
            "tolerances": {"min_wall_mm": 3.0, "min_hole_diameter_mm": 5.0},
            "text": {
                "content": "MAX",
                "font_size_mm": 4.0,
                "height_mm": 0.6,
                "color_hex": "#FF00FF",  # not in palette — must remap
            },
            "base_color_hex": "#F5F5F0",
            "colors": [
                {"hex": "#F5F5F0", "name": "White", "extruder": 1},
                {"hex": "#C62828", "name": "Red", "extruder": 2},
                {"hex": "#1565C0", "name": "Blue", "extruder": 3},
            ],
        }
    )
    # Force text onto a wild hex that must be remapped inside generate_model
    cfg.text = TextSpec(content="MAX", color_hex="#FF00FF")
    result = run_job(cfg, out)
    status = result["status"]
    assert status in {
        "Validated",
        "Needs Review",
        "Ready for Manual Approval",
        "Failed",
    }
    report = result["validation_report"]
    assert report["color_count"] <= AMS_MAX_FILAMENT_COLORS
    # Sample multi-color 3MF for owner review / docs
    samples = Path(__file__).resolve().parent / "fixtures" / "samples"
    samples.mkdir(parents=True, exist_ok=True)
    for name, src in (result.get("files") or {}).items():
        if isinstance(src, str) and src.endswith(".3mf"):
            dest = samples / "ams4-converted-keychain.3mf"
            dest.write_bytes(Path(src).read_bytes())
            break
