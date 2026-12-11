"""Manufacturing preview image (top-down orthographic of color meshes)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from keychain_manufacturing.config import hex_to_rgb
from keychain_manufacturing.models import JobConfig, ManufacturedModel


def render_preview(
    model: ManufacturedModel,
    cfg: JobConfig,
    path: Path | None = None,
    size_px: int = 512,
) -> np.ndarray:
    """Render a simple top-down RGBA preview. Not a substitute for Bambu slice preview."""
    if model.body_bounds is not None:
        xmin, ymin, _, xmax, ymax, _ = model.body_bounds
        w_mm = max(xmax - xmin, 1.0)
        h_mm = max(ymax - ymin, 1.0)
    else:
        w_mm = cfg.dimensions.width_mm
        h_mm = cfg.dimensions.height_mm
    pad = 1.15
    span = max(w_mm, h_mm) * pad
    span_x = span
    span_y = span
    img = Image.new("RGBA", (size_px, size_px), (245, 242, 238, 255))
    draw = ImageDraw.Draw(img)

    def to_px(x: float, y: float) -> tuple[float, float]:
        px = (x / span_x + 0.5) * size_px
        py = (0.5 - y / span_y) * size_px
        return px, py

    # Draw each part's XY silhouette from mesh faces (coarse)
    # Sort so base draws first
    parts = sorted(model.parts, key=lambda p: 0 if p.name == "base" else 1)
    for part in parts:
        r, g, b = hex_to_rgb(part.hex)
        color = (r, g, b, 220 if part.name != "base" else 255)
        mesh = part.mesh
        # Project triangles
        for face in mesh.faces[:: max(1, len(mesh.faces) // 5000)]:
            pts = [to_px(mesh.vertices[i][0], mesh.vertices[i][1]) for i in face]
            draw.polygon(pts, fill=color)

    # Hole indicator
    hr = cfg.hole.diameter_mm / 2.0
    cx, cy = to_px(cfg.hole.x_mm, cfg.hole.y_mm)
    scale = size_px / span_x
    rr = hr * scale
    draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(245, 242, 238, 255), outline=(40, 40, 40, 255))

    # Label banner
    draw.rectangle([0, size_px - 28, size_px, size_px], fill=(30, 30, 30, 220))
    draw.text(
        (8, size_px - 22),
        f"MFG PREVIEW · {model.job_id} · not print-ready",
        fill=(255, 255, 255, 255),
    )

    arr = np.array(img)
    if path is not None:
        path.parent.mkdir(parents=True, exist_ok=True)
        img.save(path)
    return arr
