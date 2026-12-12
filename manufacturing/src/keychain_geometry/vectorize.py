"""Stage 1: image segmentation + multicolor vectorization.

Original artwork is the source of truth. Backgrounds never become silhouettes.
SVG uploads preserve path geometry when possible. rembg is optional and
auto-bypassed for transparent PNGs / valid SVG foregrounds.
"""

from __future__ import annotations

import math
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np
import vtracer
from PIL import Image
from shapely import affinity
from shapely.geometry import GeometryCollection, MultiPolygon, Polygon
from shapely.ops import unary_union
from svg.path import parse_path

from keychain_image_prep.pipeline import remove_solid_background

BgMode = Literal["auto", "force_remove", "preserve"]


@dataclass
class ColorPath:
    hex: str
    polygons: list[Polygon]
    source: str  # "vtracer" | "svg" | "mask"


@dataclass
class VectorizeResult:
    width_px: int
    height_px: int
    colors: list[ColorPath]
    svg: str
    quantized_rgba: np.ndarray
    original_preserved: bool
    background_removed: bool
    rembg_used: bool
    warnings: list[str] = field(default_factory=list)
    diagnostics: dict[str, Any] = field(default_factory=dict)

    @property
    def color_count(self) -> int:
        return len(self.colors)


def _hex_norm(h: str) -> str:
    h = h.strip()
    if not h.startswith("#"):
        h = f"#{h}"
    return h.upper()


def _rgb_to_hex(r: int, g: int, b: int) -> str:
    return f"#{r:02X}{g:02X}{b:02X}"


def _has_valid_transparent_foreground(img: Image.Image, min_opaque: int = 64) -> bool:
    """True when alpha already isolates a substantial subject."""
    rgba = np.array(img.convert("RGBA"))
    alpha = rgba[:, :, 3]
    opaque = int((alpha >= 128).sum())
    if opaque < min_opaque:
        return False
    h, w = alpha.shape
    # At least one border pixel transparent → likely cutout, not full plate
    border = np.concatenate(
        [
            alpha[0, :],
            alpha[-1, :],
            alpha[:, 0],
            alpha[:, -1],
        ]
    )
    return bool((border < 32).any()) and opaque < h * w * 0.98


def _try_rembg(img: Image.Image) -> tuple[Image.Image, bool, str | None]:
    try:
        from rembg import remove  # type: ignore
    except Exception as exc:  # pragma: no cover
        return img, False, f"rembg unavailable: {exc}"
    try:
        out = remove(img)
        if not isinstance(out, Image.Image):
            out = Image.fromarray(np.array(out))
        return out.convert("RGBA"), True, None
    except Exception as exc:  # pragma: no cover
        return img, False, f"rembg failed: {exc}"


def _prepare_raster(
    img: Image.Image,
    *,
    bg_mode: BgMode,
    max_colors: int,
) -> tuple[Image.Image, bool, bool, list[str]]:
    """Return cleaned RGBA, background_removed, rembg_used, warnings."""
    warnings: list[str] = []
    rgba = img.convert("RGBA")
    rembg_used = False
    background_removed = False

    if bg_mode == "preserve":
        return rgba, False, False, warnings

    auto_bypass = bg_mode == "auto" and _has_valid_transparent_foreground(rgba)
    if auto_bypass:
        warnings.append("bg_auto_bypass: transparent foreground detected")
        cleaned = rgba
    else:
        # Deterministic flood/plate strip first (never treat backdrop as art)
        cleaned = remove_solid_background(rgba)
        background_removed = True
        # Optional rembg only when forced or remaining opaque looks plate-like
        if bg_mode == "force_remove":
            cleaned2, used, err = _try_rembg(cleaned)
            if used:
                cleaned = cleaned2
                rembg_used = True
            elif err:
                warnings.append(err)

    # AMS palette: if opaque pixels already use ≤ max_colors exact RGB
    # values (flat logo art), keep them — FASTOCTREE otherwise merges small
    # but critical colors (e.g. yellow accents → neighbour). AA fringe colours
    # are snapped by measured area + RGB distance (generic, not logo-tuned).
    ca = np.array(cleaned)
    opaque = ca[:, :, 3] >= 32
    unique: dict[tuple[int, int, int], int] = {}
    for rgb in ca[opaque][:, :3]:
        key = (int(rgb[0]), int(rgb[1]), int(rgb[2]))
        unique[key] = unique.get(key, 0) + 1
    limit = max(1, min(max_colors, 4))
    if unique:
        ca, unique, fringe_notes = _snap_aa_fringe_colors(ca, unique)
        warnings.extend(fringe_notes)
    if 0 < len(unique) <= limit:
        qa = ca.copy()
        qa[ca[:, :, 3] < 32] = 0
        warnings.append(f"palette_exact:{len(unique)}_opaque_colors")
        return Image.fromarray(qa, "RGBA"), background_removed, rembg_used, warnings

    q = cleaned.quantize(colors=limit, method=Image.Quantize.FASTOCTREE)
    q_rgba = q.convert("RGBA")
    qa = np.array(q_rgba)
    qa[:, :, 3] = ca[:, :, 3]
    qa[qa[:, :, 3] < 32] = 0
    return Image.fromarray(qa, "RGBA"), background_removed, rembg_used, warnings


