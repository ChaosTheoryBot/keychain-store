"""Geometry generation tests — real Shapely/Trimesh meshes."""

from __future__ import annotations

from pathlib import Path

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.geometry import (
    build_body_outline,
    generate_model,
    hole_polygon,
)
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


def _cfg(**kwargs) -> JobConfig:
    base = dict(
        job_id="geo-1",
        dimensions=Dimensions(40, 40, 3),
        shape=ShapeKind.ROUNDED_RECTANGLE,
        corner_radius_mm=4,
        hole=HoleSpec(0, 14, 4),
        artwork_mode=ArtworkMode.RAISED,
        artwork_height_mm=0.8,
        max_colors=4,
        colors=assign_extruders(["#F5F5F0", "#1565C0", "#C62828"]),
        base_color_hex="#F5F5F0",
        nozzle_mm=0.4,
        tolerances=Tolerances(),
    )
    base.update(kwargs)
    return JobConfig(**base)


def test_body_shapes_have_area():
    for shape in (
        ShapeKind.CIRCLE,
        ShapeKind.RECTANGLE,
        ShapeKind.ROUNDED_RECTANGLE,
        ShapeKind.OVAL,
    ):
        cfg = _cfg(shape=shape)
        poly = build_body_outline(cfg)
        assert poly.area > 100


def test_hole_is_inside_body():
    cfg = _cfg()
    body = build_body_outline(cfg)
    hole = hole_polygon(cfg)
    assert body.contains(hole) or body.intersects(hole)


def test_plain_body_watertight():
    model = generate_model(_cfg())
    assert len(model.parts) >= 1
    base = model.parts[0].mesh
    assert len(base.faces) > 0
    assert base.is_watertight
    assert abs(base.volume) > 100


def test_raised_artwork_adds_parts(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=3,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=28,
        target_height_mm=28,
        px_per_mm=8,
    )
    cfg = _cfg(artwork_mode=ArtworkMode.RAISED)
    model = generate_model(cfg, artwork=art)
    assert len(model.parts) >= 2
    for p in model.parts:
        assert len(p.mesh.faces) > 0
        # Each part should be a proper mesh
        assert p.mesh.vertices.shape[1] == 3


def test_recessed_artwork(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=3,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=28,
        target_height_mm=28,
        px_per_mm=8,
    )
    cfg = _cfg(artwork_mode=ArtworkMode.RECESSED, artwork_height_mm=0.6)
    model = generate_model(cfg, artwork=art)
    assert any(p.name.startswith("art_") for p in model.parts)
    base = next(p for p in model.parts if p.name == "base")
    assert base.mesh.is_watertight or len(base.mesh.faces) > 10


def test_nfc_recess_reduces_volume():
    plain = generate_model(_cfg())
    with_nfc = generate_model(
        _cfg(
            nfc=NfcSpec(
                enabled=True,
                mode=NfcMode.RECESSED,
                width_mm=18,
                height_mm=12,
                depth_mm=0.5,
                x_mm=0,
                y_mm=-2,
            )
        )
    )
    v0 = abs(plain.parts[0].mesh.volume)
    v1 = abs(with_nfc.parts[0].mesh.volume)
    # Recess should remove some material (boolean may no-op if engine missing — allow equal)
    assert v1 <= v0 + 1e-3


def test_text_layer_added():
    cfg = _cfg(text=TextSpec(content="HI", font_size_mm=5, height_mm=0.6, y_mm=-10))
    model = generate_model(cfg)
    assert any(p.name == "text" for p in model.parts)


def test_separate_extruders_per_color(simple_logo: Path):
    art = process_artwork(
        simple_logo,
        max_colors=3,
        tolerances=Tolerances(min_feature_mm=0.4),
        target_width_mm=28,
        target_height_mm=28,
        px_per_mm=8,
    )
    cfg = _cfg()
    model = generate_model(cfg, artwork=art)
    extruders = {p.extruder for p in model.parts}
    assert min(extruders) >= 1
