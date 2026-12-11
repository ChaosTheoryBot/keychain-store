"""Localized structural reinforcement for the key-ring attachment.

Builds a non-printable slicer modifier volume that covers the entire ring
attachment and extends ≥3 mm into the main body so Bambu Studio can apply
100% sparse infill only in that region.
"""

from __future__ import annotations

import math

from shapely.affinity import translate
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

from keychain_manufacturing.models import HoleSpec, ModifierMesh

# Owner-locked process defaults for the main body (project_settings.config)
BODY_SPARSE_INFILL_DENSITY = "15%"
BODY_SPARSE_INFILL_PATTERN = "gyroid"
BODY_WALL_LOOPS = 3
BODY_TOP_SHELL_LAYERS = 5
BODY_BOTTOM_SHELL_LAYERS = 5

# Owner-locked reinforcement
RING_MODIFIER_INFILL_DENSITY = "100%"
RING_REINFORCEMENT_PENETRATION_MM = 3.0


def build_ring_reinforcement_region(
    body: Polygon,
    hole: HoleSpec,
    ring_boss: Polygon | None,
    *,
    penetration_mm: float = RING_REINFORCEMENT_PENETRATION_MM,
    min_wall_mm: float = 3.0,
) -> Polygon:
    """2D region covering the attachment + ≥penetration_mm into the body.

    Rebuilds from the current body/boss/hole (no leftover prior attachments).
    """
    if body is None or body.is_empty:
        raise ValueError("cannot build reinforcement on empty body")

    hole_r = hole.diameter_mm / 2.0
    boss_r = hole_r + min_wall_mm + 0.4
    if ring_boss is not None and not ring_boss.is_empty:
        boss = ring_boss
    else:
        boss = Point(hole.x_mm, hole.y_mm).buffer(boss_r, quad_segs=32)

    cx, cy = body.centroid.x, body.centroid.y
    vx, vy = cx - hole.x_mm, cy - hole.y_mm
    norm = math.hypot(vx, vy) or 1.0
    ux, uy = vx / norm, vy / norm

    # Push a copy of the boss toward the body centroid by penetration_mm
    inward = translate(boss, xoff=ux * penetration_mm, yoff=uy * penetration_mm)
    # Junction capsule covering the neck between boss and body
    jx = hole.x_mm + ux * (penetration_mm * 0.5)
    jy = hole.y_mm + uy * (penetration_mm * 0.5)
    junction = Point(jx, jy).buffer(boss_r + penetration_mm * 0.35, quad_segs=28)

    region = unary_union([boss, inward, junction])
    # Clip loosely to body+boss so modifier stays relevant to the printable solid
    clip = unary_union([body, boss]).buffer(0.25)
    region = region.intersection(clip)
    if region.is_empty:
        region = unary_union([boss, body.intersection(junction)])
    if region.geom_type == "MultiPolygon":
        region = max(region.geoms, key=lambda g: g.area)
    if region.is_empty or region.geom_type != "Polygon":
        raise ValueError("reinforcement region empty after union/clip")
    return region


def reinforcement_covers_attachment(
    region: Polygon,
    hole: HoleSpec,
    ring_boss: Polygon | None,
    *,
    penetration_mm: float = RING_REINFORCEMENT_PENETRATION_MM,
    min_wall_mm: float = 3.0,
) -> list[str]:
    """Return validation errors (empty = ok) for modifier coverage."""
    errors: list[str] = []
    hole_pt = Point(hole.x_mm, hole.y_mm)
    if not region.contains(hole_pt):
        errors.append("reinforcement region does not contain hole center")

    boss_r = hole.diameter_mm / 2.0 + min_wall_mm
    if ring_boss is not None and not ring_boss.is_empty:
        # Most of the boss area should be covered
        overlap = region.intersection(ring_boss).area
        if overlap + 1e-3 < ring_boss.area * 0.85:
            errors.append(
                f"reinforcement covers only {overlap:.1f}/{ring_boss.area:.1f} mm² of ring boss"
            )
    else:
        boss = hole_pt.buffer(boss_r)
        if region.intersection(boss).area + 1e-3 < boss.area * 0.7:
            errors.append("reinforcement does not adequately cover attachment boss")

    # Measure inward extent toward body centroid from hole
    # Approximate: distance from hole to farthest region point toward centroid
    # must be ≥ hole_r + wall + penetration (attachment + into body)
    minx, miny, maxx, maxy = region.bounds
    extent = max(maxx - minx, maxy - miny)
    need = hole.diameter_mm + 2 * min_wall_mm + penetration_mm
    if extent + 1e-3 < need * 0.85:
        errors.append(
            f"reinforcement extent {extent:.1f} mm < expected ≥~{need:.1f} mm "
            f"(attachment + {penetration_mm:.0f} mm into body)"
        )
    return errors


def build_ring_reinforcement_modifier(
    body: Polygon,
    hole: HoleSpec,
    ring_boss: Polygon | None,
    *,
    thickness_mm: float,
    penetration_mm: float = RING_REINFORCEMENT_PENETRATION_MM,
    min_wall_mm: float = 3.0,
) -> tuple[ModifierMesh, Polygon]:
    """Extrude reinforcement region into a modifier mesh (full body height)."""
    region = build_ring_reinforcement_region(
        body,
        hole,
        ring_boss,
        penetration_mm=penetration_mm,
        min_wall_mm=min_wall_mm,
    )
    errs = reinforcement_covers_attachment(
        region,
        hole,
        ring_boss,
        penetration_mm=penetration_mm,
        min_wall_mm=min_wall_mm,
    )
    if errs:
        raise ValueError("; ".join(errs))

    # Lazy import avoids circular dependency with geometry.generate_model
    from keychain_manufacturing.geometry import extrude_polygon

    mesh = extrude_polygon(region, max(thickness_mm, 0.4), z0=0.0)
    if mesh is None or len(mesh.faces) == 0:
        raise ValueError("reinforcement modifier extrusion produced no faces")

    return (
        ModifierMesh(
            name="ring_reinforcement",
            mesh=mesh,
            settings={
                "sparse_infill_density": RING_MODIFIER_INFILL_DENSITY,
            },
        ),
        region,
    )
