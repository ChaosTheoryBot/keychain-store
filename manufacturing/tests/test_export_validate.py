"""Export + validation tests with real meshes."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

import trimesh

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.bambu_3mf import build_model_settings_config
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.export import export_all, export_standard_3mf, export_stls
from keychain_manufacturing.geometry import generate_model
from keychain_manufacturing.models import (
    ArtworkMode,
    Dimensions,
    HoleSpec,
    JobConfig,
    ManufacturingStatus,
    ShapeKind,
    Tolerances,
)
from keychain_manufacturing.validate import config_preflight, validate_model


def _model(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=3,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=28,
        target_height_mm=28,
        px_per_mm=8,
    )
    cfg = JobConfig(
        job_id="exp-1",
        dimensions=Dimensions(40, 40, 3),
        shape=ShapeKind.ROUNDED_RECTANGLE,
        hole=HoleSpec(0, 14, 4),
        artwork_mode=ArtworkMode.RAISED,
        colors=assign_extruders(["#F5F5F0", "#1565C0", "#C62828"]),
        base_color_hex="#F5F5F0",
    )
    return cfg, generate_model(cfg, artwork=art)


def test_stl_export_roundtrip(simple_logo: Path, tmp_out: Path):
    cfg, model = _model(simple_logo)
    paths = export_stls(model, tmp_out / "stl")
    assert paths
    loaded = trimesh.load(paths[0], force="mesh")
    assert len(loaded.faces) > 0


def test_standard_3mf_is_zip(simple_logo: Path, tmp_out: Path):
    _, model = _model(simple_logo)
    path = export_standard_3mf(model, tmp_out / "x.3mf")
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()
        assert "3D/3dmodel.model" in names
        assert "[Content_Types].xml" in names
        xml = zf.read("3D/3dmodel.model").decode("utf-8")
        assert "vertex" in xml
        assert 'unit="millimeter"' in xml


def test_bambu_style_has_model_settings(simple_logo: Path, tmp_out: Path):
    _, model = _model(simple_logo)
    result = export_all(model, tmp_out)
    bambu = Path(result["bambu_style_3mf"])
    with zipfile.ZipFile(bambu) as zf:
        assert "Metadata/model_settings.config" in zf.namelist()
        cfg_xml = zf.read("Metadata/model_settings.config").decode("utf-8")
        assert 'key="extruder"' in cfg_xml
        assert "Metadata/project_settings.config" in zf.namelist()
        project = zf.read("Metadata/project_settings.config").decode("utf-8")
        assert "gyroid" in project
        assert "15%" in project
        notes = zf.read("Metadata/IMPORT_NOTES.txt").decode("utf-8")
        assert "cannot run Bambu Studio" in notes or "Modifier" in notes.lower()
    assert result["bambu_meta"]["bambu_studio_import_verified"] is False
    assert result["bambu_meta"]["includes_full_project_settings"] is True


def test_model_settings_extruder_ids(simple_logo: Path):
    _, model = _model(simple_logo)
    xml = build_model_settings_config(model)
    for part in model.parts:
        assert f'value="{part.extruder}"' in xml


def test_validation_never_print_ready(simple_logo: Path):
    cfg, model = _model(simple_logo)
    report = validate_model(model, cfg)
    assert report.print_ready is False
    assert report.bambu_project_verified is False
    assert report.status in {
        ManufacturingStatus.READY_FOR_MANUAL_APPROVAL,
        ManufacturingStatus.VALIDATED,
        ManufacturingStatus.NEEDS_REVIEW,
        ManufacturingStatus.FAILED,
    }
    d = report.to_dict()
    assert d["print_ready"] is False
    assert "disclaimer" in d


def test_bad_hole_fails_preflight():
    cfg = JobConfig(
        job_id="bad",
        dimensions=Dimensions(40, 40, 3),
        shape=ShapeKind.ROUNDED_RECTANGLE,
        hole=HoleSpec(0, 25, 10, auto=False),  # too close / large
    )
    errs = config_preflight(cfg)
    assert errs


def test_materials_json(simple_logo: Path, tmp_out: Path):
    _, model = _model(simple_logo)
    result = export_all(model, tmp_out)
    data = json.loads(Path(result["materials_json"]).read_text())
    assert isinstance(data, list)
    assert data[0]["extruder"] >= 1
