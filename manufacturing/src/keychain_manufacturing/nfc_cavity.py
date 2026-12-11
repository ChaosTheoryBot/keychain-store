"""Embedded NFC cylindrical cavity + print-pause planning.

Owner defaults: 25.5 mm diameter × 0.5 mm deep, ~0.8 mm solid between the
cavity floor and the exterior back face. Cavity is fully concealed after the
seal layers print. A Bambu Studio pause is inserted at the cavity roof so the
tag can be placed before sealing.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

from keychain_manufacturing.models import (
    KEYCHAIN_MAX_BOUND_MM,
    HoleSpec,
    NfcMode,
    NfcSpec,
)

# Owner / admin-configurable defaults
NFC_CAVITY_DIAMETER_MM = 25.5
NFC_CAVITY_DEPTH_MM = 0.5
NFC_EXTERIOR_WALL_MM = 0.8  # solid between cavity floor and back face
NFC_EDGE_CLEARANCE_MM = 1.5  # keep cavity away from outer silhouette
NFC_RING_CLEARANCE_MM = 2.0  # keep clear of ring hole / reinforcement


@dataclass
class NfcCavitySettings:
    diameter_mm: float = NFC_CAVITY_DIAMETER_MM
    depth_mm: float = NFC_CAVITY_DEPTH_MM
    exterior_wall_mm: float = NFC_EXTERIOR_WALL_MM
    edge_clearance_mm: float = NFC_EDGE_CLEARANCE_MM
    ring_clearance_mm: float = NFC_RING_CLEARANCE_MM
    layer_height_mm: float = 0.16

    @classmethod
    def from_dict(cls, data: dict | None) -> NfcCavitySettings:
        d = data or {}
        return cls(
            diameter_mm=float(d.get("diameter_mm", NFC_CAVITY_DIAMETER_MM)),
            depth_mm=float(d.get("depth_mm", NFC_CAVITY_DEPTH_MM)),
            exterior_wall_mm=float(d.get("exterior_wall_mm", NFC_EXTERIOR_WALL_MM)),
            edge_clearance_mm=float(d.get("edge_clearance_mm", NFC_EDGE_CLEARANCE_MM)),
            ring_clearance_mm=float(d.get("ring_clearance_mm", NFC_RING_CLEARANCE_MM)),
            layer_height_mm=float(d.get("layer_height_mm", 0.16)),
        )


@dataclass
class NfcCavityPlan:
    """Resolved cavity placement for one keychain."""

    enabled: bool
    fits: bool
    reason: str = ""
    x_mm: float = 0.0
    y_mm: float = 0.0
    diameter_mm: float = NFC_CAVITY_DIAMETER_MM
    depth_mm: float = NFC_CAVITY_DEPTH_MM
    exterior_wall_mm: float = NFC_EXTERIOR_WALL_MM
    # Z: back face at 0; cavity floor at exterior_wall; roof at exterior_wall+depth
    floor_z_mm: float = 0.8
    roof_z_mm: float = 1.3
    pause_z_mm: float = 1.3
    suggested_width_mm: float | None = None
    suggested_height_mm: float | None = None
    region_2d: Polygon | None = None


@dataclass
class NfcFitResult:
    plan: NfcCavityPlan
    grown_width_mm: float | None = None
    grown_height_mm: float | None = None


def main_body_region(
    body: Polygon,
    *,
    ring_boss: Polygon | None,
    hole: HoleSpec | None,
    settings: NfcCavitySettings,
) -> Polygon:
    """Body area usable for the cavity (exclude ring boss / hole keep-out)."""
    region = body
    keepouts: list[Polygon] = []
    if ring_boss is not None and not ring_boss.is_empty:
        keepouts.append(ring_boss.buffer(settings.ring_clearance_mm))
    if hole is not None:
        hr = hole.diameter_mm / 2.0 + settings.ring_clearance_mm
        keepouts.append(Point(hole.x_mm, hole.y_mm).buffer(hr, quad_segs=32))
    if keepouts:
        region = body.difference(unary_union(keepouts))
    if region.is_empty:
        return region
    if region.geom_type == "MultiPolygon":
        region = max(region.geoms, key=lambda g: g.area)
    # Inset from silhouette edge
    inset = region.buffer(-settings.edge_clearance_mm)
    if inset.is_empty:
        return region
    if inset.geom_type == "MultiPolygon":
        inset = max(inset.geoms, key=lambda g: g.area)
    return inset


def _largest_inscribed_circle(region: Polygon) -> tuple[float, float, float]:
    """Approximate largest inscribed circle via pole of inaccessibility."""
    try:
        from shapely.ops import polylabel

        pt = polylabel(region, tolerance=0.2)
        r = region.exterior.distance(pt)
        for interior in region.interiors:
            from shapely.geometry import LineString

            r = min(r, LineString(interior.coords).distance(pt))
        return float(pt.x), float(pt.y), float(r)
    except Exception:
        c = region.centroid
        # Ray sample
        minx, miny, maxx, maxy = region.bounds
        best = (c.x, c.y, 0.0)
        for i in range(12):
            for j in range(12):
                x = minx + (maxx - minx) * (i + 0.5) / 12
                y = miny + (maxy - miny) * (j + 0.5) / 12
                p = Point(x, y)
                if not region.contains(p):
                    continue
                dist = region.exterior.distance(p)
                if dist > best[2]:
                    best = (x, y, dist)
        return best


def quantize_up(value: float, layer_h: float) -> float:
    if layer_h <= 0:
        return value
    n = math.ceil(value / layer_h - 1e-9)
    return max(layer_h, n * layer_h)


def plan_nfc_cavity(
    body: Polygon,
    *,
    thickness_mm: float,
    ring_boss: Polygon | None,
    hole: HoleSpec | None,
    settings: NfcCavitySettings | None = None,
    enabled: bool = True,
) -> NfcCavityPlan:
    """Place cavity or explain why NFC cannot fit."""
    settings = settings or NfcCavitySettings()
    depth = quantize_up(settings.depth_mm, settings.layer_height_mm)
    wall = quantize_up(settings.exterior_wall_mm, settings.layer_height_mm)
    if not enabled:
        return NfcCavityPlan(enabled=False, fits=True, reason="nfc_off")

    need_total = wall + depth + settings.layer_height_mm  # +1 seal layer min
    if thickness_mm + 1e-6 < need_total:
        return NfcCavityPlan(
            enabled=True,
            fits=False,
            reason=(
                f"body thickness {thickness_mm:.2f} mm too thin for NFC cavity "
                f"(need ≥ {need_total:.2f} mm including seal layer)"
            ),
            diameter_mm=settings.diameter_mm,
            depth_mm=depth,
            exterior_wall_mm=wall,
        )

    region = main_body_region(
        body, ring_boss=ring_boss, hole=hole, settings=settings
    )
    if region.is_empty or region.area < 1.0:
        return NfcCavityPlan(
            enabled=True,
            fits=False,
            reason="no usable body area for NFC cavity after excluding ring attachment",
            diameter_mm=settings.diameter_mm,
            depth_mm=depth,
            exterior_wall_mm=wall,
        )

    cx, cy, inscribed_r = _largest_inscribed_circle(region)
    need_r = settings.diameter_mm / 2.0
    if inscribed_r + 1e-6 < need_r:
        # Suggest growth so inscribed diameter reaches need
        scale = (need_r + settings.edge_clearance_mm) / max(inscribed_r, 0.5)
        minx, miny, maxx, maxy = body.bounds
        bw, bh = maxx - minx, maxy - miny
        sug_w = min(KEYCHAIN_MAX_BOUND_MM, bw * scale * 1.05)
        sug_h = min(KEYCHAIN_MAX_BOUND_MM, bh * scale * 1.05)
        return NfcCavityPlan(
            enabled=True,
            fits=False,
            reason=(
                f"NFC cavity {settings.diameter_mm:.1f} mm does not fit this shape "
                f"(largest clear circle ≈ {inscribed_r * 2:.1f} mm). "
                f"Try larger size (suggested ≈ {sug_w:.0f}×{sug_h:.0f} mm) or disable NFC."
            ),
            diameter_mm=settings.diameter_mm,
            depth_mm=depth,
            exterior_wall_mm=wall,
            suggested_width_mm=sug_w,
            suggested_height_mm=sug_h,
        )

    floor_z = wall
    roof_z = wall + depth
    # Pause at cavity roof so the next layer seals above the inserted tag
    pause_z = quantize_up(roof_z, settings.layer_height_mm)
    cavity = Point(cx, cy).buffer(need_r, quad_segs=48)
    return NfcCavityPlan(
        enabled=True,
        fits=True,
        reason="",
        x_mm=cx,
        y_mm=cy,
        diameter_mm=settings.diameter_mm,
        depth_mm=depth,
        exterior_wall_mm=wall,
        floor_z_mm=floor_z,
        roof_z_mm=roof_z,
        pause_z_mm=pause_z,
        region_2d=cavity,
    )


def try_fit_with_growth(
    body: Polygon,
    *,
    width_mm: float,
    height_mm: float,
    thickness_mm: float,
    ring_boss: Polygon | None,
    hole: HoleSpec | None,
    settings: NfcCavitySettings | None = None,
    rebuild_body,
) -> NfcFitResult:
    """Try cavity fit; if needed, grow W/H up to 60 mm and rebuild body via callback.

    ``rebuild_body(width, height) -> (body, ring_boss, hole)``.
    """
    settings = settings or NfcCavitySettings()
    plan = plan_nfc_cavity(
        body,
        thickness_mm=thickness_mm,
        ring_boss=ring_boss,
        hole=hole,
        settings=settings,
        enabled=True,
    )
    if plan.fits:
        return NfcFitResult(plan=plan)

    # Grow toward suggested size within max bound
    w, h = width_mm, height_mm
    for _ in range(6):
        if plan.suggested_width_mm is None:
            break
        nw = min(KEYCHAIN_MAX_BOUND_MM, max(w * 1.08, plan.suggested_width_mm or w))
        nh = min(KEYCHAIN_MAX_BOUND_MM, max(h * 1.08, plan.suggested_height_mm or h))
        if abs(nw - w) < 0.2 and abs(nh - h) < 0.2:
            if nw >= KEYCHAIN_MAX_BOUND_MM - 0.05 and nh >= KEYCHAIN_MAX_BOUND_MM - 0.05:
                break
        w, h = nw, nh
        body2, boss2, hole2 = rebuild_body(w, h)
        plan = plan_nfc_cavity(
            body2,
            thickness_mm=thickness_mm,
            ring_boss=boss2,
            hole=hole2,
            settings=settings,
            enabled=True,
        )
        if plan.fits:
            return NfcFitResult(plan=plan, grown_width_mm=w, grown_height_mm=h)

    return NfcFitResult(plan=plan)


def nfc_spec_from_plan(plan: NfcCavityPlan) -> NfcSpec:
    return NfcSpec(
        enabled=plan.enabled and plan.fits,
        mode=NfcMode.EMBEDDED if plan.enabled else NfcMode.SURFACE,
        width_mm=plan.diameter_mm,
        height_mm=plan.diameter_mm,
        depth_mm=plan.depth_mm,
        x_mm=plan.x_mm,
        y_mm=plan.y_mm,
        diameter_mm=plan.diameter_mm,
        exterior_wall_mm=plan.exterior_wall_mm,
        pause_z_mm=plan.pause_z_mm,
        floor_z_mm=plan.floor_z_mm,
        roof_z_mm=plan.roof_z_mm,
    )


def build_custom_gcode_per_layer_xml(
    *,
    pause_z_mm: float,
    object_id: int = 2,
    gcode: str = "M400 U1",
) -> str:
    """Bambu Studio ``Metadata/custom_gcode_per_layer.xml`` pause marker.

    ``type=\"2\"`` is the pause/custom code layer type used by Studio exports.
    Not verified against a live Studio install in this environment.
    """
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<custom_gcodes_per_layer>\n"
        " <plate>\n"
        f"  <model_id>{int(object_id)}</model_id>\n"
        f'  <layer top_z="{pause_z_mm:.4f}" type="2" extruder="0" color="" '
        f'extra="NFC tag insert" gcode="{gcode}"/>\n'
        " </plate>\n"
        "</custom_gcodes_per_layer>\n"
    )
