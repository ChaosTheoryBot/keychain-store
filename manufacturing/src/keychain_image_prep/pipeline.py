"""Manufacturable artwork prep (Pillow). OpenCV is optional for edge cleanup."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from PIL import Image


@dataclass
class PipelineResult:
    image: Image.Image
    colors: list[str]
    max_colors: int
    warnings: list[dict[str, Any]] = field(default_factory=list)
    background_removed: bool = True


def prepare_manufacturable_artwork(
    image: Image.Image,
    *,
    max_colors: int = 4,
    filament_hexes: list[str] | None = None,
) -> PipelineResult:
    """
    Simplify artwork for multicolor 3D printing:
    - RGBA conversion
    - corner flood-fill background removal
    - palette quantization to max_colors
    - optional nearest-filament remapping
    - fine-detail warning heuristic
    """
    # AMS hard limit: 4 total filament colors (base/border/artwork/text).
    if max_colors < 1 or max_colors > 4:
        raise ValueError("max_colors must be between 1 and 4 (AMS hard limit)")

    rgba = image.convert("RGBA")
    cleaned = _remove_corner_background(rgba)
    warnings: list[dict[str, Any]] = []

    edge_ratio = _fine_detail_ratio(cleaned)
    if edge_ratio > 0.18:
        warnings.append(
            {
                "code": "fine_detail",
                "message": "Fine detail may not reproduce cleanly in print.",
                "detail": {"edge_ratio": edge_ratio},
            }
        )

    # RGBA requires FASTOCTREE (MEDIANCUT does not support alpha).
    quantized = cleaned.quantize(
        colors=max_colors, method=Image.Quantize.FASTOCTREE
    )
    palette_img = quantized.convert("RGBA")

    # Collect opaque palette colors
    colors = _unique_opaque_hexes(palette_img)
    if len(colors) > max_colors:
        warnings.append(
            {
                "code": "too_many_colors",
                "message": f"Reduced palette toward {max_colors} colors.",
                "detail": {"count": len(colors), "max": max_colors},
            }
        )
        colors = colors[:max_colors]

    if filament_hexes:
        colors = [_nearest(c, filament_hexes) for c in colors]

    return PipelineResult(
        image=palette_img,
        colors=colors,
        max_colors=max_colors,
        warnings=warnings,
        background_removed=True,
    )


def _remove_corner_background(img: Image.Image, tolerance: int = 28) -> Image.Image:
    """Flood-fill from corners only when the corner looks like a light backdrop."""
    pixels = img.load()
    assert pixels is not None
    w, h = img.size
    out = img.copy()
    out_px = out.load()
    assert out_px is not None

    def close(a: tuple[int, ...], b: tuple[int, ...]) -> bool:
        return sum((a[i] - b[i]) ** 2 for i in range(3)) ** 0.5 <= tolerance

    def is_backdrop(rgb: tuple[int, ...]) -> bool:
        # Avoid wiping solid-color subjects whose corners match the fill.
        return min(rgb) >= 220 or (max(rgb) - min(rgb) < 18 and min(rgb) >= 200)

    for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        target = pixels[seed][:3]
        if not is_backdrop(target):
            continue
        stack = [seed]
        seen: set[tuple[int, int]] = set()
        while stack:
            x, y = stack.pop()
            if (x, y) in seen:
                continue
            seen.add((x, y))
            cur = pixels[x, y]
            if not close(cur[:3], target):
                continue
            out_px[x, y] = (0, 0, 0, 0)
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < w and 0 <= ny < h:
                    stack.append((nx, ny))
    return out


def _fine_detail_ratio(img: Image.Image) -> float:
    gray = img.convert("L")
    w, h = gray.size
    px = gray.load()
    alpha = img.split()[3].load()
    assert px is not None and alpha is not None
    opaque = 0
    edges = 0
    for y in range(h - 1):
        for x in range(w - 1):
            if alpha[x, y] < 32:
                continue
            opaque += 1
            if abs(px[x, y] - px[x + 1, y]) > 40 or abs(px[x, y] - px[x, y + 1]) > 40:
                edges += 1
    return 0.0 if opaque == 0 else edges / opaque


def _unique_opaque_hexes(img: Image.Image) -> list[str]:
    px = img.load()
    assert px is not None
    w, h = img.size
    seen: dict[str, int] = {}
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 32:
                continue
            hx = f"#{r:02X}{g:02X}{b:02X}"
            seen[hx] = seen.get(hx, 0) + 1
    return [c for c, _ in sorted(seen.items(), key=lambda kv: -kv[1])]


def _nearest(hex_color: str, inventory: list[str]) -> str:
    def rgb(h: str) -> tuple[int, int, int]:
        h = h.lstrip("#")
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)

    tr, tg, tb = rgb(hex_color)
    best = inventory[0]
    best_d = 1e9
    for cand in inventory:
        r, g, b = rgb(cand)
        d = (r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2
        if d < best_d:
            best_d = d
            best = cand
    return best.upper() if best.startswith("#") else f"#{best.upper()}"
