"""Stage 3: per-color solid meshes from vector paths + contoured plate.

Uses Trimesh extrusion for now; Manifold3D Boolean upgrade in a follow-up
when the dependency is pinned. Preview and 3MF must consume the same parts.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import trimesh
from shapely.geometry import Polygon
from shapely.ops import unary_union

from keychain_geometry.contour import ContourResult
from keychain_geometry.vectorize import ColorPath


@dataclass
class SolidPart:
    name: str
    hex: str
    mesh: trimesh.Trimesh
    role: str  # base | artwork | text | modifier


@dataclass
class SolidModel:
    parts: list[SolidPart] = field(default_factory=list)
    thickness_mm: float = 3.0
    artwork_height_mm: float = 0.6
    bounds_mm: tuple[float, float, float, float, float, float] | None = None

    @property
    def part_names(self) -> list[str]:
        return [p.name for p in self.parts]


def _extrude(poly: Polygon, height: float, z0: float = 0.0) -> trimesh.Trimesh | None:
    if poly.is_empty or poly.area < 1e-6:
        return None
    try:
        simple = poly if poly.is_valid else poly.buffer(0)
        if simple.geom_type == "MultiPolygon":
            meshes = []
            for g in simple.geoms:
                m = _extrude(g, height, z0)
                if m is not None:
                    meshes.append(m)
            if not meshes:
                return None
            return trimesh.util.concatenate(meshes)
        mesh = trimesh.creation.extrude_polygon(simple, height=height)
        mesh.apply_translation([0, 0, z0])
        return mesh
    except Exception:
        return None


def _color_polys_mm(
    colors: list[ColorPath],
    *,
    px_per_mm: float,
    center: tuple[float, float],
) -> list[tuple[str, list[Polygon]]]:
    from shapely import affinity

    cx, cy = center
    scale = 1.0 / max(px_per_mm, 1e-6)
    out: list[tuple[str, list[Polygon]]] = []
    for c in colors:
        mm_polys: list[Polygon] = []
        for p in c.polygons:
            g = affinity.translate(p, xoff=-cx, yoff=-cy)
            g = affinity.scale(g, xfact=scale, yfact=-scale, origin=(0, 0))
            if g.geom_type == "Polygon" and g.area > 1e-6:
                mm_polys.append(g)
            elif g.geom_type == "MultiPolygon":
                mm_polys.extend([x for x in g.geoms if x.area > 1e-6])
        if mm_polys:
            out.append((c.hex, mm_polys))
    return out


def _pick_base_hex(colors: list[ColorPath]) -> str | None:
    """Prefer the color with the single largest island (solid body), not speckles."""
    best_hex: str | None = None
    best_island = -1.0
    for c in colors:
        if not c.polygons:
            continue
        island = max(p.area for p in c.polygons)
        if island > best_island:
            best_island = island
            best_hex = c.hex
    return best_hex


def build_solid_model(
    colors: list[ColorPath],
    contour: ContourResult,
    *,
    px_per_mm: float,
    pixel_bounds_center: tuple[float, float],
    thickness_mm: float = 3.0,
    artwork_height_mm: float = 0.6,
    base_hex: str | None = None,
    hole: dict | None = None,
) -> SolidModel:
    """
    Build base plate + raised per-color artwork solids.

    Base filament defaults to the color with the largest single island
    (swoosh / body), not a fragmented gap-filler that only wins on sum.
    """
    parts: list[SolidPart] = []
    plate = contour.plate

    # Ring hole
    body = plate
    if hole:
        from shapely.geometry import Point

        hx = float(hole.get("x_mm", 0))
        hy = float(hole.get("y_mm", 0))
        hr = float(hole.get("diameter_mm", 5.0)) / 2.0
        body = plate.difference(Point(hx, hy).buffer(hr))
        if body.is_empty:
            body = plate

    base_mesh = _extrude(
        body if isinstance(body, Polygon) else max(body.geoms, key=lambda g: g.area),
        thickness_mm,
        0.0,
    )
    if base_mesh is None:
        raise ValueError("base extrusion failed")

    bh = base_hex or _pick_base_hex(colors) or "#F5F5F0"
    parts.append(SolidPart(name="base", hex=bh, mesh=base_mesh, role="base"))

    mm_layers = _color_polys_mm(colors, px_per_mm=px_per_mm, center=pixel_bounds_center)
    clip = plate.buffer(-0.05)
    for hx, polys in mm_layers:
        if hx.upper() == bh.upper() and len(mm_layers) > 1:
            # Skip base filament as raised duplicate of plate fill
            continue
        merged = unary_union(polys).intersection(clip)
        if merged.is_empty:
            continue
        island_meshes = []
        geoms = [merged] if merged.geom_type == "Polygon" else list(getattr(merged, "geoms", []))
        for g in geoms:
            if g.is_empty or g.area < 1e-4:
                continue
            mesh = _extrude(g, artwork_height_mm, thickness_mm)
            if mesh is not None and len(mesh.faces):
                island_meshes.append(mesh)
        if not island_meshes:
            continue
        combined = (
            island_meshes[0]
            if len(island_meshes) == 1
            else trimesh.util.concatenate(island_meshes)
        )
        parts.append(SolidPart(name=f"art_{hx}", hex=hx, mesh=combined, role="artwork"))

    combined = trimesh.util.concatenate([p.mesh for p in parts])
    bounds = tuple(float(x) for x in combined.bounds.flatten())
    return SolidModel(
        parts=parts,
        thickness_mm=thickness_mm,
        artwork_height_mm=artwork_height_mm,
        bounds_mm=bounds,  # type: ignore[arg-type]
    )
