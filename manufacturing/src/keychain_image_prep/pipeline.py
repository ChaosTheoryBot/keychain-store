"""Manufacturable artwork prep (Pillow / OpenCV-friendly).

Stage 1 engine rebuild: remove solid backdrops (light AI canvases and dark
rectangular plates) before quantization so a navy plate never becomes artwork.
"""

from __future__ import annotations

from collections import Counter, defaultdict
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
    - solid backdrop removal before quantization
    - palette quantization to max_colors
    - optional nearest-filament remapping
    - fine-detail warning heuristic
    """
    if max_colors < 1 or max_colors > 4:
        raise ValueError("max_colors must be between 1 and 4 (AMS hard limit)")

    rgba = image.convert("RGBA")
    cleaned = remove_solid_background(rgba)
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

    quantized = cleaned.quantize(colors=max_colors, method=Image.Quantize.FASTOCTREE)
    palette_img = quantized.convert("RGBA")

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


def remove_solid_background(img: Image.Image, tolerance: int = 40) -> Image.Image:
    """
    Remove solid backdrops while preserving intentional white artwork:

    1. Light AI canvas flood from corners
    2. Dominant border-color flood (navy/dark plates to the edge)
    3. Exterior plate strip (majority flat color flooded from transparent)
    """
    pixels = img.load()
    assert pixels is not None
    w, h = img.size
    out = img.copy()
    out_px = out.load()
    assert out_px is not None

    def dist(a: tuple[int, ...], b: tuple[int, ...]) -> float:
        return sum((a[i] - b[i]) ** 2 for i in range(3)) ** 0.5

    def is_light(rgb: tuple[int, ...]) -> bool:
        return min(rgb) >= 188 or (max(rgb) - min(rgb) < 22 and min(rgb) >= 170)

    def opaque_count() -> int:
        n = 0
        for y in range(h):
            for x in range(w):
                if out_px[x, y][3] >= 32:
                    n += 1
        return n

    # Pass 1 — light corner flood
    for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        target = pixels[seed][:3]
        if not is_light(target):
            continue
        stack = [seed]
        seen: set[tuple[int, int]] = set()
        while stack:
            x, y = stack.pop()
            if (x, y) in seen:
                continue
            seen.add((x, y))
            cur = out_px[x, y]
            if cur[3] < 32:
                continue
            if dist(cur[:3], target) > tolerance:
                continue
            if not is_light(cur[:3]) and dist(cur[:3], target) > tolerance * 0.65:
                continue
            out_px[x, y] = (0, 0, 0, 0)
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < w and 0 <= ny < h:
                    stack.append((nx, ny))

    # Pass 2 — dominant border color
    border: list[tuple[int, int, int]] = []
    for x in range(w):
        for y in (0, h - 1):
            c = out_px[x, y]
            if c[3] >= 32:
                border.append(c[:3])
    for y in range(h):
        for x in (0, w - 1):
            c = out_px[x, y]
            if c[3] >= 32:
                border.append(c[:3])

    if border:
        buckets: dict[tuple[int, int, int], list[tuple[int, int, int]]] = defaultdict(list)
        for rgb in border:
            buckets[(rgb[0] >> 4, rgb[1] >> 4, rgb[2] >> 4)].append(rgb)
        _key, samples = max(buckets.items(), key=lambda kv: len(kv[1]))
        if len(samples) / max(1, len(border)) >= 0.35:
            tr = tuple(sum(c[i] for c in samples) // len(samples) for i in range(3))
            before = opaque_count()
            snapshot = out.copy()
            visited: set[tuple[int, int]] = set()
            stack = []
            for x in range(w):
                stack.append((x, 0))
                stack.append((x, h - 1))
            for y in range(h):
                stack.append((0, y))
                stack.append((w - 1, y))
            while stack:
                x, y = stack.pop()
                if (x, y) in visited:
                    continue
                visited.add((x, y))
                cur = out_px[x, y]
                if cur[3] >= 32:
                    if dist(cur[:3], tr) > tolerance:
                        continue
                    out_px[x, y] = (0, 0, 0, 0)
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if 0 <= nx < w and 0 <= ny < h:
                        stack.append((nx, ny))
            after = opaque_count()
            if after < before * 0.04 or after < 48:
                out = snapshot
                out_px = out.load()
                assert out_px is not None

    # Pass 3 — strip exterior majority *rectangular plate* from transparent edge.
    # Circular logo discs and letter wordmarks also touch transparency after the
    # canvas is cleared; only strip when the majority outline is rectangular
    # (Enerprise-style plate), not a disc/wordmark subject.
    before_plate = opaque_count()
    if before_plate >= 64:
        hist: Counter[tuple[int, int, int]] = Counter()
        for y in range(h):
            for x in range(w):
                c = out_px[x, y]
                if c[3] < 32:
                    continue
                hist[(c[0] >> 4, c[1] >> 4, c[2] >> 4)] += 1
        if len(hist) >= 2:
            top_key, top_count = hist.most_common(1)[0]
            rectangular_plate = _majority_outline_is_rectangular(out, top_key)
            if (
                0.45 <= top_count / before_plate <= 0.97
                and rectangular_plate
            ):
                tr = (top_key[0] * 17, top_key[1] * 17, top_key[2] * 17)
                snapshot = out.copy()
                stack = []
                for y in range(h):
                    for x in range(w):
                        if out_px[x, y][3] >= 32:
                            continue
                        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                            if not (0 <= nx < w and 0 <= ny < h):
                                continue
                            nb = out_px[nx, ny]
                            if nb[3] < 32:
                                continue
                            if dist(nb[:3], tr) <= max(tolerance, 48):
                                stack.append((nx, ny))
                visited = set()
                while stack:
                    x, y = stack.pop()
                    if (x, y) in visited:
                        continue
                    visited.add((x, y))
                    cur = out_px[x, y]
                    if cur[3] < 32:
                        continue
                    if dist(cur[:3], tr) > max(tolerance, 48):
                        continue
                    out_px[x, y] = (0, 0, 0, 0)
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if 0 <= nx < w and 0 <= ny < h:
                            stack.append((nx, ny))
                after_plate = opaque_count()
                if after_plate < before_plate * 0.04 or after_plate < 48:
                    out = snapshot

    return out


def _majority_outline_is_rectangular(
    img: Image.Image, top_key: tuple[int, int, int]
) -> bool:
    """True when the leading color's exterior outline is a rectangular plate."""
    try:
        import cv2
        import numpy as np
    except Exception:  # pragma: no cover
        return False
    arr = np.array(img.convert("RGBA"))
    lo = (top_key[0] << 4, top_key[1] << 4, top_key[2] << 4)
    hi = (lo[0] + 15, lo[1] + 15, lo[2] + 15)
    mask = (
        (arr[:, :, 3] >= 32)
        & (arr[:, :, 0] >= lo[0])
        & (arr[:, :, 0] <= hi[0])
        & (arr[:, :, 1] >= lo[1])
        & (arr[:, :, 1] <= hi[1])
        & (arr[:, :, 2] >= lo[2])
        & (arr[:, :, 2] <= hi[2])
    )
    u8 = mask.astype(np.uint8) * 255
    contours, _ = cv2.findContours(u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return False
    contour = max(contours, key=cv2.contourArea)
    area = float(cv2.contourArea(contour))
    if area < 64:
        return False
    peri = float(cv2.arcLength(contour, True))
    approx = cv2.approxPolyDP(contour, 0.04 * peri, True)
    rect = cv2.minAreaRect(contour)
    rw, rh = float(rect[1][0]), float(rect[1][1])
    extent = area / max(rw * rh, 1.0)
    # Plates ≈ 4 corners + high extent; discs approx to 8+ verts at this eps.
    return len(approx) <= 4 and extent >= 0.85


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