def _rgb_dist(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    return float(
        math.sqrt(
            (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
        )
    )


def _rgb_hue_deg(rgb: tuple[int, int, int]) -> float | None:
    r, g, b = [c / 255.0 for c in rgb]
    mx, mn = max(r, g, b), min(r, g, b)
    if mx - mn < 1e-6:
        return None  # neutral
    if mx == r:
        h = (g - b) / (mx - mn)
    elif mx == g:
        h = 2.0 + (b - r) / (mx - mn)
    else:
        h = 4.0 + (r - g) / (mx - mn)
    return (h * 60.0) % 360.0


def _hue_delta(a: float | None, b: float | None) -> float:
    if a is None or b is None:
        return 180.0
    d = abs(a - b) % 360.0
    return min(d, 360.0 - d)


def _snap_aa_fringe_colors(
    rgba: np.ndarray,
    unique: dict[tuple[int, int, int], int],
) -> tuple[np.ndarray, dict[tuple[int, int, int], int], list[str]]:
    """
    Merge minority anti-alias / compression fringe colours into larger colours
    using measured area fraction + RGB/hue distance. Near-white dust is cleared
    to transparent (not remapped onto another fringe).

    Driven by measured counts only — no brand colour tables.
    """
    warnings: list[str] = []
    if len(unique) <= 1:
        return rgba, unique, warnings
    total = sum(unique.values()) or 1
    ranked = sorted(unique.items(), key=lambda kv: -kv[1])
    # Dominant keepers: colours with meaningful share (not fringe candidates)
    keep: list[tuple[int, int, int]] = []
    remap: dict[tuple[int, int, int], tuple[int, int, int]] = {}
    clear: set[tuple[int, int, int]] = set()

    for rgb, count in ranked:
        frac = count / total
        lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
        chroma = max(rgb) - min(rgb)
        # Near-white / light-gray dust → transparent (bg already cleared)
        if frac < 0.18 and lum >= 210 and chroma < 40:
            clear.add(rgb)
            warnings.append(f"cleared_near_white_dust:{_rgb_to_hex(*rgb)}_frac={frac:.3f}")
            continue
        if not keep:
            keep.append(rgb)
            continue
        # Prefer remapping onto a large chromatic keeper (frac already implied by rank)
        nearest = min(keep, key=lambda k: _rgb_dist(rgb, k))
        dist = _rgb_dist(rgb, nearest)
        hue_d = _hue_delta(_rgb_hue_deg(rgb), _rgb_hue_deg(nearest))
        # Washed AA edge: same hue family, minority share
        washed = frac < 0.15 and hue_d <= 25.0 and dist < 160.0
        close = frac < 0.12 and dist < 90.0
        if washed or close:
            remap[rgb] = nearest
            warnings.append(
                f"snapped_aa_fringe:{_rgb_to_hex(*rgb)}→{_rgb_to_hex(*nearest)}"
                f"_frac={frac:.3f}_dist={dist:.0f}_hueΔ={hue_d:.0f}"
            )
            continue
        keep.append(rgb)

    if not remap and not clear:
        return rgba, unique, warnings

    out = rgba.copy()
    for src in clear:
        m = (
            (out[:, :, 0] == src[0])
            & (out[:, :, 1] == src[1])
            & (out[:, :, 2] == src[2])
            & (out[:, :, 3] >= 32)
        )
        out[m] = 0
    for src, dst in remap.items():
        m = (
            (out[:, :, 0] == src[0])
            & (out[:, :, 1] == src[1])
            & (out[:, :, 2] == src[2])
            & (out[:, :, 3] >= 32)
        )
        out[m, 0] = dst[0]
        out[m, 1] = dst[1]
        out[m, 2] = dst[2]
    opaque = out[:, :, 3] >= 32
    new_unique: dict[tuple[int, int, int], int] = {}
    for rgb in out[opaque][:, :3]:
        key = (int(rgb[0]), int(rgb[1]), int(rgb[2]))
        new_unique[key] = new_unique.get(key, 0) + 1
    return out, new_unique, warnings


def _sample_svg_path(
    d: str,
    *,
    chord_px: float = 0.5,
    samples_per_seg: int = 12,
) -> list[tuple[float, float]]:
    """Densify SVG path by approximate arc-length using chord spacing in px."""
    path = parse_path(d)
    if path.length() <= 0:
        pts = []
        for i in range(samples_per_seg + 1):
            p = path.point(i / samples_per_seg)
            pts.append((float(p.real), float(p.imag)))
        return pts
    length = float(path.length())
    # ~0.05 mm chord at typical px/mm; caller passes chord_px from measured scale.
    step = max(float(chord_px), 1e-3)
    n = max(samples_per_seg, int(math.ceil(length / step)) + 1)
    n = min(n, 8000)
    return [
        (float(path.point(i / n).real), float(path.point(i / n).imag))
        for i in range(n + 1)
    ]


def _path_to_polygon(d: str, *, chord_px: float = 0.5) -> Polygon | None:
    pts = _sample_svg_path(d, chord_px=chord_px)
    if len(pts) < 3:
        return None
    poly = Polygon(pts)
    if not poly.is_valid:
        poly = poly.buffer(0)
    if poly.is_empty:
        return None
    if poly.geom_type == "MultiPolygon":
        poly = max(poly.geoms, key=lambda g: g.area)
    if poly.area < 1e-6:
        return None
    return poly  # type: ignore[return-value]


def _parse_svg_color_paths(svg: str) -> list[ColorPath]:
    """Parse VTracer / SVG path elements grouped by fill color."""
    # VTracer emits plain path elements with fill="#RRGGBB"
    root = ET.fromstring(svg)
    ns = ""
    if root.tag.startswith("{"):
        ns = root.tag.split("}")[0] + "}"
    grouped: dict[str, list[Polygon]] = {}
    for el in root.iter(f"{ns}path"):
        fill = el.attrib.get("fill") or el.attrib.get("style", "")
        if "fill:" in fill and not fill.startswith("#"):
            m = re.search(r"fill:\s*(#[0-9A-Fa-f]{6})", fill)
            fill = m.group(1) if m else ""
        if not fill or fill.lower() in ("none", "transparent"):
            continue
        d = el.attrib.get("d")
        if not d:
            continue
        poly = _path_to_polygon(d, chord_px=0.5)
        if poly is None:
            continue
        hx = _hex_norm(fill)
        grouped.setdefault(hx, []).append(poly)

    colors: list[ColorPath] = []
    # Drop speckles relative to largest polygon overall (area-driven, not logo-specific)
    all_areas = []
    for polys in grouped.values():
        for p in polys:
            all_areas.append(p.area)
    min_keep = max(8.0, (max(all_areas) * 0.001) if all_areas else 8.0)
    for hx, polys in grouped.items():
        # Resolve overlaps within color via union
        merged = unary_union([p for p in polys if p.area >= min_keep] or polys)
        out_polys: list[Polygon] = []
        if merged.geom_type == "Polygon":
            out_polys = [merged]  # type: ignore[list-item]
        elif merged.geom_type == "MultiPolygon":
            out_polys = [g for g in merged.geoms if g.area >= min_keep]
        elif isinstance(merged, GeometryCollection):
            out_polys = [
                g for g in merged.geoms if isinstance(g, Polygon) and g.area >= min_keep
            ]
        if out_polys:
            colors.append(ColorPath(hex=hx, polygons=out_polys, source="vtracer"))
    # Largest first
    colors.sort(key=lambda c: sum(p.area for p in c.polygons), reverse=True)
    return colors


def _upsample_factor(
    h: int,
    w: int,
    *,
    target_min_px: int = 640,
    max_up: int = 3,
) -> int:
    """Choose integer supersample so the short side reaches ~target_min_px (cap 3×)."""
    short = max(1, min(h, w))
    if short >= target_min_px:
        return 2  # still soften pixel stairs a bit
    return int(max(2, min(max_up, math.ceil(target_min_px / short))))


def _prepare_mask_supersampled(mask: np.ndarray, up: int) -> np.ndarray:
    """Upsample + light blur + rethreshold to break pixel stair-steps before tracing."""
    u8 = (mask.astype(np.uint8) * 255)
    if up > 1:
        u8 = cv2.resize(
            u8,
            (u8.shape[1] * up, u8.shape[0] * up),
            interpolation=cv2.INTER_LINEAR,
        )
    # Sigma scales mildly with upsample so thin strokes are not erased
    sigma = 0.45 + 0.15 * max(0, up - 2)
    soft = cv2.GaussianBlur(u8, (0, 0), sigmaX=sigma)
    _, binary = cv2.threshold(soft, 127, 255, cv2.THRESH_BINARY)
    return binary


def _vtracer_config_spline() -> Any:
    """Generic VTracer spline settings — property-agnostic, not logo-tuned."""
    cfg = vtracer.Config()
    cfg.mode = "spline"
    cfg.filter_speckle = 2  # low: keep small printable details
    cfg.color_precision = 8
    cfg.layer_difference = 48
    # High threshold → only sharp real corners stay; curves become splines
    cfg.corner_threshold = 90
    cfg.length_threshold = 3.5
    cfg.max_iterations = 10
    cfg.path_precision = 3
    cfg.hierarchical = "stacked"
    cfg.splice_threshold = 45
    return cfg


def _vtracer_svg(img: Image.Image, max_colors: int) -> str:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    cfg = _vtracer_config_spline()
    try:
        cfg.max_colors = max_colors
    except Exception:
        pass
    raw = list(rgba.tobytes())
    return vtracer.convert_pixels(raw, w, h, cfg)


def _polygons_from_vtracer_svg(
    svg: str,
    *,
    scale: float,
    chord_px: float,
    min_area: float,
) -> list[Polygon]:
    """Parse spline SVG → densely sampled polygons in original pixel space."""
    root = ET.fromstring(svg)
    ns = ""
    if root.tag.startswith("{"):
        ns = root.tag.split("}")[0] + "}"
    polys: list[Polygon] = []
    for el in root.iter(f"{ns}path"):
        fill = el.attrib.get("fill") or ""
        if not fill or fill.lower() in ("none", "transparent"):
            continue
        d = el.attrib.get("d")
        if not d:
            continue
        # Sample in supersampled px, then scale back
        pts = _sample_svg_path(d, chord_px=max(chord_px * scale, 0.25))
        if len(pts) < 4:
            continue
        if scale != 1.0:
            pts = [(x / scale, y / scale) for x, y in pts]
        poly = Polygon(pts)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty:
            continue
        if poly.geom_type == "MultiPolygon":
            for g in poly.geoms:
                if g.area >= min_area:
                    polys.append(g)
        elif poly.geom_type == "Polygon" and poly.area >= min_area:
            polys.append(poly)
    return polys


def _mask_to_polygons_opencv(
    binary_u8: np.ndarray,
    *,
    scale: float,
    min_area: float,
    simplify_px: float,
) -> list[Polygon]:
    """Fallback: OpenCV contours on a supersampled binary mask."""
    contours, hierarchy = cv2.findContours(
        binary_u8, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE
    )
    if not contours or hierarchy is None:
        return []
    hier = hierarchy[0]
    polys: list[Polygon] = []
    for i, contour in enumerate(contours):
        if hier[i][3] != -1:
            continue
        if len(contour) < 3:
            continue
        exterior = [
            (float(pt[0][0]) / scale, float(pt[0][1]) / scale) for pt in contour
        ]
        holes: list[list[tuple[float, float]]] = []
        child = hier[i][2]
        while child != -1:
            hole_c = contours[child]
            if len(hole_c) >= 3:
                holes.append(
                    [
                        (float(pt[0][0]) / scale, float(pt[0][1]) / scale)
                        for pt in hole_c
                    ]
                )
            child = hier[child][0]
        poly = Polygon(exterior, holes)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty:
            continue
        candidates = [poly] if poly.geom_type == "Polygon" else list(poly.geoms)
        for g in candidates:
            if g.area < min_area:
                continue
            g2 = g.simplify(simplify_px, preserve_topology=True)
            if g2.is_empty:
                continue
            if g2.geom_type == "MultiPolygon":
                g2 = max(g2.geoms, key=lambda x: x.area)
            if g2.geom_type == "Polygon" and g2.area >= min_area:
                polys.append(g2)
    return polys


def _mask_pixel_area(mask: np.ndarray) -> float:
    return float(np.count_nonzero(mask))


def _mask_to_polygons(
    mask: np.ndarray,
    *,
    chord_px: float = 0.5,
    min_area: float = 8.0,
    rgb: tuple[int, int, int] = (0, 0, 0),
) -> tuple[list[Polygon], str]:
    """
    Trace a binary color mask into smooth closed polygons.

    Generic pipeline (no logo-specific branches):
      1) supersample mask (size-driven)
      2) VTracer spline mode on single-color RGBA
      3) dense arc-length sampling (~chord_px)
      4) OpenCV fallback on the same supersampled mask when splines
         over-fill, explode into speckles, or fail
    """
    h, w = mask.shape[:2]
    mask_px = _mask_pixel_area(mask)
    if mask_px < 1:
        return [], "mask"
    # Morphological open removes single-pixel compression dust.
    u8 = (mask.astype(np.uint8) * 255)
    kernel = np.ones((2, 2), np.uint8)
    u8 = cv2.morphologyEx(u8, cv2.MORPH_OPEN, kernel)
    # Component count = complexity proxy (photos/gradients → many islands).
    n_cc = int(cv2.connectedComponents(u8)[0]) - 1
    if n_cc > 48:
        # Merge speckles before trace (still size-agnostic: 2px close).
        u8 = cv2.morphologyEx(u8, cv2.MORPH_CLOSE, kernel)
        n_cc = int(cv2.connectedComponents(u8)[0]) - 1
    mask = u8 > 0
    mask_px = _mask_pixel_area(mask)
    if mask_px < 1:
        return [], "mask"
    # Cap supersample harder on complex masks (latency budget).
    if n_cc > 24:
        up = 1
        binary = (mask.astype(np.uint8) * 255)
    else:
        up = _upsample_factor(h, w, max_up=3)
        binary = _prepare_mask_supersampled(mask, up)
    # Single-color RGBA for VTracer (transparent outside)
    rgba = np.zeros((binary.shape[0], binary.shape[1], 4), dtype=np.uint8)
    rgba[binary > 0] = (rgb[0], rgb[1], rgb[2], 255)
    source = "mask"
    polys: list[Polygon] = []
    # Skip VTracer when the mask is a speckled photo region — OpenCV on the
    # supersampled binary is faster and more stable for printable solids.
    use_vtracer = n_cc <= 32
    if use_vtracer:
        try:
            cfg = _vtracer_config_spline()
            sh, sw = binary.shape[:2]
            cfg.filter_speckle = int(max(2, min(64, 0.0002 * sh * sw)))
            try:
                cfg.max_colors = 2
            except Exception:
                pass
            svg = vtracer.convert_pixels(
                list(rgba.tobytes()), rgba.shape[1], rgba.shape[0], cfg
            )
            polys = _polygons_from_vtracer_svg(
                svg, scale=float(up), chord_px=chord_px, min_area=min_area
            )
            if polys:
                total_area = sum(float(p.area) for p in polys)
                over_fill = total_area > mask_px * 2.5
                speckly = len(polys) > max(40, mask_px / 20.0)
                if over_fill or speckly:
                    polys = []
                else:
                    source = "vtracer"
        except Exception:
            polys = []
    if not polys:
        # Chord-aware simplify on fallback: keep ~0.5× chord as simplify eps
        # Complex photo masks: larger simplify for latency + printability.
        simp = max(chord_px * (1.2 if n_cc > 24 else 0.5), 0.05)
        polys = _mask_to_polygons_opencv(
            binary,
            scale=float(up),
            min_area=min_area * (2.0 if n_cc > 24 else 1.0),
            simplify_px=simp,
        )
        source = "mask"
    # Keep dominant area coverage — drop micro-islands that explode mesh time
    if len(polys) > 48:
        polys = sorted(polys, key=lambda p: p.area, reverse=True)
        total = sum(p.area for p in polys) or 1.0
        kept = []
        acc = 0.0
        for p in polys:
            kept.append(p)
            acc += p.area
            if acc / total >= 0.97 and len(kept) >= 8:
                break
            if len(kept) >= 48:
                break
        polys = kept
    return polys, source


def _vectorize_per_color(
    img: Image.Image,
    max_colors: int,
    *,
    chord_px: float = 0.5,
) -> tuple[list[ColorPath], str]:
    """Per-color masks → spline-traced closed polygons (generic for any artwork)."""
    arr = np.array(img.convert("RGBA"))
    h, w = arr.shape[:2]
    counts: dict[tuple[int, int, int], int] = {}
    for y in range(h):
        for x in range(w):
            if arr[y, x, 3] < 128:
                continue
            key = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
            counts[key] = counts.get(key, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: -kv[1])[:max_colors]
    # Speckle floor from measured opaque area (not a fixed logo constant)
    opaque_px = sum(counts.values()) or 1
    min_area = max(4.0, opaque_px * 0.0004)
    colors: list[ColorPath] = []
    svg_parts: list[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">',
    ]
    for rgb, _cnt in ranked:
        m = (
            (arr[:, :, 0] == rgb[0])
            & (arr[:, :, 1] == rgb[1])
            & (arr[:, :, 2] == rgb[2])
            & (arr[:, :, 3] >= 128)
        )
        hx = _rgb_to_hex(*rgb)
        polys, source = _mask_to_polygons(
            m, chord_px=chord_px, min_area=min_area, rgb=rgb
        )
        if not polys:
            continue
        colors.append(ColorPath(hex=hx, polygons=polys, source=source))
        for poly in polys:
            def ring_to_d(ring) -> str:
                pts = list(ring.coords)
                if len(pts) < 2:
                    return ""
                d = f"M{pts[0][0]:.2f},{pts[0][1]:.2f}"
                for x, y in pts[1:]:
                    d += f" L{x:.2f},{y:.2f}"
                return d + " Z"
            d = ring_to_d(poly.exterior)
            for hole in poly.interiors:
                d += " " + ring_to_d(hole)
            svg_parts.append(f'<path d="{d}" fill="{hx}" fill-rule="evenodd"/>')
    svg_parts.append("</svg>")
    colors.sort(key=lambda c: sum(p.area for p in c.polygons), reverse=True)
    return colors, "\n".join(svg_parts)


def _parse_native_svg(svg_text: str) -> tuple[list[ColorPath], int, int, list[str]]:
    """Preserve original SVG path geometry when possible."""
    warnings: list[str] = []
    root = ET.fromstring(svg_text)
    # width/height
    def _dim(val: str | None, fallback: float) -> float:
        if not val:
            return fallback
        m = re.match(r"([0-9.]+)", val)
        return float(m.group(1)) if m else fallback

    vb = root.attrib.get("viewBox")
    if vb:
        parts = [float(x) for x in vb.replace(",", " ").split()]
        w, h = parts[2], parts[3]
    else:
        w = _dim(root.attrib.get("width"), 100)
        h = _dim(root.attrib.get("height"), 100)

    colors = _parse_svg_color_paths(svg_text)
    for c in colors:
        c.source = "svg"
    if not colors:
        warnings.append("svg_no_filled_paths")
    return colors, int(w), int(h), warnings


def _flag_small_features(
    colors: list[ColorPath],
    *,
    px_per_mm: float,
    min_feature_mm: float,
) -> list[str]:
    warnings: list[str] = []
    min_area = (min_feature_mm * px_per_mm) ** 2
    for c in colors:
        for i, p in enumerate(c.polygons):
            if p.area < min_area:
                warnings.append(
                    f"small_feature:{c.hex}#{i} area_px={p.area:.1f} "
                    f"(min~{min_area:.1f} for {min_feature_mm}mm)"
                )
            # Thinness proxy: area / perimeter
            per = p.length
            if per > 0:
                thickness = 4 * p.area / per  # rough
                if thickness < min_feature_mm * px_per_mm * 0.5:
                    warnings.append(
                        f"thin_feature:{c.hex}#{i} thickness_px~{thickness:.1f}"
                    )
    return warnings


def _make_quantized_array(img: Image.Image) -> np.ndarray:
    return np.array(img.convert("RGBA"), dtype=np.uint8)


def vectorize_artwork(
    source: str | Path | Image.Image | bytes,
    *,
    max_colors: int = 4,
    bg_mode: BgMode = "auto",
    min_feature_mm: float = 0.6,
    target_width_mm: float = 40.0,
    filename_hint: str | None = None,
) -> VectorizeResult:
    """
    Vectorize raster or SVG artwork into per-color closed polygons.

    ``bg_mode``:
      - auto: bypass rembg/flood when transparent cutout or SVG paths exist;
        otherwise strip solid backdrops (never keep backdrop as silhouette)
      - force_remove: always strip + attempt rembg
      - preserve: keep pixels as-is (manual override for intentional white plates)
    """
    warnings: list[str] = []
    rembg_used = False
    background_removed = False
    original_preserved = False
    svg_out = ""
    colors: list[ColorPath] = []
    w = h = 0
    quantized = np.zeros((1, 1, 4), dtype=np.uint8)

    # --- SVG path ---
    is_svg = False
    svg_text: str | None = None
    if isinstance(source, (str, Path)):
        path = Path(source)
        filename_hint = filename_hint or path.name
        if path.suffix.lower() == ".svg" or (filename_hint or "").lower().endswith(".svg"):
            svg_text = path.read_text(encoding="utf-8")
            is_svg = True
    elif isinstance(source, bytes) and (filename_hint or "").lower().endswith(".svg"):
        svg_text = source.decode("utf-8", errors="replace")
        is_svg = True
    elif isinstance(source, str) and source.lstrip().startswith("<svg"):
        svg_text = source
        is_svg = True

    if is_svg and svg_text:
        colors, w, h, wsvg = _parse_native_svg(svg_text)
        warnings.extend(wsvg)
        svg_out = svg_text
        original_preserved = bool(colors)
        # Rasterize for diagnostics / quantized preview via VTracer fallback if empty
        if not colors:
            warnings.append("svg_paths_unusable_falling_back_to_raster")
            # Render nothing — require caller to supply raster; create blank
            img = Image.new("RGBA", (max(w, 8), max(h, 8)), (0, 0, 0, 0))
        else:
            # Build quantized raster from polygons for diagnostics
            img = Image.new("RGBA", (max(w, 8), max(h, 8)), (0, 0, 0, 0))
            # Optional: leave empty raster; diagnostics use SVG
            quantized = _make_quantized_array(img)
            px_per_mm = w / max(target_width_mm, 1e-3)
            warnings.extend(
                _flag_small_features(colors, px_per_mm=px_per_mm, min_feature_mm=min_feature_mm)
            )
            return VectorizeResult(
                width_px=w,
                height_px=h,
                colors=colors,
                svg=svg_out,
                quantized_rgba=quantized,
                original_preserved=True,
                background_removed=False,
                rembg_used=False,
                warnings=warnings,
                diagnostics={"source": "svg", "bg_mode": bg_mode},
            )

    # --- Raster path ---
    if isinstance(source, Image.Image):
        img_in = source
    elif isinstance(source, (str, Path)):
        img_in = Image.open(source)
    elif isinstance(source, bytes):
        from io import BytesIO

        img_in = Image.open(BytesIO(source))
    else:
        raise TypeError(f"unsupported artwork source type: {type(source)}")

    prepared, background_removed, rembg_used, wprep = _prepare_raster(
        img_in, bg_mode=bg_mode, max_colors=max_colors
    )
    warnings.extend(wprep)
    w0, h0 = prepared.size
    # Working-resolution cap (latency): segment/trace at ≤640px on the long
    # side, then scale polygons back to the original pixel frame. Contour
    # chord error still targets ~0.05 mm in original space.
    work_scale = 1.0
    long0 = max(w0, h0)
    max_work = 640
    if long0 > max_work:
        work_scale = max_work / float(long0)
        nw, nh = max(8, int(round(w0 * work_scale))), max(8, int(round(h0 * work_scale)))
        prepared_work = prepared.resize((nw, nh), Image.Resampling.BILINEAR)
        warnings.append(f"working_resolution:{w0}x{h0}→{nw}x{nh}")
    else:
        prepared_work = prepared
    w, h = prepared.size
    quantized = _make_quantized_array(prepared)

    # Chord error from measured scale: ~0.05 mm in *working* pixel space,
    # so after scale-up chords remain ~0.05 mm in original/print space.
    px_per_mm_est = w / max(target_width_mm, 1e-3)
    chord_px_work = max(0.25, 0.05 * px_per_mm_est * work_scale)

    # Per-color spline trace (supersampled masks). Full-image stacked VTracer
    # otherwise lets a base fill swallow nested lettering on multi-color art.
    colors, svg_out = _vectorize_per_color(
        prepared_work, max_colors=max_colors, chord_px=chord_px_work
    )
    if work_scale != 1.0 and colors:
        inv = 1.0 / work_scale
        scaled: list[ColorPath] = []
        for c in colors:
            polys = []
            for p in c.polygons:
                g = affinity.scale(p, xfact=inv, yfact=inv, origin=(0, 0))
                if g.geom_type == "Polygon" and g.area > 1e-6:
                    polys.append(g)
                elif g.geom_type == "MultiPolygon":
                    polys.extend([x for x in g.geoms if x.area > 1e-6])
            if polys:
                scaled.append(ColorPath(hex=c.hex, polygons=polys, source=c.source))
        colors = scaled
    if not colors:
        warnings.append("vtracer_produced_no_polygons")

    # Exclusive only among non-base colors sharing XY (keep nested marks on base).
    if len(colors) > 1:
        base = colors[0]
        others = colors[1:]
        claimed = None
        exclusive_others: list[ColorPath] = []
        for c in others:
            geom = unary_union(c.polygons)
            if claimed is not None:
                geom = geom.difference(claimed)
            if geom.is_empty:
                warnings.append(f"color_fully_overlapped:{c.hex}")
                continue
            polys: list[Polygon] = []
            if geom.geom_type == "Polygon":
                polys = [geom]  # type: ignore[list-item]
            elif geom.geom_type == "MultiPolygon":
                polys = [g for g in geom.geoms if g.area > 1e-4]
            if not polys:
                continue
            exclusive_others.append(ColorPath(hex=c.hex, polygons=polys, source=c.source))
            claimed = geom if claimed is None else unary_union([claimed, geom])
        colors = [base] + exclusive_others

    # Drop leftover near-white fringe colours after bg removal (checker canvases /
    # anti-aliased white plate dust) when a saturated subject dominates.
    if background_removed and len(colors) > 1:
        def _lum_chroma(hx: str) -> tuple[float, float]:
            h = hx.lstrip("#")
            r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            chroma = max(r, g, b) - min(r, g, b)
            return lum, float(chroma)

        areas = [sum(p.area for p in c.polygons) for c in colors]
        total = sum(areas) or 1.0
        kept: list[ColorPath] = []
        for c, a in zip(colors, areas):
            lum, chroma = _lum_chroma(c.hex)
            frac = a / total
            # Near-white, low-chroma, minority → fringe, not intentional artwork
            if lum >= 220 and chroma < 30 and frac < 0.25:
                warnings.append(f"dropped_near_white_fringe:{c.hex}_frac={frac:.2f}")
                continue
            kept.append(c)
        if kept:
            colors = kept

    px_per_mm = w / max(target_width_mm, 1e-3)
    warnings.extend(
        _flag_small_features(colors, px_per_mm=px_per_mm, min_feature_mm=min_feature_mm)
    )

    return VectorizeResult(
        width_px=w,
        height_px=h,
        colors=colors,
        svg=svg_out,
        quantized_rgba=quantized,
        original_preserved=original_preserved,
        background_removed=background_removed,
        rembg_used=rembg_used,
        warnings=warnings,
        diagnostics={
            "source": "raster",
            "bg_mode": bg_mode,
            "max_colors": max_colors,
            "opaque_px": int((quantized[:, :, 3] >= 128).sum()),
        },
    )


def exterior_union(colors: list[ColorPath]) -> Polygon | MultiPolygon | None:
    """Union of all color polygons — subject silhouette (never background)."""
    polys: list[Polygon] = []
    for c in colors:
        polys.extend(c.polygons)
    if not polys:
        return None
    u = unary_union(polys)
    if u.is_empty:
        return None
    return u  # type: ignore[return-value]
