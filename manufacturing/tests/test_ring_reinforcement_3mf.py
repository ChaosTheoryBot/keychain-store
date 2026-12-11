"""Localized ring reinforcement modifier in Bambu-style 3MF packages."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

import pytest
from shapely.geometry import Point

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.bambu_3mf import (
    build_model_settings_config,
    build_project_settings_config,
)
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.export import export_bambu_style_3mf
from keychain_manufacturing.geometry import generate_model
from keychain_manufacturing.models import (
    ArtworkMode,
    Dimensions,
    HoleSpec,
    JobConfig,
    ShapeKind,
    Tolerances,
)
from keychain_manufacturing.reinforcement import (
    BODY_BOTTOM_SHELL_LAYERS,
    BODY_SPARSE_INFILL_DENSITY,
    BODY_SPARSE_INFILL_PATTERN,
    BODY_TOP_SHELL_LAYERS,
    BODY_WALL_LOOPS,
    RING_MODIFIER_INFILL_DENSITY,
    RING_REINFORCEMENT_PENETRATION_MM,
    build_ring_reinforcement_region,
    reinforcement_covers_attachment,
)
from keychain_worker.payload import ring_side_from_placement

SHAPES = (
    ShapeKind.SILHOUETTE,
    ShapeKind.CIRCLE,
    ShapeKind.SQUARE,
    ShapeKind.RECTANGLE,
)
POSITIONS = ("left_side", "top_center", "right_side")


def _cfg(shape: ShapeKind, ring_side: str, artwork_path: str | None = None) -> JobConfig:
    w, h = (48.0, 36.0) if shape == ShapeKind.RECTANGLE else (48.0, 48.0)
    return JobConfig(
        job_id=f"reinf-{shape.value}-{ring_side}",
        artwork_path=artwork_path,
        dimensions=Dimensions(w, h, 4.0),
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
    )


def _model(shape: ShapeKind, placement: str, simple_logo: Path):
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
    return generate_model(_cfg(shape, ring_side, artwork_path), artwork=art)


@pytest.mark.parametrize("shape", SHAPES)
@pytest.mark.parametrize("placement", POSITIONS)
def test_modifier_region_covers_attachment_plus_3mm(
    shape: ShapeKind, placement: str, simple_logo: Path
):
    model = _model(shape, placement, simple_logo)
    assert model.hole is not None
    assert model.body_2d is not None
    assert model.modifiers, "expected ring_reinforcement modifier mesh"
    assert model.modifiers[0].settings.get("sparse_infill_density") == RING_MODIFIER_INFILL_DENSITY

    region = build_ring_reinforcement_region(
        model.body_2d,
        model.hole,
        model.ring_boss_2d,
        penetration_mm=RING_REINFORCEMENT_PENETRATION_MM,
        min_wall_mm=3.0,
    )
    errs = reinforcement_covers_attachment(
        region,
        model.hole,
        model.ring_boss_2d,
        penetration_mm=RING_REINFORCEMENT_PENETRATION_MM,
        min_wall_mm=3.0,
    )
    assert not errs, errs

    # Hole preserved at 5 mm
    assert abs(model.hole.diameter_mm - 5.0) < 1e-6
    assert model.body_2d.contains(Point(model.hole.x_mm, model.hole.y_mm))


@pytest.mark.parametrize("shape", SHAPES)
@pytest.mark.parametrize("placement", POSITIONS)
def test_3mf_modifier_and_project_settings(
    shape: ShapeKind, placement: str, simple_logo: Path, tmp_out: Path
):
    model = _model(shape, placement, simple_logo)
    printable_before = len(model.parts)
    colors_before = [p.hex.upper() for p in model.parts]

    out = tmp_out / f"{shape.value}-{placement}.bambu.3mf"
    path, meta = export_bambu_style_3mf(model, out, filaments=model.parts and None)
    assert path.exists()
    assert meta["includes_modifier_part"] is True
    assert meta["includes_full_project_settings"] is True
    assert meta["printable_part_count"] == printable_before
    assert meta["bambu_studio_import_verified"] is False

    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        assert "Metadata/model_settings.config" in names
        assert "Metadata/Slic3r_PE_model.config" in names
        assert "Metadata/project_settings.config" in names

        cfg_xml = zf.read("Metadata/model_settings.config").decode("utf-8")
        assert 'subtype="modifier_part"' in cfg_xml
        assert "ring_reinforcement" in cfg_xml
        assert f'sparse_infill_density" value="{RING_MODIFIER_INFILL_DENSITY}"' in cfg_xml or (
            f'key="sparse_infill_density" value="{RING_MODIFIER_INFILL_DENSITY}"' in cfg_xml
        )

        # Parse parts: normal_part count == printable; exactly one modifier_part
        root = ET.fromstring(cfg_xml)
        parts = root.findall(".//part")
        normals = [p for p in parts if p.get("subtype") == "normal_part"]
        modifiers = [p for p in parts if p.get("subtype") == "modifier_part"]
        assert len(normals) == printable_before
        assert len(modifiers) == 1

        pe_xml = zf.read("Metadata/Slic3r_PE_model.config").decode("utf-8")
        assert 'type="modifier_part"' in pe_xml

        project = json.loads(zf.read("Metadata/project_settings.config"))
        assert project["sparse_infill_pattern"] == BODY_SPARSE_INFILL_PATTERN
        assert project["sparse_infill_density"] == BODY_SPARSE_INFILL_DENSITY
        assert str(project["wall_loops"]) == str(BODY_WALL_LOOPS)
        assert str(project["top_shell_layers"]) == str(BODY_TOP_SHELL_LAYERS)
        assert str(project["bottom_shell_layers"]) == str(BODY_BOTTOM_SHELL_LAYERS)

        # Object/resource count: assembly components = normals + modifiers
        # Colors on printable parts unchanged
        assert [p.hex.upper() for p in model.parts] == colors_before

        # Modifier mesh file present; only one build item (assembly)
        model_xml = zf.read("3D/3dmodel.model").decode("utf-8")
        assert model_xml.count("<item ") == 1
        assert 'printable="1"' in model_xml


def test_model_settings_lists_modifier_settings():
    from keychain_manufacturing.models import ColorMesh, ManufacturedModel, ModifierMesh
    import numpy as np
    import trimesh

    mesh = trimesh.creation.box(extents=(10, 10, 4))
    model = ManufacturedModel(
        job_id="m",
        parts=[ColorMesh("base", "#F5F5F0", 1, mesh)],
        modifiers=[
            ModifierMesh(
                name="ring_reinforcement",
                mesh=mesh.copy(),
                settings={"sparse_infill_density": "100%"},
            )
        ],
    )
    xml = build_model_settings_config(model)
    assert 'subtype="modifier_part"' in xml
    assert "100%" in xml
    proj = build_project_settings_config(model)
    assert proj["sparse_infill_pattern"] == "gyroid"
    assert proj["sparse_infill_density"] == "15%"
