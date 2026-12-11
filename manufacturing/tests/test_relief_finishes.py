"""Multi-level relief finishes × shapes × ring × NFC matrix."""

from __future__ import annotations

from pathlib import Path

import pytest

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.export import export_bambu_style_3mf
from keychain_manufacturing.geometry import generate_model
from keychain_manufacturing.models import (
    ArtworkMode,
    Dimensions,
    HoleSpec,
    JobConfig,
    NfcMode,
    NfcSpec,
    ShapeKind,
    TextSpec,
    Tolerances,
)
from keychain_manufacturing.relief import (
    FINISH_RAISE_MM,
    FinishKind,
    build_relief_plan,
    normalize_finish,
    quantize_height_mm,
)
from keychain_worker.payload import build_job_dict, ring_side_from_placement

SHAPES = (
    ShapeKind.SILHOUETTE,
    ShapeKind.CIRCLE,
    ShapeKind.SQUARE,
    ShapeKind.RECTANGLE,
)
POSITIONS = ("left_side", "top_center", "right_side")
FINISHES = ("flat", "embossed", "deep_embossed")
LAYER_H = 0.16


def _cfg(
    shape: ShapeKind,
    ring_side: str,
    finish: str,
    *,
    nfc: bool = False,
    artwork_path: str | None = None,
    region_overrides: dict[str, bool] | None = None,
    name: str | None = None,
) -> JobConfig:
    w, h = (55.0, 40.0) if shape == ShapeKind.RECTANGLE else (55.0, 55.0)
    raise_mm = FINISH_RAISE_MM[normalize_finish(finish)]
    return JobConfig(
        job_id=f"relief-{finish}-{shape.value}-{ring_side}-{'nfc' if nfc else 'plain'}",
        artwork_path=artwork_path,
        dimensions=Dimensions(w, h, 4.0),
        shape=shape,
        corner_radius_mm=2.0 if shape == ShapeKind.SQUARE else 4.0,
        hole=HoleSpec(diameter_mm=5.0, auto=True),
        artwork_mode=ArtworkMode.RAISED,
        artwork_height_mm=raise_mm if raise_mm > 0 else 0.0,
        finish=finish,
        region_overrides=region_overrides or {},
        max_colors=4,
        colors=assign_extruders(["#F5F5F0", "#1A1A1A", "#C62828"]),
        base_color_hex="#F5F5F0",
        nozzle_mm=0.4,
        tolerances=Tolerances(min_wall_mm=3.0, min_hole_diameter_mm=5.0),
        ring_side=ring_side,
        silhouette_border_mm=3.0,
        text=TextSpec(content=name, font_size_mm=4.0, height_mm=0.6, color_hex="#1A1A1A")
        if name
        else None,
        nfc=NfcSpec(
            enabled=nfc,
            mode=NfcMode.EMBEDDED if nfc else NfcMode.SURFACE,
            diameter_mm=25.5,
            depth_mm=0.5,
            exterior_wall_mm=0.8,
            width_mm=25.5,
            height_mm=25.5,
        ),
    )


def test_normalize_finish_aliases():
    assert normalize_finish("flat") is FinishKind.FLAT
    assert normalize_finish("Embossed") is FinishKind.EMBOSSED
    assert normalize_finish("deep-embossed") is FinishKind.DEEP_EMBOSSED
    assert normalize_finish(None) is FinishKind.EMBOSSED


def test_quantize_heights_to_layer():
    assert quantize_height_mm(0.6, LAYER_H) == pytest.approx(0.64)  # 4 × 0.16
    assert quantize_height_mm(1.0, LAYER_H) == pytest.approx(0.96)  # 6 × 0.16
    assert quantize_height_mm(0.0, LAYER_H) == 0.0


