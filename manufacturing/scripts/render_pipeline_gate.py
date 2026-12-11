#!/usr/bin/env python3
"""Render visual gate panels: original → segmentation → vectors → contour → 3D."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from mpl_toolkits.mplot3d.art3d import Poly3DCollection
from PIL import Image
from shapely import affinity

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from keychain_geometry.contour import build_contoured_plate
from keychain_geometry.solids import build_solid_model
from keychain_geometry.vectorize import exterior_union, vectorize_artwork


def _draw_polys(ax, colors, title: str):
    ax.set_aspect("equal")
    ax.set_title(title, fontsize=10)
    ax.invert_yaxis()
    for c in colors:
        for poly in c.polygons:
            xs, ys = poly.exterior.xy
            ax.fill(xs, ys, color=c.hex, alpha=0.9, linewidth=0.3, edgecolor="#222")
            for hole in poly.interiors:
                hx, hy = hole.xy
                ax.fill(hx, hy, color="white", alpha=1.0)
    ax.axis("off")


def render_one(logo: Path, out_dir: Path) -> Path:
    name = logo.stem.replace("-style", "")
    result = vectorize_artwork(logo, max_colors=4, bg_mode="auto", target_width_mm=40)
    px_per_mm = result.width_px / 40.0
    union = exterior_union(result.colors)
    assert union is not None
    minx, miny, maxx, maxy = union.bounds
    cx, cy = (minx + maxx) / 2.0, (miny + maxy) / 2.0
    contour = build_contoured_plate(result.colors, border_mm=1.0, px_per_mm=px_per_mm)
    _minx, _miny, _maxx, maxy_mm = contour.plate.bounds
    model = build_solid_model(
        result.colors,
        contour,
        px_per_mm=px_per_mm,
        pixel_bounds_center=(cx, cy),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole={"x_mm": 0.0, "y_mm": maxy_mm - 3.5, "diameter_mm": 5.0},
    )

    fig = plt.figure(figsize=(16, 3.6))
    # 1 original
    ax1 = fig.add_subplot(1, 5, 1)
    ax1.imshow(np.array(Image.open(logo).convert("RGBA")))
    ax1.set_title("1 original", fontsize=10)
    ax1.axis("off")
    # 2 segmentation
    ax2 = fig.add_subplot(1, 5, 2)
    ax2.imshow(result.quantized_rgba)
    ax2.set_title("2 segmentation", fontsize=10)
    ax2.axis("off")
    # 3 vectors
    ax3 = fig.add_subplot(1, 5, 3)
    _draw_polys(ax3, result.colors, "3 vector paths")
    # 4 contour
    ax4 = fig.add_subplot(1, 5, 4)
    ax4.set_aspect("equal")
    ax4.set_title("4 backing contour", fontsize=10)
    xs, ys = contour.plate.exterior.xy
    ax4.fill(xs, ys, color="#D0D0D0", edgecolor="#333", linewidth=1.0)
    for c in result.colors:
        for p in c.polygons:
            g = affinity.translate(p, xoff=-cx, yoff=-cy)
            g = affinity.scale(g, xfact=1 / px_per_mm, yfact=-1 / px_per_mm, origin=(0, 0))
            if g.geom_type != "Polygon":
                continue
            px, py = g.exterior.xy
            ax4.fill(px, py, color=c.hex, alpha=0.85)
    ax4.axis("off")
    # 5 3D
    ax5 = fig.add_subplot(1, 5, 5, projection="3d")
    for part in model.parts:
        m = part.mesh
        faces = m.faces
        if len(faces) > 3500:
            idx = np.linspace(0, len(faces) - 1, 3500).astype(int)
            faces = faces[idx]
        triangles = m.vertices[faces]
        coll = Poly3DCollection(triangles, alpha=0.92)
        coll.set_facecolor(part.hex)
        coll.set_edgecolor("none")
        ax5.add_collection3d(coll)
    b = np.array(model.bounds_mm).reshape(2, 3)
    ax5.set_xlim(b[0, 0], b[1, 0])
    ax5.set_ylim(b[0, 1], b[1, 1])
    ax5.set_zlim(b[0, 2], b[1, 2])
    ax5.set_title("5 assembled 3D", fontsize=10)
    ax5.view_init(elev=28, azim=-60)
    try:
        ax5.set_box_aspect(
            (
                max(b[1, 0] - b[0, 0], 1),
                max(b[1, 1] - b[0, 1], 1),
                max(b[1, 2] - b[0, 2], 1),
            )
        )
    except Exception:
        pass

    fig.suptitle(f"Engine rebuild gate — {name}", fontsize=12, fontweight="bold")
    fig.tight_layout()
    out_path = out_dir / f"gate-{name}-pipeline.png"
    fig.savefig(out_path, dpi=150, bbox_inches="tight")
    plt.close(fig)
    print("wrote", out_path, "parts=", model.part_names)
    return out_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--out",
        type=Path,
        default=Path(
            "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/engine-rebuild-gate"
        ),
    )
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    logos = [
        ROOT / "tests/fixtures/logos/marathon-style.png",
        ROOT / "tests/fixtures/logos/exxonmobil-style.png",
        ROOT / "tests/fixtures/logos/baymont-style.png",
    ]
    for logo in logos:
        render_one(logo, args.out)


if __name__ == "__main__":
    main()
