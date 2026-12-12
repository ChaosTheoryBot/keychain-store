"""Contour curve-fitting and smoothing (owner quality bar: die-cut print).

Pipeline: densify → Chaikin (corner-preserving) → optional Savitzky–Golay-style
moving average → light topology-safe simplify. Applied to artwork paths and
plate outlines. Strength is configurable (default high).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import Enum

import numpy as np
from shapely.geometry import LineString, Point, Polygon

from keychain_geometry.vectorize import ColorPath


class SmoothStrength(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"


@dataclass
class SmoothParams:
    """Admin-configurable contour smoothing."""

    strength: SmoothStrength = SmoothStrength.high
    # Max Hausdorff-ish deviation vs original (mm) after scale — used as budget
    tolerance_mm: float = 0.05
    # Corner: keep vertices with turn angle above this (degrees)
    corner_angle_deg: float = 42.0
    # Ignore "corners" whose adjacent edges are shorter than this (caller units).
    # Filters OpenCV pixel stair-steps while keeping real letter corners.
    corner_min_edge: float = 0.0
    # Chaikin iterations (high strength uses more)
    chaikin_iters: int | None = None
    # Densify spacing before Chaikin (px or mm depending on caller space)
    densify_step: float | None = None
    # Moving-average window (odd); 0 disables
    savgol_window: int | None = None


@dataclass
class SmoothnessMetrics:
    vertex_count_before: int
    vertex_count_after: int
    mean_curvature_var_before: float
    mean_curvature_var_after: float
    max_deviation: float
    mean_deviation: float
    within_tolerance: bool


def _params_for(strength: SmoothStrength, base: SmoothParams) -> SmoothParams:
    if strength == SmoothStrength.low:
        return SmoothParams(
            strength=strength,
            tolerance_mm=base.tolerance_mm,
            corner_angle_deg=55.0,
            corner_min_edge=0.25,  # mm
            chaikin_iters=1,
            densify_step=0.35,  # mm
            savgol_window=0,
        )
    if strength == SmoothStrength.medium:
        return SmoothParams(
            strength=strength,
            tolerance_mm=base.tolerance_mm,
            corner_angle_deg=48.0,
            corner_min_edge=0.30,  # mm
            chaikin_iters=2,
            densify_step=0.25,  # mm
            savgol_window=5,
        )
    # high (default) — match owner die-cut print smoothness.
    # densify_step is mm; callers convert to px. ~0.18 mm keeps Chaikin
    # useful without 100k-face explosions after post-simplify.
    return SmoothParams(
        strength=strength,
        tolerance_mm=base.tolerance_mm,
        corner_angle_deg=base.corner_angle_deg if base.corner_angle_deg != 42.0 else 45.0,
        corner_min_edge=0.35 if base.corner_min_edge <= 0 else base.corner_min_edge,
        chaikin_iters=3,
        densify_step=0.18,  # mm
        savgol_window=5,
    )


def _ring_coords(coords) -> np.ndarray:
    pts = np.asarray(list(coords), dtype=float)
    if len(pts) < 2:
        return pts
    # Drop duplicate closing point for processing
    if np.allclose(pts[0], pts[-1]):
        pts = pts[:-1]
    return pts


def _close(pts: np.ndarray) -> list[tuple[float, float]]:
    if len(pts) == 0:
        return []
    out = [(float(x), float(y)) for x, y in pts]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def _turn_angles_deg(pts: np.ndarray) -> np.ndarray:
    n = len(pts)
    angles = np.zeros(n)
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        v1 = p0 - p1
        v2 = p2 - p1
        n1 = np.linalg.norm(v1)
        n2 = np.linalg.norm(v2)
        if n1 < 1e-12 or n2 < 1e-12:
            angles[i] = 0.0
            continue
        cos = float(np.clip(np.dot(v1, v2) / (n1 * n2), -1.0, 1.0))
        # Interior deviation from 180° (straight): 0 = flat, 180 = sharp reverse
        angles[i] = math.degrees(math.pi - math.acos(cos))
    return angles


def _corner_mask(
    pts: np.ndarray,
    corner_angle_deg: float,
    *,
    min_edge: float = 0.0,
) -> np.ndarray:
    """Mark intentional corners; skip short-edge pixel stair-steps."""
    turns = _turn_angles_deg(pts)
    n = len(pts)
    mask = turns >= corner_angle_deg
    if min_edge <= 0 or n < 3:
        return mask
    for i in range(n):
        if not mask[i]:
            continue
        e0 = float(np.linalg.norm(pts[i] - pts[(i - 1) % n]))
        e1 = float(np.linalg.norm(pts[(i + 1) % n] - pts[i]))
        if min(e0, e1) < min_edge:
            mask[i] = False
    return mask


def densify_ring(pts: np.ndarray, step: float) -> np.ndarray:
    if len(pts) < 2 or step <= 0:
        return pts
    out: list[np.ndarray] = []
    n = len(pts)
    for i in range(n):
        a = pts[i]
        b = pts[(i + 1) % n]
        out.append(a)
        dist = float(np.linalg.norm(b - a))
        if dist <= step:
            continue
        k = int(math.floor(dist / step))
        for j in range(1, k):
            t = j / k
            out.append(a * (1 - t) + b * t)
    return np.asarray(out, dtype=float)


def chaikin_smooth(
    pts: np.ndarray,
    *,
    iterations: int,
    corner_mask: np.ndarray | None = None,
) -> np.ndarray:
    """Corner-preserving Chaikin: fixed corners stay, edges cut."""
    if iterations <= 0 or len(pts) < 4:
        return pts
    cur = pts
    corners = corner_mask
    for _ in range(iterations):
        n = len(cur)
        if corners is None or len(corners) != n:
            corners = np.zeros(n, dtype=bool)
        new_pts: list[np.ndarray] = []
        new_corners: list[bool] = []
        for i in range(n):
            p0 = cur[i]
            p1 = cur[(i + 1) % n]
            if corners[i]:
                new_pts.append(p0.copy())
                new_corners.append(True)
            # Q and R along the edge
            q = 0.75 * p0 + 0.25 * p1
            r = 0.25 * p0 + 0.75 * p1
            new_pts.append(q)
            new_corners.append(False)
            new_pts.append(r)
            new_corners.append(False)
        cur = np.asarray(new_pts, dtype=float)
        corners = np.asarray(new_corners, dtype=bool)
    return cur


def savgol_like(pts: np.ndarray, window: int) -> np.ndarray:
    """Odd-window moving average on closed ring (Savitzky–Golay-ish smoother)."""
    if window < 3 or window % 2 == 0 or len(pts) < window:
        return pts
    half = window // 2
    n = len(pts)
    # Pad circularly
    padded = np.vstack([pts[-half:], pts, pts[:half]])
    kernel = np.ones(window) / window
    xs = np.convolve(padded[:, 0], kernel, mode="valid")
    ys = np.convolve(padded[:, 1], kernel, mode="valid")
    # convolve valid on padded length n+2*half gives n+1 sometimes — trim
    out = np.column_stack([xs[:n], ys[:n]])
    return out


def _curvature_variance(pts: np.ndarray) -> float:
    if len(pts) < 4:
        return 0.0
    turns = _turn_angles_deg(pts)
    return float(np.var(turns))


def smoothness_metrics(
    before: Polygon,
    after: Polygon,
    *,
    tolerance: float = 0.05,
) -> SmoothnessMetrics:
    b = _ring_coords(before.exterior.coords)
    a = _ring_coords(after.exterior.coords)
    # Sample deviations: distance from after vertices to before boundary
    bl = LineString(_close(b))
    if a.size == 0 or bl.is_empty:
        return SmoothnessMetrics(0, 0, 0.0, 0.0, 0.0, 0.0, True)
    dists = [bl.distance(Point(float(x), float(y))) for x, y in a]
    max_dev = float(max(dists)) if dists else 0.0
    mean_dev = float(sum(dists) / len(dists)) if dists else 0.0
    return SmoothnessMetrics(
        vertex_count_before=len(b),
        vertex_count_after=len(a),
        mean_curvature_var_before=_curvature_variance(b),
        mean_curvature_var_after=_curvature_variance(a),
        max_deviation=max_dev,
        mean_deviation=mean_dev,
        within_tolerance=max_dev <= tolerance + 1e-9,
    )


def smooth_ring(
    coords,
    params: SmoothParams,
) -> list[tuple[float, float]]:
    pts = _ring_coords(coords)
    if len(pts) < 4:
        return _close(pts)
    p = _params_for(params.strength, params)
    step = p.densify_step if p.densify_step is not None else 0.55
    iters = p.chaikin_iters if p.chaikin_iters is not None else 3
    window = p.savgol_window if p.savgol_window is not None else 0

    corners = _corner_mask(pts, p.corner_angle_deg, min_edge=p.corner_min_edge)
    dense = densify_ring(pts, step)
    # Recompute corners on densified ring (nearest original corner projection)
    if len(dense) != len(pts):
        dense_corners = np.zeros(len(dense), dtype=bool)
        for i, c in enumerate(pts):
            if not corners[i]:
                continue
            d = np.linalg.norm(dense - c, axis=1)
            dense_corners[int(np.argmin(d))] = True
    else:
        dense_corners = corners

    sm = chaikin_smooth(dense, iterations=iters, corner_mask=dense_corners)
    if window and window >= 3:
        # Don't average fixed corners away — restore after
        corner_idx = np.where(dense_corners)[0] if len(dense_corners) == len(dense) else []
        # Map original corners into smoothed by nearest
        sm2 = savgol_like(sm, window)
        if len(corner_idx):
            # Restore nearest smoothed vertices to original corner positions
            for i, c in enumerate(pts):
                if not corners[i]:
                    continue
                d = np.linalg.norm(sm2 - c, axis=1)
                sm2[int(np.argmin(d))] = c
        sm = sm2
    return _close(sm)


def smooth_polygon(poly: Polygon, params: SmoothParams | None = None) -> Polygon:
    params = params or SmoothParams()
    if poly.is_empty or poly.geom_type != "Polygon":
        return poly
    ext = smooth_ring(poly.exterior.coords, params)
    holes = [smooth_ring(h.coords, params) for h in poly.interiors]
    try:
        out = Polygon(ext, holes)
    except Exception:
        out = Polygon(ext)
    if not out.is_valid:
        out = out.buffer(0)
    if out.is_empty:
        return poly
    if out.geom_type == "MultiPolygon":
        out = max(out.geoms, key=lambda g: g.area)
    # Collapse Chaikin oversampling while keeping the smoothed curve (print-
    # and preview-friendly vertex counts). Keep a bit under the deviation
    # budget so curves aren't re-staircased.
    simplify_eps = max(params.tolerance_mm * 0.55, 1e-4)
    simplified = out.simplify(simplify_eps, preserve_topology=True)
    if (
        not simplified.is_empty
        and simplified.is_valid
        and simplified.geom_type in ("Polygon", "MultiPolygon")
    ):
        if simplified.geom_type == "MultiPolygon":
            simplified = max(simplified.geoms, key=lambda g: g.area)
        out = simplified
    # Deviation clamp: if we drifted too far, blend toward original via simplify only
    try:
        # Use shapely hausdorff if available
        from shapely import hausdorff_distance

        dev = float(hausdorff_distance(poly.exterior, out.exterior))
    except Exception:
        m = smoothness_metrics(poly, out, tolerance=params.tolerance_mm)
        dev = m.max_deviation
    # tolerance_mm is in mm; when called in px space caller scales. Soft clamp:
    if (
        params.tolerance_mm > 0
        and dev > params.tolerance_mm * 8
        and params.strength == SmoothStrength.high
    ):
        mild = SmoothParams(strength=SmoothStrength.medium, tolerance_mm=params.tolerance_mm)
        return smooth_polygon(poly, mild)
    return out  # type: ignore[return-value]


def smooth_color_paths(
    colors: list[ColorPath],
    params: SmoothParams | None = None,
    *,
    px_per_mm: float = 10.0,
) -> tuple[list[ColorPath], list[SmoothnessMetrics]]:
    """Smooth every artwork polygon. tolerance_mm converted to px via px_per_mm."""
    params = params or SmoothParams()
    # Work in pixel space: convert mm tolerance → px
    px_params = SmoothParams(
        strength=params.strength,
        tolerance_mm=params.tolerance_mm * max(px_per_mm, 1e-6),
        corner_angle_deg=params.corner_angle_deg,
        corner_min_edge=params.corner_min_edge,
        chaikin_iters=params.chaikin_iters,
        densify_step=params.densify_step,
        savgol_window=params.savgol_window,
    )
    # densify_step / corner_min_edge from _params_for are mm → pixels.
    resolved = _params_for(px_params.strength, px_params)
    densify_mm = resolved.densify_step if resolved.densify_step is not None else 0.18
    densify_px = densify_mm * max(px_per_mm, 1.0)
    corner_edge_mm = (
        resolved.corner_min_edge if resolved.corner_min_edge > 0 else 0.35
    )
    px_params = SmoothParams(
        strength=resolved.strength,
        tolerance_mm=px_params.tolerance_mm,
        corner_angle_deg=resolved.corner_angle_deg,
        corner_min_edge=corner_edge_mm * max(px_per_mm, 1.0),
        chaikin_iters=resolved.chaikin_iters,
        densify_step=max(0.9, densify_px),
        savgol_window=resolved.savgol_window,
    )

    out: list[ColorPath] = []
    metrics: list[SmoothnessMetrics] = []
    for c in colors:
        polys = []
        for p in c.polygons:
            sm = smooth_polygon(p, px_params)
            metrics.append(
                smoothness_metrics(
                    p, sm, tolerance=params.tolerance_mm * max(px_per_mm, 1e-6)
                )
            )
            polys.append(sm)
        out.append(ColorPath(hex=c.hex, polygons=polys, source=f"{c.source}+smooth"))
    return out, metrics


def smooth_plate_polygon(
    plate: Polygon,
    params: SmoothParams | None = None,
) -> Polygon:
    """Smooth plate exterior in mm space; keep solid (no letter holes)."""
    params = params or SmoothParams()
    resolved = _params_for(params.strength, params)
    mm_params = SmoothParams(
        strength=resolved.strength,
        tolerance_mm=params.tolerance_mm,
        corner_angle_deg=resolved.corner_angle_deg,
        corner_min_edge=resolved.corner_min_edge,
        chaikin_iters=resolved.chaikin_iters,
        densify_step=resolved.densify_step or 0.25,
        savgol_window=resolved.savgol_window,
    )
    # Plate is already hole-free exterior
    body = Polygon(plate.exterior)
    # Extra morphological open/close for plate outline (large radii → premium die-cut)
    r = 0.55 if resolved.strength == SmoothStrength.high else (
        0.35 if resolved.strength == SmoothStrength.medium else 0.2
    )
    body = body.buffer(r, join_style=1).buffer(-r, join_style=1)
    body = body.buffer(-r * 0.35, join_style=1).buffer(r * 0.35, join_style=1)
    if body.geom_type == "MultiPolygon":
        body = max(body.geoms, key=lambda g: g.area)
    body = Polygon(body.exterior)
    return smooth_polygon(body, mm_params)
