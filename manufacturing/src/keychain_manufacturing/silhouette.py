"""Subject-shaped silhouette extraction and keyring boss placement.

Keychains are NOT generic plaques: the body outline follows the artwork
subject (largest opaque contour), with an outward border, automatic ring
boss, and clear validation failures for disconnected / thin geometry.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import cv2
import numpy as np
from shapely.affinity import scale, translate
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union
from shapely.validation import make_valid

from keychain_manufacturing.models import (
    KEYCHAIN_HOLE_DIAMETER_MM,
    KEYCHAIN_MAX_BOUND_MM,
    KEYCHAIN_RING_WALL_MM,
    HoleSpec,
    Tolerances,
)


class SilhouetteError(ValueError):
    """Raised when silhouette geometry cannot be manufactured safely."""


@dataclass
class SilhouetteResult:
    """2D silhouette in mm, centered near origin, ready for extrusion."""

    subject: Polygon
    body: Polygon  # subject + outward border (+ optional ring boss union)
    hole: HoleSpec
    ring_boss: Polygon | None = None
    nameplate: Polygon | None = None
    width_mm: float = 0.0
    height_mm: float = 0.0
    warnings: list[str] = field(default_factory=list)
    holes_preserved: int = 0


# P1S textured PEI usable area (matches plate.py defaults)
P1S_PLATE_WIDTH_MM = 256.0
P1S_PLATE_DEPTH_MM = 256.0
# Product bounding box: design scales to fit within this (owner-locked)
P1S_MAX_KEYCHAIN_MM = KEYCHAIN_MAX_BOUND_MM
P1S_MIN_KEYCHAIN_MM = 18.0
DEFAULT_HOLE_DIAMETER_MM = KEYCHAIN_HOLE_DIAMETER_MM
DEFAULT_RING_WALL_MM = KEYCHAIN_RING_WALL_MM


def opaque_mask_from_rgba(rgba: np.ndarray, alpha_threshold: int = 128) -> np.ndarray:
    """Boolean mask of opaque pixels from HxWx4 uint8 array."""
    if rgba.ndim != 3 or rgba.shape[2] < 4:
        raise SilhouetteError("silhouette requires RGBA artwork with alpha channel")
    return rgba[:, :, 3] >= alpha_threshold


def opaque_mask_from_layers(layers_masks: list[np.ndarray]) -> np.ndarray:
    if not layers_masks:
        raise SilhouetteError("no artwork layers for silhouette")
    mask = np.zeros_like(layers_masks[0], dtype=bool)
    for m in layers_masks:
        mask |= m.astype(bool)
    return mask


def extract_silhouette_polygon(
    mask: np.ndarray,
    width_mm: float,
    height_mm: float,
    *,
    simplify_mm: float = 0.12,
    smooth_mm: float = 0.25,
    min_hole_area_mm2: float = 2.0,
    min_component_area_ratio: float = 0.08,
) -> tuple[Polygon, list[str]]:
    """Largest opaque contour → Shapely polygon in mm (centered).

    Preserves significant interior holes. Raises SilhouetteError on failure.
    """
    warnings: list[str] = []
    if mask is None or not np.any(mask):
        raise SilhouetteError("silhouette mask is empty — artwork has no opaque subject")

    u8 = (mask.astype(np.uint8) * 255)
    # Morph close to bridge small gaps between lobes (toes, leaves) without
    # swallowing intended interior holes of meaningful size.
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    u8 = cv2.morphologyEx(u8, cv2.MORPH_CLOSE, k)

    contours, hierarchy = cv2.findContours(u8, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if not contours or hierarchy is None:
        raise SilhouetteError("no contours found in artwork silhouette")

    h, w = mask.shape[:2]
    sx = width_mm / float(w)
    sy = height_mm / float(h)
    px_area_to_mm2 = sx * sy

    hier = hierarchy[0]

    def contour_to_ring(contour: np.ndarray) -> list[tuple[float, float]] | None:
        pts = contour.reshape(-1, 2).astype(float)
        if len(pts) < 3:
            return None
        xs = pts[:, 0] * sx - width_mm / 2.0
        ys = (h - pts[:, 1]) * sy - height_mm / 2.0
        coords = list(zip(xs.tolist(), ys.tolist(), strict=False))
        if coords[0] != coords[-1]:
            coords.append(coords[0])
        if len(coords) < 4:
            return None
        return coords

    # Collect top-level (parent == -1) exteriors
    exteriors: list[tuple[int, float, Polygon]] = []
    for i, c in enumerate(contours):
        if hier[i][3] != -1:
            continue
        ring = contour_to_ring(c)
        if ring is None:
            continue
        poly = Polygon(ring)
        if not poly.is_valid:
            poly = make_valid(poly)
        if poly.is_empty:
            continue
        if poly.geom_type == "MultiPolygon":
            # Take largest piece of this contour
            poly = max(poly.geoms, key=lambda g: g.area)
        if poly.area < 1e-4:
            continue
        exteriors.append((i, float(poly.area), poly))

    if not exteriors:
        raise SilhouetteError("no valid exterior silhouette contour")

    exteriors.sort(key=lambda t: t[1], reverse=True)
    largest_idx, largest_area, subject = exteriors[0]

    # Reject / warn on disconnected secondary pieces
    secondary = [e for e in exteriors[1:] if e[1] >= largest_area * min_component_area_ratio]
    if secondary:
        raise SilhouetteError(
            f"disconnected silhouette pieces detected ({1 + len(secondary)} large components). "
            "Use a single connected subject outline."
        )
    for e in exteriors[1:]:
        if e[1] > 1e-3:
            warnings.append(
                f"small disconnected component (~{e[1]:.1f} mm²) ignored; "
                "only the largest subject outline is used"
            )

    # Attach significant holes from children of largest exterior
    holes: list[list[tuple[float, float]]] = []
    child = hier[largest_idx][2]
    while child != -1:
        hole_ring = contour_to_ring(contours[child])
        if hole_ring is not None:
            hp = Polygon(hole_ring)
            if not hp.is_valid:
                hp = make_valid(hp)
            if not hp.is_empty and hp.area * px_area_to_mm2 >= min_hole_area_mm2 * 0.01:
                # Contour area is already in mm² after coord transform
                if hp.area >= min_hole_area_mm2:
                    holes.append(list(hp.exterior.coords))
                else:
                    warnings.append(
                        f"tiny interior hole (~{hp.area:.2f} mm²) filled for printability"
                    )
        child = hier[child][0]

    if holes:
        subject = Polygon(list(subject.exterior.coords), holes=holes)
        if not subject.is_valid:
            subject = make_valid(subject)
        if subject.geom_type == "MultiPolygon":
            subject = max(subject.geoms, key=lambda g: g.area)

    # Smooth then simplify (closing also reconnects near-touching lobes)
    if smooth_mm > 0:
        subject = subject.buffer(smooth_mm).buffer(-smooth_mm)
        if subject.is_empty:
            raise SilhouetteError("silhouette vanished during smoothing")
        if subject.geom_type == "MultiPolygon":
            # Prefer reconnect: larger smooth, else fail on truly separate pieces
            subject = subject.buffer(smooth_mm * 1.5).buffer(-smooth_mm * 1.5)
            if subject.geom_type == "MultiPolygon":
                pieces = sorted(subject.geoms, key=lambda g: g.area, reverse=True)
                if len(pieces) > 1 and pieces[1].area >= pieces[0].area * min_component_area_ratio:
                    raise SilhouetteError(
                        f"disconnected silhouette pieces detected ({len(pieces)} large components). "
                        "Use a single connected subject outline."
                    )
                subject = pieces[0]
    if simplify_mm > 0:
        subject = subject.simplify(simplify_mm, preserve_topology=True)
        if subject.is_empty or subject.geom_type != "Polygon":
            if isinstance(subject, MultiPolygon) and len(subject.geoms):
                subject = max(subject.geoms, key=lambda g: g.area)
            else:
                raise SilhouetteError("silhouette invalid after simplify")

    if not subject.is_valid:
        subject = make_valid(subject)
        if subject.geom_type != "Polygon":
            if isinstance(subject, MultiPolygon) and len(subject.geoms):
                subject = max(subject.geoms, key=lambda g: g.area)
            else:
                raise SilhouetteError("silhouette not a single polygon after repair")

    if subject.area < 20:
        raise SilhouetteError(f"silhouette area too small ({subject.area:.1f} mm²)")

    return subject, warnings


def fit_polygon_to_bounds(
    poly: Polygon,
    target_width_mm: float,
    target_height_mm: float,
    *,
    margin_mm: float = 0.0,
) -> Polygon:
    """Uniformly scale + center polygon to fit inside target box."""
    minx, miny, maxx, maxy = poly.bounds
    bw = max(maxx - minx, 1e-6)
    bh = max(maxy - miny, 1e-6)
    avail_w = max(target_width_mm - 2 * margin_mm, 1.0)
    avail_h = max(target_height_mm - 2 * margin_mm, 1.0)
    s = min(avail_w / bw, avail_h / bh)
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    scaled = scale(poly, xfact=s, yfact=s, origin=(cx, cy))
    return _center_polygon(scaled)


def _center_polygon(poly: Polygon) -> Polygon:
    minx, miny, maxx, maxy = poly.bounds
    return translate(poly, xoff=-(minx + maxx) / 2.0, yoff=-(miny + maxy) / 2.0)


def apply_body_border(subject: Polygon, border_mm: float) -> Polygon:
    """Outward offset so the body has a printable wall/border around artwork."""
    if border_mm <= 0:
        return subject
    body = subject.buffer(border_mm, join_style=1, quad_segs=16)
    if body.is_empty:
        raise SilhouetteError("body empty after border offset")
    if body.geom_type == "MultiPolygon":
        # Border should not reconnect distant pieces; if it does, fail clearly
        pieces = sorted(body.geoms, key=lambda g: g.area, reverse=True)
        if len(pieces) > 1 and pieces[1].area > pieces[0].area * 0.05:
            raise SilhouetteError(
                "border offset produced multiple body pieces — subject outline is fragmented"
            )
        body = pieces[0]
    if not body.is_valid:
        body = make_valid(body)
        if body.geom_type == "MultiPolygon":
            body = max(body.geoms, key=lambda g: g.area)
    return body


def min_local_width_mm(poly: Polygon, samples: int = 64) -> float:
    """Approximate minimum corridor width via raster distance transform.

    Uses medial-ridge samples (local maxima of distance-to-boundary) so
    near-edge grid hits do not report bogus near-zero widths.
    """
    if poly.is_empty or poly.area < 1e-6:
        return 0.0

    minx, miny, maxx, maxy = poly.bounds
    pad = 1.0
    # ~0.25 mm per pixel
    px_per_mm = 4.0
    w = max(16, int(math.ceil((maxx - minx + 2 * pad) * px_per_mm)))
    h = max(16, int(math.ceil((maxy - miny + 2 * pad) * px_per_mm)))
    # Cap raster size
    scale = 1.0
    if w * h > 512 * 512:
        scale = (512 * 512) / (w * h)
        w = max(16, int(w * scale**0.5))
        h = max(16, int(h * scale**0.5))
        px_per_mm = w / (maxx - minx + 2 * pad)

    mask = np.zeros((h, w), dtype=np.uint8)
    # Draw filled polygon via OpenCV
    def to_px(x: float, y: float) -> tuple[int, int]:
        px = int(round((x - minx + pad) * px_per_mm))
        py = int(round((maxy + pad - y) * px_per_mm))
        return px, py

    exterior = np.array([to_px(x, y) for x, y in poly.exterior.coords], dtype=np.int32)
    cv2.fillPoly(mask, [exterior], 255)
    for interior in poly.interiors:
        hole = np.array([to_px(x, y) for x, y in interior.coords], dtype=np.int32)
        cv2.fillPoly(mask, [hole], 0)

    if not np.any(mask):
        return 0.0

    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    # Ridge samples: local maxima of distance
    kernel = np.ones((3, 3), dtype=np.uint8)
    dilated = cv2.dilate(dist, kernel)
    ridges = (dist > 0.75) & (dist + 1e-6 >= dilated)
    vals = dist[ridges]
    if vals.size == 0:
        vals = dist[dist > 0]
    if vals.size == 0:
        return 0.0
    # Convert pixels → mm diameter; use 5th percentile of ridges to ignore tips dust
    widths_px = 2.0 * vals
    width_mm = float(np.percentile(widths_px, 5)) / px_per_mm
    return width_mm


def thicken_for_min_feature(poly: Polygon, min_feature_mm: float) -> Polygon:
    """Morphological close in polygon space so corridors meet min feature width."""
    if min_feature_mm <= 0 or poly.is_empty:
        return poly
    r = min_feature_mm / 2.0
    closed = poly.buffer(r, join_style=1, quad_segs=12).buffer(-r, join_style=1, quad_segs=12)
    if closed.is_empty:
        return poly
    if closed.geom_type == "MultiPolygon":
        closed = max(closed.geoms, key=lambda g: g.area)
    if not closed.is_valid:
        closed = make_valid(closed)
        if closed.geom_type == "MultiPolygon":
            closed = max(closed.geoms, key=lambda g: g.area)
    return closed if closed.geom_type == "Polygon" else poly


def normalize_ring_side(side: str | None, x_bias: float = 0.0) -> str:
    """Map UI / legacy placement strings to ``left`` | ``top`` | ``right``."""
    key = (side or "").lower().replace(" ", "_").replace("-", "_")
    if key in ("left", "left_side", "side_left", "top_left", "topleft"):
        return "left"
    if key in ("right", "right_side", "side_right", "top_right", "topright"):
        return "right"
    if key in ("top", "top_center", "topcenter", "center"):
        return "top"
    # No explicit side: legacy horizontal bias maps left/right
    if x_bias <= -0.35:
        return "left"
    if x_bias >= 0.35:
        return "right"
    return "top"


def place_ring_boss(
    body: Polygon,
    *,
    hole_diameter_mm: float,
    min_wall_mm: float,
    boss_extra_mm: float = 0.0,
    x_bias: float = 0.0,
    side: str | None = None,
) -> tuple[Polygon, HoleSpec, Polygon]:
    """Add a printable ring tab and return hole spec.

    Rebuilds attachment from scratch (union of body + circular boss). Previous
    attachments must not be passed in — callers always start from clean body.

    ``side`` is ``left`` | ``top`` | ``right`` (aliases accepted). Boss OD is at
    least ``hole_diameter_mm + 2 * min_wall_mm`` (5 mm hole + 3 mm wall → ≥11 mm).
    """
    if body.is_empty or body.geom_type != "Polygon":
        raise SilhouetteError("cannot place ring boss on empty/non-polygon body")

    hole_r = hole_diameter_mm / 2.0
    if hole_r <= 0:
        raise SilhouetteError("hole diameter must be positive")
    if min_wall_mm <= 0:
        raise SilhouetteError("ring boss wall must be positive")

    ring_side = normalize_ring_side(side, x_bias)

    # Boss OD ≥ hole + 2×wall (11 mm for 5+3); small pad keeps erosion checks stable
    pad = max(0.2, boss_extra_mm)
    boss_r = hole_r + min_wall_mm + pad
    needed = hole_r + min_wall_mm

    def wall_ok(merged: Polygon, hx: float, hy: float) -> bool:
        pt = Point(hx, hy)
        if not merged.contains(pt):
            return False
        dist = merged.exterior.distance(pt)
        for interior in getattr(merged, "interiors", ()):
            dist = min(dist, LineString(interior.coords).distance(pt))
        return dist + 1e-3 >= needed

    coords = list(body.exterior.coords)
    minx, miny, maxx, maxy = body.bounds
    span_x = max(maxx - minx, 1e-6)
    span_y = max(maxy - miny, 1e-6)
    cx_body = (minx + maxx) / 2.0
    cy_body = (miny + maxy) / 2.0
    half_w = span_x / 2.0
    prefer_x = cx_body + max(-1.0, min(1.0, x_bias)) * half_w * 0.45

    if ring_side == "left":
        band = minx + 0.28 * span_x
        candidates = [c for c in coords if c[0] <= band] or coords
        candidates.sort(key=lambda c: (c[0], abs(c[1] - cy_body)))
        outward = (-1.0, 0.0)
        score_fn = lambda hx, hy: -hx - 0.08 * abs(hy - cy_body)
    elif ring_side == "right":
        band = maxx - 0.28 * span_x
        candidates = [c for c in coords if c[0] >= band] or coords
        candidates.sort(key=lambda c: (-c[0], abs(c[1] - cy_body)))
        outward = (1.0, 0.0)
        score_fn = lambda hx, hy: hx - 0.08 * abs(hy - cy_body)
    else:
        top_band = maxy - 0.25 * span_y
        candidates = [c for c in coords if c[1] >= top_band] or coords
        candidates.sort(key=lambda c: (abs(c[0] - prefer_x), -c[1]))
        outward = (0.0, 1.0)
        score_fn = lambda hx, hy: hy - 0.15 * abs(hx - prefer_x)

    best: tuple[Polygon, HoleSpec, Polygon, float] | None = None
    centroid = body.centroid

    for px, py in candidates[:40]:
        if ring_side == "top":
            vx, vy = px - centroid.x, py - centroid.y
            norm = (vx * vx + vy * vy) ** 0.5
            if norm < 1e-6:
                ux, uy = 0.0, 1.0
            else:
                ux, uy = vx / norm, vy / norm
        else:
            ux, uy = outward

        for out in (0.35, 0.55, 0.75, 0.95, 1.1):
            hx = px + ux * (boss_r * out * (0.5 if ring_side == "top" else 0.85))
            hy = py + uy * (boss_r * out * (1.0 if ring_side == "top" else 0.85))
            if ring_side == "top":
                hy = max(hy, maxy + min_wall_mm * 0.15)
            elif ring_side == "left":
                hx = min(hx, minx - min_wall_mm * 0.1)
            else:
                hx = max(hx, maxx + min_wall_mm * 0.1)

            boss = Point(hx, hy).buffer(boss_r, quad_segs=32)
            # Soft blend: small capsule neck from rim toward boss center
            neck = Point(px, py).buffer(boss_r * 0.72, quad_segs=24)
            merged = unary_union([body, boss, neck])
            if merged.geom_type == "MultiPolygon":
                merged = max(merged.geoms, key=lambda g: g.area)
            if not wall_ok(merged, hx, hy):
                continue
            score = score_fn(hx, hy)
            hole_spec = HoleSpec(
                x_mm=float(hx), y_mm=float(hy), diameter_mm=hole_diameter_mm
            )
            if best is None or score > best[3]:
                best = (merged, hole_spec, boss, score)

    if best is None:
        # Deterministic fallback attachment on the requested side
        if ring_side == "left":
            hx, hy = minx - boss_r * 0.55, cy_body
        elif ring_side == "right":
            hx, hy = maxx + boss_r * 0.55, cy_body
        else:
            hx, hy = cx_body, maxy + boss_r * 0.55
        boss = Point(hx, hy).buffer(boss_r, quad_segs=32)
        neck = Point(
            minx if ring_side == "left" else maxx if ring_side == "right" else hx,
            cy_body if ring_side != "top" else maxy,
        ).buffer(boss_r * 0.72, quad_segs=24)
        merged = unary_union([body, boss, neck])
        if merged.geom_type == "MultiPolygon":
            merged = max(merged.geoms, key=lambda g: g.area)
        if not wall_ok(merged, hx, hy):
            raise SilhouetteError(
                "could not place keyring hole with required wall clearance — "
                "try a larger size or simpler outline"
            )
        hole_spec = HoleSpec(x_mm=float(hx), y_mm=float(hy), diameter_mm=hole_diameter_mm)
        return merged, hole_spec, boss

    return best[0], best[1], best[2]


def fit_text_in_silhouette(
    body: Polygon,
    content: str,
    *,
    preferred_font_mm: float,
    min_font_mm: float,
    pad_mm: float = 1.5,
) -> tuple[float, float, float]:
    """Return (font_size_mm, x_mm, y_mm) to place text inside the silhouette.

    Uses the largest inscribed axis-aligned box heuristic near the centroid.
    """
    if not content.strip():
        return preferred_font_mm, 0.0, 0.0

    # Shrink body for padding / hole avoidance
    inset = body.buffer(-pad_mm)
    if inset.is_empty:
        inset = body
    if inset.geom_type == "MultiPolygon":
        inset = max(inset.geoms, key=lambda g: g.area)

    cx, cy = inset.centroid.x, inset.centroid.y
    # Estimate available width/height via rays
    minx, miny, maxx, maxy = inset.bounds
    avail_w = max(maxx - minx, 1.0)
    avail_h = max(maxy - miny, 1.0)

    # Approximate text aspect: ~0.6 * len chars wide relative to height
    n = max(len(content.strip()), 1)
    aspect = 0.55 * n

    font = preferred_font_mm
    while font >= min_font_mm - 1e-6:
        tw = font * aspect
        th = font * 1.15
        if tw <= avail_w * 0.9 and th <= avail_h * 0.45:
            # Place slightly below centroid so ring boss / top art has room
            y = cy - avail_h * 0.12
            # Ensure center point is inside
            if inset.contains(Point(cx, y)) or body.contains(Point(cx, y)):
                return font, float(cx), float(y)
        font -= 0.25

    return max(min_font_mm, 2.0), float(cx), float(cy)


def validate_silhouette_printability(
    body: Polygon,
    hole: HoleSpec,
    tolerances: Tolerances,
    *,
    max_width_mm: float = P1S_MAX_KEYCHAIN_MM,
    max_height_mm: float = P1S_MAX_KEYCHAIN_MM,
) -> list[str]:
    """Return hard validation errors (empty list = ok)."""
    errors: list[str] = []
    if body.is_empty:
        errors.append("body silhouette is empty")
        return errors

    if body.geom_type == "MultiPolygon":
        errors.append(
            f"body has {len(body.geoms)} disconnected pieces — refuse to export"
        )
        return errors

    minx, miny, maxx, maxy = body.bounds
    w, h = maxx - minx, maxy - miny
    if w > max_width_mm + 1e-6 or h > max_height_mm + 1e-6:
        errors.append(
            f"silhouette bounds {w:.1f}×{h:.1f} mm exceed P1S keychain limit "
            f"{max_width_mm:.0f}×{max_height_mm:.0f} mm"
        )
    if w > P1S_PLATE_WIDTH_MM - 10 or h > P1S_PLATE_DEPTH_MM - 10:
        errors.append(
            f"silhouette exceeds P1S plate usable area ({P1S_PLATE_WIDTH_MM:.0f}×{P1S_PLATE_DEPTH_MM:.0f} mm)"
        )
    if w < P1S_MIN_KEYCHAIN_MM or h < P1S_MIN_KEYCHAIN_MM:
        errors.append(
            f"silhouette too small ({w:.1f}×{h:.1f} mm); minimum ~{P1S_MIN_KEYCHAIN_MM:.0f} mm"
        )

    # Opening test: inward buffer by half min-feature must leave a solid core
    core = body.buffer(-tolerances.min_feature_mm / 2.0)
    if core.is_empty:
        errors.append(
            f"body thinner than minimum feature {tolerances.min_feature_mm:.2f} mm everywhere"
        )
    else:
        min_w = min_local_width_mm(body)
        # Soften: only hard-fail when measured corridor width is clearly under
        if min_w + 1e-6 < tolerances.min_feature_mm * 0.7:
            errors.append(
                f"thin feature ~{min_w:.2f} mm below minimum {tolerances.min_feature_mm:.2f} mm"
            )

    # Hole wall clearance
    hole_pt = Point(hole.x_mm, hole.y_mm)
    hole_poly = hole_pt.buffer(hole.diameter_mm / 2.0, quad_segs=32)
    if not body.contains(hole_poly):
        # Allow if hole is inside and distance to exterior >= min_wall
        if not body.contains(hole_pt):
            errors.append("keyring hole center is outside body")
        else:
            dist = body.exterior.distance(hole_pt)
            for interior in body.interiors:
                dist = min(dist, LineString(interior.coords).distance(hole_pt))
            need = hole.diameter_mm / 2.0 + tolerances.min_wall_mm
            if dist + 1e-6 < need:
                errors.append(
                    f"keyring hole wall clearance {dist - hole.diameter_mm / 2.0:.2f} mm "
                    f"< required {tolerances.min_wall_mm:.2f} mm"
                )

    return errors


def attach_nameplate(
    body: Polygon,
    *,
    plate_width_mm: float | None = None,
    plate_height_mm: float = 9.0,
    corner_radius_mm: float = 2.5,
    gap_mm: float = 0.0,
) -> tuple[Polygon, Polygon]:
    """Append a rounded nameplate below ``body``, connected by a short neck.

    Returns ``(merged_body, nameplate_poly)``. Caller should shrink/shift
    artwork first so the combined bounds stay within the 60 mm envelope.
    """
    if body.is_empty:
        raise SilhouetteError("cannot attach nameplate to empty body")
    minx, miny, maxx, maxy = body.bounds
    bw = maxx - minx
    pw = plate_width_mm if plate_width_mm is not None else max(18.0, min(bw * 0.85, 36.0))
    ph = plate_height_mm
    cx = (minx + maxx) / 2.0
    top = miny - gap_mm
    # Nameplate sits below (lower Y)
    plate = _rounded_rect_poly(cx, top - ph / 2.0, pw, ph, corner_radius_mm)
    # Neck bridges body bottom to plate top
    neck_w = min(pw * 0.45, bw * 0.35, 14.0)
    neck = box(cx - neck_w / 2.0, top - ph * 0.35, cx + neck_w / 2.0, miny + 0.8)
    merged = unary_union([body, plate, neck])
    if merged.geom_type == "MultiPolygon":
        merged = max(merged.geoms, key=lambda g: g.area)
    return merged, plate


def _rounded_rect_poly(
    cx: float, cy: float, w: float, h: float, r: float
) -> Polygon:
    hw, hh = w / 2.0, h / 2.0
    r = max(0.0, min(r, hw, hh))
    if r <= 1e-6:
        return box(cx - hw, cy - hh, cx + hw, cy + hh)
    return box(cx - hw, cy - hh, cx + hw, cy + hh).buffer(0).buffer(r).buffer(-r)


def build_silhouette_from_mask(
    mask: np.ndarray,
    *,
    target_width_mm: float,
    target_height_mm: float,
    border_mm: float,
    hole_diameter_mm: float,
    tolerances: Tolerances,
    auto_ring: bool = True,
    hole_override: HoleSpec | None = None,
    ring_x_bias: float = 0.0,
    ring_side: str | None = None,
    nameplate: bool = False,
) -> SilhouetteResult:
    """Full pipeline: mask → fitted subject → bordered body → ring boss.

    Finished bounds (including ring boss) fit within ``target_width_mm`` ×
    ``target_height_mm``. Hole diameter and ring-wall remain absolute
    (owner-locked), so subject art is scaled smaller to leave room for the boss.
    """
    # Reserve room for ring boss (OD ≥ hole + 2×wall) so hole/wall stay absolute
    ring_side_n = normalize_ring_side(ring_side, ring_x_bias)
    boss_reserve_y = 0.0
    boss_reserve_x = 0.0
    nameplate_reserve = 9.5 if nameplate else 0.0
    if auto_ring and hole_override is None:
        boss_od = hole_diameter_mm + 2.0 * tolerances.min_wall_mm + 0.4
        if ring_side_n == "top":
            boss_reserve_y = boss_od * 0.65
        else:
            boss_reserve_x = boss_od * 0.7

    subject0, warnings = extract_silhouette_polygon(
        mask,
        width_mm=target_width_mm,
        height_mm=target_height_mm,
        simplify_mm=0.12,
        smooth_mm=0.28,
    )
    holes_preserved = len(subject0.interiors)

    ring_boss = None
    nameplate_poly = None
    hole = HoleSpec(diameter_mm=hole_diameter_mm, auto=True)
    body = subject0
    subject = subject0
    shrink = 1.0

    for attempt in range(6):
        fit_w = max(target_width_mm - 2 * border_mm - boss_reserve_x, 8.0) * shrink
        fit_h = (
            max(
                target_height_mm - 2 * border_mm - boss_reserve_y - nameplate_reserve,
                8.0,
            )
            * shrink
        )
        subject = fit_polygon_to_bounds(subject0, fit_w, fit_h)
        subject = _center_polygon(subject)
        if boss_reserve_y > 0:
            subject = translate(subject, yoff=-boss_reserve_y * 0.3)
        if boss_reserve_x > 0 and ring_side_n == "left":
            subject = translate(subject, xoff=boss_reserve_x * 0.25)
        elif boss_reserve_x > 0 and ring_side_n == "right":
            subject = translate(subject, xoff=-boss_reserve_x * 0.25)
        if nameplate_reserve > 0:
            subject = translate(subject, yoff=nameplate_reserve * 0.35)

        body = apply_body_border(subject, border_mm)
        body = thicken_for_min_feature(body, tolerances.min_feature_mm)

        if nameplate:
            body, nameplate_poly = attach_nameplate(body)
            # Keep subject (artwork frame) above the plate
            subject = subject.intersection(body)
            if subject.is_empty:
                subject = apply_body_border(
                    fit_polygon_to_bounds(subject0, fit_w * 0.9, fit_h * 0.85),
                    0.0,
                )

        if auto_ring and hole_override is None:
            # Always rebuild ring from clean body (no leftover bosses)
            body, hole, ring_boss = place_ring_boss(
                body,
                hole_diameter_mm=hole_diameter_mm,
                min_wall_mm=tolerances.min_wall_mm,
                x_bias=ring_x_bias,
                side=ring_side_n,
            )
        elif hole_override is not None:
            hole = hole_override
            ring_boss = None
        else:
            _minx, _miny, _maxx, maxy = body.bounds
            hole = HoleSpec(
                x_mm=0.0,
                y_mm=float(maxy - tolerances.min_wall_mm - hole_diameter_mm / 2.0),
                diameter_mm=hole_diameter_mm,
            )
            ring_boss = None

        # Center
        minx, miny, maxx, maxy = body.bounds
        ox = -(minx + maxx) / 2.0
        oy = -(miny + maxy) / 2.0
        body = translate(body, xoff=ox, yoff=oy)
        subject = translate(subject, xoff=ox, yoff=oy)
        if ring_boss is not None:
            ring_boss = translate(ring_boss, xoff=ox, yoff=oy)
        if nameplate_poly is not None:
            nameplate_poly = translate(nameplate_poly, xoff=ox, yoff=oy)
        hole = HoleSpec(
            x_mm=hole.x_mm + ox,
            y_mm=hole.y_mm + oy,
            diameter_mm=hole.diameter_mm,
        )

        minx, miny, maxx, maxy = body.bounds
        bw = maxx - minx
        bh = maxy - miny
        if bw <= target_width_mm + 1e-3 and bh <= target_height_mm + 1e-3:
            if attempt > 0:
                warnings.append(
                    f"scaled subject (×{shrink:.3f}) so finished keychain fits "
                    f"{target_width_mm:.0f}×{target_height_mm:.0f} mm with "
                    f"{hole_diameter_mm:.0f} mm hole + {tolerances.min_wall_mm:.0f} mm wall"
                )
            break
        # Shrink subject further and retry (hole/wall stay absolute)
        over = max(bw / target_width_mm, bh / target_height_mm)
        shrink *= 0.92 / over
        if shrink < 0.35:
            raise SilhouetteError(
                f"cannot fit silhouette with {hole_diameter_mm:.0f} mm hole and "
                f"{tolerances.min_wall_mm:.0f} mm ring wall inside "
                f"{target_width_mm:.0f}×{target_height_mm:.0f} mm"
            )
    else:
        minx, miny, maxx, maxy = body.bounds
        raise SilhouetteError(
            f"silhouette bounds {maxx - minx:.1f}×{maxy - miny:.1f} mm exceed "
            f"{target_width_mm:.0f}×{target_height_mm:.0f} mm after scaling"
        )

    errs = validate_silhouette_printability(
        body,
        hole,
        tolerances,
        max_width_mm=target_width_mm,
        max_height_mm=target_height_mm,
    )
    if errs:
        raise SilhouetteError("; ".join(errs))

    minx, miny, maxx, maxy = body.bounds
    return SilhouetteResult(
        subject=subject,
        body=body,
        hole=hole,
        ring_boss=ring_boss,
        nameplate=nameplate_poly,
        width_mm=float(maxx - minx),
        height_mm=float(maxy - miny),
        warnings=warnings,
        holes_preserved=holes_preserved,
    )


def silhouette_mask_from_artwork_path(
    path: str,
    *,
    target_width_mm: float,
    target_height_mm: float,
    px_per_mm: float = 10.0,
) -> np.ndarray:
    """Load artwork and return opaque mask at manufacturing resolution."""
    from PIL import Image

    img = Image.open(path).convert("RGBA")
    tw = max(8, int(round(target_width_mm * px_per_mm)))
    th = max(8, int(round(target_height_mm * px_per_mm)))
    img = img.resize((tw, th), Image.Resampling.LANCZOS)
    rgba = np.array(img)
    mask = opaque_mask_from_rgba(rgba)
    if not np.any(mask):
        raise SilhouetteError("artwork has no opaque pixels for silhouette")
    return mask
