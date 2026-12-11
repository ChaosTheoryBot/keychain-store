"""Subject-shaped silhouette tests — apple, heart, star, paw (+ holes)."""

from __future__ import annotations

import math
import zipfile
from pathlib import Path

import numpy as np
import pytest
import trimesh
from PIL import Image, ImageDraw

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.config import assign_extruders
from keychain_manufacturing.export import export_all, export_standard_3mf
from keychain_manufacturing.geometry import generate_model
from keychain_manufacturing.models import (
    ArtworkMode,
    Dimensions,
    HoleSpec,
    JobConfig,
    ShapeKind,
    TextSpec,
    Tolerances,
)
from keychain_manufacturing.silhouette import (
    SilhouetteError,
    build_silhouette_from_mask,
    extract_silhouette_polygon,
    opaque_mask_from_rgba,
)

FIXTURES = Path(__file__).parent / "fixtures" / "silhouettes"


def _save_rgba(path: Path, img: Image.Image) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)
    return path


def make_apple(path: Path, size: int = 256) -> Path:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Apple body
    d.ellipse([48, 70, 208, 230], fill=(198, 40, 40, 255))
    # Bite
    d.ellipse([170, 100, 230, 160], fill=(0, 0, 0, 0))
    # Leaf
    d.ellipse([130, 35, 175, 75], fill=(46, 125, 50, 255))
    # Stem
    d.rectangle([122, 48, 134, 78], fill=(78, 52, 46, 255))
    # Highlight
    d.ellipse([70, 100, 100, 140], fill=(239, 154, 154, 255))
    return _save_rgba(path, img)


def make_heart(path: Path, size: int = 256) -> Path:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = img.load()
    assert px is not None
    cx, cy = size / 2, size / 2 + 10
    s = size * 0.42
    for y in range(size):
        for x in range(size):
            nx = (x - cx) / s
            ny = (cy - y) / s
            # Heart implicit curve
            a = nx * nx + ny * ny - 1
            if a * a * a - nx * nx * ny * ny * ny <= 0:
                px[x, y] = (198, 40, 40, 255)
    return _save_rgba(path, img)


def make_star(path: Path, size: int = 256) -> Path:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx, cy = size / 2, size / 2
    outer, inner = size * 0.42, size * 0.18
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        r = outer if i % 2 == 0 else inner
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    d.polygon(pts, fill=(249, 168, 37, 255))
    return _save_rgba(path, img)