def test_relief_plan_roles_and_overrides(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=3,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=40,
        target_height_mm=40,
        px_per_mm=8,
    )
    plan = build_relief_plan(art, finish="embossed", layer_height_mm=LAYER_H)
    assert plan.raise_mm == pytest.approx(0.64)
    assert any(r.role.value == "background" for r in plan.regions)
    bg = next(r for r in plan.regions if r.role.value == "background")
    assert bg.raised is False
    assert bg.height_mm == 0.0

    # Override background to raised
    ov = {bg.hex.upper(): True}
    plan2 = build_relief_plan(
        art, finish="embossed", layer_height_mm=LAYER_H, region_overrides=ov
    )
    bg2 = next(r for r in plan2.regions if r.hex.upper() == bg.hex.upper())
    assert bg2.raised is True
    assert bg2.height_mm == pytest.approx(0.64)

    flat = build_relief_plan(art, finish="flat", layer_height_mm=LAYER_H)
    assert flat.raise_mm == 0.0
    assert all(not r.raised for r in flat.regions)


@pytest.mark.parametrize("finish", FINISHES)
@pytest.mark.parametrize("shape", SHAPES)
@pytest.mark.parametrize("placement", POSITIONS)
@pytest.mark.parametrize("nfc", [False, True])
def test_finish_x_shape_x_ring_x_nfc(
    finish: str,
    shape: ShapeKind,
    placement: str,
    nfc: bool,
    simple_logo: Path,
    tmp_path: Path,
):
    ring_side = ring_side_from_placement(placement)
    art = None
    path = None
    if shape == ShapeKind.SILHOUETTE:
        path = str(simple_logo)
        art = process_artwork(
            simple_logo,
            max_colors=3,
            tolerances=Tolerances(min_feature_mm=0.4),
            target_width_mm=40,
            target_height_mm=40,
            px_per_mm=8,
        )
    cfg = _cfg(
        shape,
        ring_side,
        finish,
        nfc=nfc,
        artwork_path=path,
        name="Alex" if finish != "flat" else None,
    )
    model = generate_model(cfg, artwork=art)
    assert len(model.parts) >= 1
    for p in model.parts:
        assert len(p.mesh.faces) > 0
    assert model.manufacturing_manifest.get("finish") == finish

    expected_raise = quantize_height_mm(FINISH_RAISE_MM[normalize_finish(finish)], LAYER_H)
    assert model.manufacturing_manifest.get("relief_raise_mm") == pytest.approx(
        expected_raise
    )

    # Bounds stay within 60 mm footprint
    if model.body_bounds:
        xmin, ymin, _, xmax, ymax, zmax = model.body_bounds
        assert xmax - xmin <= 60.5
        assert ymax - ymin <= 60.5
        # Z includes body + optional relief
        assert zmax <= 4.0 + expected_raise + 0.5

    # Ring reinforcement modifier always present
    assert any(m.name == "ring_reinforcement" for m in model.modifiers)

    # NFC cavity / pause preserved when the cavity fits
    if nfc and model.nfc_cavity_2d is not None:
        assert model.nfc_pause_z_mm is not None and model.nfc_pause_z_mm > 0
        assert any(m.subtype == "negative_part" for m in model.modifiers)

    out = tmp_path / f"{cfg.job_id}.3mf"
    path, meta = export_bambu_style_3mf(model, out)
    assert path.is_file() and path.stat().st_size > 500
    assert "gyroid" in str(meta).lower() or meta.get("includes_project_settings", True)


def test_payload_carries_finish_and_overrides():
    job = build_job_dict(
        job_id="pay-finish-1",
        order_id=None,
        artwork_path=None,
        configuration={
            "shape": "circle",
            "holePlacement": "left_side",
            "finish": "deep_embossed",
            "regionOverrides": {"#1A1A1A": False},
            "palette": [
                {"hex": "#F5F5F0"},
                {"hex": "#1A1A1A"},
            ],
            "size": {"widthMm": 50, "heightMm": 50, "thicknessMm": 4},
        },
    )
    assert job["finish"] == "deep_embossed"
    assert job["artwork_height_mm"] == pytest.approx(1.0)
    assert job["region_overrides"].get("#1A1A1A") is False
    assert job["ring_side"] == "left"


def test_payload_flat_zeros_height():
    job = build_job_dict(
        job_id="pay-flat-1",
        order_id=None,
        artwork_path=None,
        configuration={
            "shape": "square",
            "finish": "flat",
            "artworkHeightMm": 0.8,
            "palette": [{"hex": "#F5F5F0"}],
            "size": {"widthMm": 48, "heightMm": 48, "thicknessMm": 4},
        },
    )
    assert job["finish"] == "flat"
    assert job["artwork_height_mm"] == 0.0
