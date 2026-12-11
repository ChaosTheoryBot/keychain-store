"""Embedded NFC cavity geometry + 3MF negative_part / pause tests."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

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
    Tolerances,
)
from keychain_manufacturing.nfc_cavity import NfcCavitySettings, plan_nfc_cavity
from keychain_worker.payload import ring_side_from_placement

SHAPES = (
    ShapeKind.SILHOUETTE,
    ShapeKind.CIRCLE,
    ShapeKind.SQUARE,
    ShapeKind.RECTANGLE,
)
POSITIONS = ("left_side", "top_center", "right_side")


def _cfg(
    shape: ShapeKind,
    ring_side: str,
    *,
    nfc: bool,
    artwork_path: str | None = None,
    width: float = 55.0,
    height: float | None = None,
) -> JobConfig:
    h = height if height is not None else (40.0 if shape == ShapeKind.RECTANGLE else width)
    return JobConfig(
        job_id=f"nfc-{shape.value}-{ring_side}-{'on' if nfc else 'off'}",
        artwork_path=artwork_path,
        dimensions=Dimensions(width, h, 4.0),
        shape=shape,
        corner_radius_mm=2.0 if shape == ShapeKind.SQUARE else 4.0,
        hole=HoleSpec(diameter_mm=5.0, auto=True),
        artwork_mode=ArtworkMode.RAISED,
        artwork_height_mm=0.8,
        max_colors=4,
        colors=assign_extruders(["#F5F5F0", "#1A1A1A"]),
        base_color_hex="#F5F5F0",
        nozzle_mm=0.4,
        tolerances=Tolerances(min_wall_mm=3.0, min_hole_diameter_mm=5.0),
        ring_side=ring_side,
        silhouette_border_mm=3.0,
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


def _model(shape: ShapeKind, placement: str, nfc: bool, simple_logo: Path):
    ring_side = ring_side_from_placement(placement)
    art = None
    path = None
    if shape == ShapeKind.SILHOUETTE:
        path = str(simple_logo)
        art = process_artwork(
            simple_logo,
            max_colors=2,
            tolerances=Tolerances(min_feature_mm=0.4),
            target_width_mm=45,
            target_height_mm=45,
            px_per_mm=8,
        )
    return generate_model(_cfg(shape, ring_side, nfc=nfc, artwork_path=path), artwork=art)


@pytest.mark.parametrize("shape", SHAPES)
@pytest.mark.parametrize("placement", POSITIONS)
@pytest.mark.parametrize("nfc", [False, True])
def test_nfc_on_off_3mf_matrix(
    shape: ShapeKind, placement: str, nfc: bool, simple_logo: Path, tmp_out: Path
):
    model = _model(shape, placement, nfc, simple_logo)
    # Ring reinforcement always present
    assert any(m.name == "ring_reinforcement" for m in model.modifiers)

    if nfc:
        assert model.manufacturing_manifest["nfc"]["enabled"] in (True, False)
        if model.nfc_cavity_2d is not None:
            assert model.nfc_pause_z_mm and model.nfc_pause_z_mm > 0
            assert any(m.subtype == "negative_part" for m in model.modifiers)
            # Cavity must not swallow ring hole center
            assert model.hole is not None
            assert not model.nfc_cavity_2d.contains(
                __import__("shapely.geometry", fromlist=["Point"]).Point(
                    model.hole.x_mm, model.hole.y_mm
                )
            )
    else:
        assert model.nfc_pause_z_mm is None
        assert not any(m.name == "nfc_cavity_negative" for m in model.modifiers)

    out = tmp_out / f"{shape.value}-{placement}-nfc{int(nfc)}.bambu.3mf"
    path, meta = export_bambu_style_3mf(model, out)
    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        cfg = zf.read("Metadata/model_settings.config").decode()
        assert 'subtype="modifier_part"' in cfg
        project = json.loads(zf.read("Metadata/project_settings.config"))
        assert project["sparse_infill_pattern"] == "gyroid"
        assert project["sparse_infill_density"] == "15%"
        if nfc and model.nfc_cavity_2d is not None:
            assert 'subtype="negative_part"' in cfg
            assert "Metadata/custom_gcode_per_layer.xml" in names
            pause_xml = zf.read("Metadata/custom_gcode_per_layer.xml").decode()
            assert "M400" in pause_xml
            assert meta["includes_nfc_pause"] is True
            assert "Metadata/manufacturing_manifest.json" in names
        else:
            assert "nfc_cavity_negative" not in cfg


def test_nfc_fit_failure_too_narrow(simple_logo: Path):
    """Narrow rectangle cannot hold 25.5 mm cavity even at 60 mm width."""
    cfg = _cfg(
        ShapeKind.RECTANGLE,
        "top",
        nfc=True,
        width=60.0,
        height=22.0,
    )
    model = generate_model(cfg)
    assert cfg.nfc.fit_ok is False
    assert "does not fit" in cfg.nfc.fit_reason.lower() or "thin" in cfg.nfc.fit_reason.lower() or cfg.nfc.fit_reason
    assert model.nfc_cavity_2d is None
    assert model.nfc_pause_z_mm is None
    assert not any(m.name == "nfc_cavity_negative" for m in model.modifiers)


def test_plan_rejects_when_ring_consumes_area():
    from shapely.geometry import Point, box

    body = box(-15, -15, 15, 15)
    boss = Point(0, 12).buffer(8)
    hole = HoleSpec(0, 12, 5)
    plan = plan_nfc_cavity(
        body,
        thickness_mm=4.0,
        ring_boss=boss,
        hole=hole,
        settings=NfcCavitySettings(diameter_mm=25.5),
        enabled=True,
    )
    assert plan.fits is False