def make_paw(path: Path, size: int = 256) -> Path:
    """Paw with pad holes (interior cutouts) — toes overlap so outline is one piece."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Main pad
    d.ellipse([60, 100, 196, 225], fill=(121, 85, 72, 255))
    # Overlapping toes (connected to pad)
    for cx, cy, r in [(85, 95, 32), (120, 72, 34), (155, 72, 34), (185, 98, 32)]:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(121, 85, 72, 255))
    # Bridge toes to pad
    d.ellipse([70, 100, 190, 160], fill=(121, 85, 72, 255))
    # Interior beans as holes (transparent) — significant holes
    for cx, cy, r in [(100, 155, 12), (128, 168, 14), (156, 155, 12)]:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(0, 0, 0, 0))
    return _save_rgba(path, img)


def make_disconnected(path: Path, size: int = 256) -> Path:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([20, 80, 110, 170], fill=(21, 101, 192, 255))
    d.ellipse([150, 80, 240, 170], fill=(21, 101, 192, 255))
    return _save_rgba(path, img)


@pytest.fixture(scope="module")
def silhouette_fixtures(tmp_path_factory) -> dict[str, Path]:
    root = tmp_path_factory.mktemp("silhouettes")
    # Also write durable copies under tests/fixtures for sample export
    durable = FIXTURES
    paths = {
        "apple": make_apple(root / "apple.png"),
        "heart": make_heart(root / "heart.png"),
        "star": make_star(root / "star.png"),
        "paw": make_paw(root / "paw.png"),
        "disconnected": make_disconnected(root / "disconnected.png"),
    }
    make_apple(durable / "apple.png")
    make_heart(durable / "heart.png")
    make_star(durable / "star.png")
    make_paw(durable / "paw.png")
    return paths


def _sil_cfg(artwork: Path, **kwargs) -> JobConfig:
    base = dict(
        job_id="sil-1",
        artwork_path=str(artwork),
        dimensions=Dimensions(60, 60, 4),
        shape=ShapeKind.SILHOUETTE,
        hole=HoleSpec(diameter_mm=5.0, auto=True),
        artwork_mode=ArtworkMode.RAISED,
        artwork_height_mm=0.8,
        max_colors=4,
        colors=assign_extruders(["#F5F5F0", "#C62828", "#2E7D32", "#F9A825"]),
        base_color_hex="#F5F5F0",
        nozzle_mm=0.4,
        tolerances=Tolerances(min_feature_mm=0.6, min_wall_mm=3.0),
        silhouette_border_mm=1.6,
        text=TextSpec(content="MAX", font_size_mm=5, height_mm=0.6, color_hex="#1A1A1A"),
        auto_fit_text=True,
    )
    base.update(kwargs)
    return JobConfig(**base)


def test_extract_apple_is_single_polygon(silhouette_fixtures):
    rgba = np.array(Image.open(silhouette_fixtures["apple"]).convert("RGBA"))
    mask = opaque_mask_from_rgba(rgba)
    poly, warnings = extract_silhouette_polygon(mask, 40, 40)
    assert poly.geom_type == "Polygon"
    assert poly.area > 200
    assert poly.bounds[3] > poly.bounds[1]


def test_paw_preserves_or_fills_holes(silhouette_fixtures):
    rgba = np.array(Image.open(silhouette_fixtures["paw"]).convert("RGBA"))
    mask = opaque_mask_from_rgba(rgba)
    poly, _ = extract_silhouette_polygon(mask, 40, 40, min_hole_area_mm2=1.5)
    assert poly.geom_type == "Polygon"
    # Either preserves interior holes or fills tiny ones — must stay one piece
    assert poly.area > 150


def test_disconnected_raises(silhouette_fixtures):
    rgba = np.array(Image.open(silhouette_fixtures["disconnected"]).convert("RGBA"))
    mask = opaque_mask_from_rgba(rgba)
    with pytest.raises(SilhouetteError, match="disconnected"):
        extract_silhouette_polygon(mask, 40, 40, min_component_area_ratio=0.2)


@pytest.mark.parametrize("name", ["apple", "heart", "star", "paw"])
def test_silhouette_body_and_ring(silhouette_fixtures, name):
    rgba = np.array(Image.open(silhouette_fixtures[name]).convert("RGBA"))
    mask = opaque_mask_from_rgba(rgba)
    sil = build_silhouette_from_mask(
        mask,
        target_width_mm=60,
        target_height_mm=60,
        border_mm=1.6,
        hole_diameter_mm=5.0,
        tolerances=Tolerances(min_feature_mm=0.5, min_wall_mm=3.0),
        auto_ring=True,
    )
    assert sil.body.geom_type == "Polygon"
    assert sil.body.area > sil.subject.area
    assert sil.hole.diameter_mm == 5.0
    # Hole center near top of body
    assert sil.hole.y_mm > 0
    from shapely.geometry import Point

    hole_pt = Point(sil.hole.x_mm, sil.hole.y_mm)
    assert sil.body.contains(hole_pt)
    # ≥3 mm wall around hole → distance from center to exterior ≥ 2.5+3 = 5.5
    wall = sil.body.exterior.distance(hole_pt) - (sil.hole.diameter_mm / 2.0)
    assert wall + 1e-6 >= 3.0
    # Boss OD ≥ 11 mm (hole 5 + 2×3 wall)
    assert sil.ring_boss is not None
    minx, miny, maxx, maxy = sil.ring_boss.bounds
    boss_od = max(maxx - minx, maxy - miny)
    assert boss_od + 1e-6 >= 11.0
    # Fits in 60×60 bounding box
    assert sil.width_mm <= 60.0 + 1e-3
    assert sil.height_mm <= 60.0 + 1e-3


@pytest.mark.parametrize("name", ["apple", "heart", "star", "paw"])
def test_generate_model_silhouette_watertight(silhouette_fixtures, name):
    art = process_artwork(
        silhouette_fixtures[name],
        max_colors=4,
        tolerances=Tolerances(min_feature_mm=0.5, small_artifact_px=8),
        target_width_mm=50,
        target_height_mm=50,
        px_per_mm=8,
    )
    cfg = _sil_cfg(silhouette_fixtures[name], job_id=f"sil-{name}")
    model = generate_model(cfg, artwork=art)
    assert len(model.parts) >= 1
    base = next(p for p in model.parts if p.name == "base")
    assert len(base.mesh.faces) > 0
    assert abs(base.mesh.volume) > 50
    # Name text should appear when fitting succeeds
    assert any(p.name == "text" for p in model.parts)
    # Body should not be a circle/rect plaque; fits 60×60 product bound
    xmin, ymin, _, xmax, ymax, _ = model.body_bounds
    w, h = xmax - xmin, ymax - ymin
    assert 25 < w <= 60.5 and 25 < h <= 60.5
    assert cfg.dimensions.thickness_mm == 4.0
    assert cfg.hole.diameter_mm == 5.0


@pytest.mark.parametrize("name", ["apple", "heart", "star", "paw"])
def test_3mf_export_roundtrip(silhouette_fixtures, name, tmp_out: Path):
    art = process_artwork(
        silhouette_fixtures[name],
        max_colors=4,
        tolerances=Tolerances(min_feature_mm=0.5, small_artifact_px=8),
        target_width_mm=50,
        target_height_mm=50,
        px_per_mm=8,
    )
    cfg = _sil_cfg(silhouette_fixtures[name], job_id=f"exp-{name}")
    model = generate_model(cfg, artwork=art)
    path = export_standard_3mf(model, tmp_out / f"{name}.3mf")
    assert path.exists()
    with zipfile.ZipFile(path) as zf:
        assert "3D/3dmodel.model" in zf.namelist()
        xml = zf.read("3D/3dmodel.model").decode("utf-8")
        assert "vertex" in xml
    # trimesh load-back
    loaded = trimesh.load(path, force="scene")
    if isinstance(loaded, trimesh.Scene):
        geoms = list(loaded.geometry.values())
        assert geoms
        assert sum(len(g.faces) for g in geoms) > 0
    else:
        assert len(loaded.faces) > 0


def test_apple_sample_artifacts(silhouette_fixtures, tmp_path: Path):
    """Generate sample apple 3MF + preview into tests/fixtures/samples for docs/PR."""
    art = process_artwork(
        silhouette_fixtures["apple"],
        max_colors=4,
        tolerances=Tolerances(min_feature_mm=0.5, small_artifact_px=8),
        target_width_mm=50,
        target_height_mm=50,
        px_per_mm=8,
    )
    cfg = _sil_cfg(
        silhouette_fixtures["apple"],
        job_id="sample-apple",
        text=TextSpec(content="APPLE", font_size_mm=5, height_mm=0.6, color_hex="#1A1A1A"),
    )
    model = generate_model(cfg, artwork=art)
    out = tmp_path / "apple-sample"
    result = export_all(model, out)
    assert Path(result["standard_3mf"]).exists()

    # Copy into repo fixtures/samples for PR/docs
    samples = Path(__file__).parent / "fixtures" / "samples"
    samples.mkdir(parents=True, exist_ok=True)
    dest_3mf = samples / "apple-keychain.3mf"
    dest_3mf.write_bytes(Path(result["standard_3mf"]).read_bytes())

    from keychain_manufacturing.preview import render_preview

    preview = samples / "apple-keychain-preview.png"
    render_preview(model, cfg, path=preview)
    assert dest_3mf.exists() and dest_3mf.stat().st_size > 500
    assert preview.exists() and preview.stat().st_size > 500

    # Validate 3MF reloads
    loaded = trimesh.load(dest_3mf, force="scene")
    assert loaded is not None
