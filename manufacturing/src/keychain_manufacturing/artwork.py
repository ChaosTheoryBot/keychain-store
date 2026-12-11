"""Artwork intake and manufacturability preprocessing (Pillow / OpenCV / NumPy)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from keychain_manufacturing.config import hex_to_rgb
from keychain_manufacturing.models import Tolerances


@dataclass
class ArtworkLayer:
    """A single quantized color region as a binary mask (True = material)."""

    hex: str
    mask: np.ndarray  # bool HxW
    pixel_count: int


@dataclass
class ArtworkResult:
    width_px: int
    height_px: int
    layers: list[ArtworkLayer]
    quantized_rgba: np.ndarray
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    @property
    def color_count(self) -> int:
        return len(self.layers)


def _rgb_to_hex(rgb: tuple[int, int, int] | np.ndarray) -> str:
    r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    return f"#{r:02X}{g:02X}{b:02X}"


def load_image(path: str | Path) -> Image.Image:
    img = Image.open(path)
    img = img.convert("RGBA")
    return img


def quantize_palette(
    image: Image.Image,
    max_colors: int,
    background_hex: str | None = None,
) -> tuple[np.ndarray, list[str]]:
    """Reduce to at most ``max_colors`` opaque colors (plus transparency).

    Uses Pillow adaptive quantization on opaque pixels only.
    Returns RGBA uint8 array and list of opaque hex colors.
    """
    if max_colors < 1:
        raise ValueError("max_colors must be >= 1")

    rgba = np.array(image.convert("RGBA"))
    alpha = rgba[:, :, 3]
    opaque = alpha >= 128

    if not np.any(opaque):
        raise ValueError("artwork has no opaque pixels")

    # Flatten opaque RGB for quantization via Pillow
    rgb_img = Image.fromarray(rgba[:, :, :3], mode="RGB")
    # Mask transparent as background color so they cluster away
    bg = hex_to_rgb(background_hex or "#FFFFFF")
    flat = np.array(rgb_img)
    flat[~opaque] = bg

    # Quantize including a slot that may absorb background; request max_colors
    q = Image.fromarray(flat).quantize(colors=max_colors, method=Image.Quantize.MEDIANCUT)
    palette = q.getpalette()
    if palette is None:
        raise RuntimeError("quantization produced no palette")
    indices = np.array(q, dtype=np.int32)
    # Build palette RGB list
    n = max(indices.max() + 1, 1)
    colors = []
    for i in range(n):
        r, g, b = palette[i * 3 : i * 3 + 3]
        colors.append((r, g, b))

    out = np.zeros_like(rgba)
    out[:, :, 3] = np.where(opaque, 255, 0)
    for i, (r, g, b) in enumerate(colors):
        m = (indices == i) & opaque
        out[m, 0] = r
        out[m, 1] = g
        out[m, 2] = b

    # Unique opaque colors, then merge near-duplicates (anti-alias splits)
    opaque_pixels = out[opaque][:, :3]
    uniq = np.unique(opaque_pixels, axis=0)
    merged = _merge_similar_colors(uniq, max_colors=max_colors, threshold=40.0)
    # Remap pixels to merged palette
    out2 = out.copy()
    for src, dst in merged["map"]:
        m = (
            (out[:, :, 0] == src[0])
            & (out[:, :, 1] == src[1])
            & (out[:, :, 2] == src[2])
            & opaque
        )
        out2[m, 0] = dst[0]
        out2[m, 1] = dst[1]
        out2[m, 2] = dst[2]
    hexes = [_rgb_to_hex(c) for c in merged["colors"]]
    return out2, hexes


def _merge_similar_colors(
    colors: np.ndarray,
    max_colors: int,
    threshold: float = 40.0,
) -> dict:
    """Greedy merge of RGB colors within Euclidean threshold; cap at max_colors."""
    remaining = [tuple(int(x) for x in c) for c in colors]
    # Sort by frequency proxy later; here by luminance for stability
    remaining.sort(key=lambda c: 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
    reps: list[tuple[int, int, int]] = []
    mapping: list[tuple[tuple[int, int, int], tuple[int, int, int]]] = []

    def dist(a, b):
        return ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) ** 0.5

    for c in remaining:
        assigned = None
        for r in reps:
            if dist(c, r) <= threshold:
                assigned = r
                break
        if assigned is None:
            reps.append(c)
            assigned = c
        mapping.append((c, assigned))

    # Cap to max_colors by merging closest reps
    while len(reps) > max_colors:
        best = None
        best_d = 1e18
        for i in range(len(reps)):
            for j in range(i + 1, len(reps)):
                d = dist(reps[i], reps[j])
                if d < best_d:
                    best_d = d
                    best = (i, j)
        assert best is not None
        i, j = best
        keep, drop = reps[i], reps[j]
        reps.pop(j)
        mapping = [(src, keep if dst == drop else dst) for src, dst in mapping]
        mapping = [(src, keep if src == drop else (keep if dst == drop else dst)) for src, dst in mapping]

    # Rebuild final color list from mapping destinations
    final = []
    seen = set()
    for _, dst in mapping:
        if dst not in seen:
            seen.add(dst)
            final.append(dst)
    # Ensure every remaining color maps to something in final
    final_map = []
    for src, dst in mapping:
        if dst not in seen:
            # nearest in final
            dst = min(final, key=lambda r: dist(src, r))
        final_map.append((src, dst))
    return {"colors": final[:max_colors], "map": final_map}


def remove_small_artifacts(mask: np.ndarray, min_area_px: int) -> np.ndarray:
    """Drop connected components smaller than ``min_area_px``."""
    u8 = mask.astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(u8, connectivity=8)
    cleaned = np.zeros_like(mask, dtype=bool)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= min_area_px:
            cleaned[labels == i] = True
    return cleaned


def min_feature_thickness_px(mask: np.ndarray) -> float:
    """Estimate minimum feature width via distance transform (diameter ≈ 2 * max local radius).

    Returns the minimum diameter (in pixels) across foreground medial-ish samples.
    For solid blobs, uses 2 * distance-to-edge at interior points that are local ridges.
    """
    if not np.any(mask):
        return 0.0
    u8 = mask.astype(np.uint8) * 255
    dist = cv2.distanceTransform(u8, cv2.DIST_L2, 5)
    # Skeleton-ish: points where dist is a local max along a thin ridge
    # Simpler robust metric: for each connected component, 2 * max dist is max thickness;
    # min feature ≈ min over components of a percentile of 2*dist on the component's "core".
    # Use morphological thinning approximation: sample points with dist > 0.5 that have
    # few neighbors with higher dist.
    ys, xs = np.where(dist > 0.5)
    if len(xs) == 0:
        return float(2 * dist.max()) if dist.max() > 0 else 0.0
    thicknesses = []
    # Sample up to 2000 points
    step = max(1, len(xs) // 2000)
    for y, x in zip(ys[::step], xs[::step], strict=False):
        d = dist[y, x]
        # Local ridge if neighbors aren't much larger
        y0, y1 = max(0, y - 1), min(dist.shape[0], y + 2)
        x0, x1 = max(0, x - 1), min(dist.shape[1], x + 2)
        if dist[y0:y1, x0:x1].max() <= d + 1e-3:
            thicknesses.append(2.0 * float(d))
    if not thicknesses:
        return float(2 * dist.max())
    return float(min(thicknesses))


def check_line_thickness(
    mask: np.ndarray,
    min_feature_px: float,
) -> tuple[bool, float]:
    measured = min_feature_thickness_px(mask)
    return measured >= min_feature_px - 1e-6, measured


def process_artwork(
    path: str | Path,
    max_colors: int,
    tolerances: Tolerances,
    target_width_mm: float,
    target_height_mm: float,
    px_per_mm: float = 10.0,
) -> ArtworkResult:
    """Load, quantize, clean artifacts, and validate feature thickness."""
    warnings: list[str] = []
    errors: list[str] = []

    image = load_image(path)
    # Resize to manufacturing resolution
    tw = max(8, int(round(target_width_mm * px_per_mm)))
    th = max(8, int(round(target_height_mm * px_per_mm)))
    image = image.resize((tw, th), Image.Resampling.LANCZOS)

    quantized, hexes = quantize_palette(image, max_colors=max_colors)
    if len(hexes) > max_colors:
        errors.append(f"quantized to {len(hexes)} colors, max is {max_colors}")

    min_feature_px = tolerances.min_feature_mm * px_per_mm
    # Morphological close radius to thicken near-min features for manufacturability
    close_k = max(1, int(round(min_feature_px / 2.0)))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close_k * 2 + 1, close_k * 2 + 1))

    layers: list[ArtworkLayer] = []
    for hx in hexes:
        r, g, b = hex_to_rgb(hx)
        mask = (
            (quantized[:, :, 0] == r)
            & (quantized[:, :, 1] == g)
            & (quantized[:, :, 2] == b)
            & (quantized[:, :, 3] >= 128)
        )
        cleaned = remove_small_artifacts(mask, tolerances.small_artifact_px)
        if not np.any(cleaned):
            warnings.append(f"color {hx} removed entirely as small artifacts")
            continue
        # Close gaps / thicken thin strokes toward printable feature size
        closed = cv2.morphologyEx(cleaned.astype(np.uint8) * 255, cv2.MORPH_CLOSE, kernel)
        closed_mask = closed > 0
        closed_mask = remove_small_artifacts(closed_mask, tolerances.small_artifact_px)
        if not np.any(closed_mask):
            warnings.append(f"color {hx} empty after morphological cleanup")
            continue
        ok, measured = check_line_thickness(closed_mask, min_feature_px)
        if not ok:
            warnings.append(
                f"color {hx} min feature ~{measured / px_per_mm:.2f} mm "
                f"< required {tolerances.min_feature_mm:.2f} mm (after cleanup)"
            )
        layers.append(
            ArtworkLayer(hex=hx, mask=closed_mask, pixel_count=int(closed_mask.sum()))
        )

    # Make masks mutually exclusive (largest region wins) so raised layers don't overlap
    if len(layers) > 1:
        layers.sort(key=lambda L: L.pixel_count, reverse=True)
        claimed = np.zeros_like(layers[0].mask, dtype=bool)
        exclusive: list[ArtworkLayer] = []
        for layer in layers:
            mask = layer.mask & ~claimed
            if not np.any(mask):
                warnings.append(f"color {layer.hex} fully overlapped by larger regions; dropped")
                continue
            claimed |= mask
            exclusive.append(
                ArtworkLayer(hex=layer.hex, mask=mask, pixel_count=int(mask.sum()))
            )
        layers = exclusive

    if not layers:
        errors.append("no usable artwork layers after cleanup")

    # Rebuild quantized image from cleaned layers
    out = np.zeros_like(quantized)
    for layer in layers:
        r, g, b = hex_to_rgb(layer.hex)
        out[layer.mask, 0] = r
        out[layer.mask, 1] = g
        out[layer.mask, 2] = b
        out[layer.mask, 3] = 255

    return ArtworkResult(
        width_px=tw,
        height_px=th,
        layers=layers,
        quantized_rgba=out,
        warnings=warnings,
        errors=errors,
    )


def masks_to_polygons(
    mask: np.ndarray,
    width_mm: float,
    height_mm: float,
    simplify_mm: float = 0.035,
) -> list:
    """Convert a boolean mask to Shapely polygons in mm, centered at origin.

    Uses full contours (CHAIN_APPROX_NONE) then a fine simplify (~0.02–0.05 mm)
    so curved logos stay smooth instead of coarse polygons.
    """
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    u8 = mask.astype(np.uint8) * 255
    contours, hierarchy = cv2.findContours(u8, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return []

    h, w = mask.shape
    sx = width_mm / w
    sy = height_mm / h

    def to_poly(contour: np.ndarray) -> Polygon | None:
        pts = contour.reshape(-1, 2).astype(float)
        if len(pts) < 3:
            return None
        # Image coords: x right, y down → mm: x right, y up, centered
        xs = pts[:, 0] * sx - width_mm / 2.0
        ys = (h - pts[:, 1]) * sy - height_mm / 2.0
        coords = list(zip(xs.tolist(), ys.tolist(), strict=False))
        poly = Polygon(coords)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or poly.area < 1e-6:
            return None
        return poly

    polys: list[Polygon] = []
    if hierarchy is None:
        for c in contours:
            p = to_poly(c)
            if p is not None:
                polys.append(p)
    else:
        # hierarchy: [Next, Previous, First_Child, Parent]
        hier = hierarchy[0]
        for i, c in enumerate(contours):
            if hier[i][3] != -1:
                continue  # skip holes; they'll be subtracted via children
            outer = to_poly(c)
            if outer is None:
                continue
            # Subtract child holes
            child = hier[i][2]
            holes = []
            while child != -1:
                hole = to_poly(contours[child])
                if hole is not None:
                    holes.append(hole)
                child = hier[child][0]
            if holes:
                try:
                    outer = outer.difference(unary_union(holes))
                except Exception:
                    pass
            if outer.is_empty:
                continue
            if outer.geom_type == "Polygon":
                polys.append(outer)
            elif outer.geom_type == "MultiPolygon":
                polys.extend(list(outer.geoms))

    if simplify_mm > 0:
        polys = [p.simplify(simplify_mm, preserve_topology=True) for p in polys]
        polys = [p for p in polys if not p.is_empty and p.area > 1e-6]

    return polys
