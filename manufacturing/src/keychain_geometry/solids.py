"""Stage 3: per-color solid meshes from vector paths + contoured plate.

Uses Trimesh extrusion for now; Manifold3D Boolean upgrade in a follow-up
when the dependency is pinned. Preview and 3MF must consume the same parts.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import trimesh
from shapely.geometry import Polygon
from shapely.ops import unary_union

from keychain_geometry.backing_color import (
    BackingChoice,
    choose_backing_color,
    fit_art_colors,
)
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
    backing: BackingChoice | None = None
    warnings: list[str] = field(default_factory=list)

    @property
    def part_names(self) -> list[str]:
        return [p.name for p in self.parts]


def _prepare_extrude_poly(poly: Polygon) -> Polygon | None:
    """Topology-safe cleanup so noisy / photo-derived paths still extrude."""
    if poly.is_empty or poly.area < 1e-6:
        return None
    g = poly if poly.is_valid else poly.buffer(0)
    if g.is_empty:
        return None
    if g.geom_type == "MultiPolygon":
        return g  # type: ignore[return-value]
    # Tiny simplify in mm-space kills self-touching chord noise without
    # reshaping printable strokes (0.03 mm << nozzle).
    g2 = g.simplify(0.03, preserve_topology=True)
    if g2.is_empty:
        g2 = g
    if not g2.is_valid:
        g2 = g2.buffer(0)
    if g2.is_empty:
        return None
    return g2  # type: ignore[return-value]


def _extrude(poly: Polygon, height: float, z0: float = 0.0) -> trimesh.Trimesh | None:
    if poly.is_empty or poly.area < 1e-6:
        return None
    try:
        simple = _prepare_extrude_poly(poly)
        if simple is None:
            return None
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
        # Fill micro-holes from noisy contours when cheap
        if not mesh.is_watertight:
            try:
                trimesh.repair.fill_holes(mesh)
            except Exception:
                pass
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


def build_solid_model(
    colors: list[ColorPath],
    contour: ContourResult,
    *,
    px_per_mm: float,
    pixel_bounds_center: tuple[float, float],
    thickness_mm: float = 3.0,
    artwork_height_mm: float = 0.6,
    base_hex: str | None = None,
    backing_override_hex: str | None = None,
    max_filaments: int = 4,
    allow_extra_filament_colors: bool = False,
    hole: dict | None = None,
    nfc_pocket: dict | None = None,
) -> SolidModel:
    """
    Build base plate + raised per-color artwork solids.

    Base filament is intelligent B/W backing (or override). Over-budget art
    colours are CIELAB-merged (never dropped). allow_extra_filament_colors
    keeps every art colour when more AMS/manual swaps are available.
    """
    warnings: list[str] = []
    parts: list[SolidPart] = []
    plate = contour.plate

    from keychain_geometry.smooth import SmoothParams, SmoothStrength, smooth_color_paths

    # Smooth artwork paths (px space) before filament fit / extrusion
    smoothed_colors, _smooth_metrics = smooth_color_paths(
        colors,
        SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05),
        px_per_mm=px_per_mm,
    )

    backing = choose_backing_color(
        smoothed_colors,
        max_filaments=max_filaments,
        override_hex=backing_override_hex or base_hex,
        allow_extra_filament_colors=allow_extra_filament_colors,
    )
    warnings.extend(backing.warnings)

    fit = fit_art_colors(
        smoothed_colors, backing.art_max_colors, backing_hex=backing.hex
    )
    art_colors = fit.colors
    warnings.extend(fit.warnings)

    # Physical voids only: keyring hole and optional NFC pocket
    body = plate
    from shapely.geometry import Point

    if hole:
        hx = float(hole.get("x_mm", 0))
        hy = float(hole.get("y_mm", 0))
        hr = float(hole.get("diameter_mm", 5.0)) / 2.0
        body = body.difference(Point(hx, hy).buffer(hr))
        if body.is_empty:
            body = plate

    if nfc_pocket:
        nx = float(nfc_pocket.get("x_mm", 0))
        ny = float(nfc_pocket.get("y_mm", 0))
        nr = float(nfc_pocket.get("diameter_mm", 25.0)) / 2.0
        # Pocket is a shallow void represented as a plate hole for mesh inventory
        # when requested; default pipeline leaves plate solid (pocket as modifier later).
        if nfc_pocket.get("cut_through"):
            body = body.difference(Point(nx, ny).buffer(nr))
            if body.is_empty:
                body = plate

    base_poly = body if isinstance(body, Polygon) else max(body.geoms, key=lambda g: g.area)
    # Letter counters must NOT be holes — plate exterior only (+ ring/NFC voids)
    if getattr(base_poly, "interiors", None) and len(base_poly.interiors) > (1 if hole else 0) + (
        1 if nfc_pocket and nfc_pocket.get("cut_through") else 0
    ):
        # Rebuild with only intentional holes
        from shapely.geometry import Polygon as ShapelyPolygon

        holes = []
        if hole:
            hx = float(hole.get("x_mm", 0))
            hy = float(hole.get("y_mm", 0))
            hr = float(hole.get("diameter_mm", 5.0)) / 2.0
            holes.append(list(Point(hx, hy).buffer(hr).exterior.coords))
        if nfc_pocket and nfc_pocket.get("cut_through"):
            nx = float(nfc_pocket.get("x_mm", 0))
            ny = float(nfc_pocket.get("y_mm", 0))
            nr = float(nfc_pocket.get("diameter_mm", 25.0)) / 2.0
            holes.append(list(Point(nx, ny).buffer(nr).exterior.coords))
        base_poly = ShapelyPolygon(base_poly.exterior, holes)

    base_mesh = _extrude(base_poly, thickness_mm, 0.0)
    if base_mesh is None:
        raise ValueError("base extrusion failed")

    bh = backing.hex
    parts.append(SolidPart(name="base", hex=bh, mesh=base_mesh, role="base"))

    mm_layers = _color_polys_mm(
        art_colors, px_per_mm=px_per_mm, center=pixel_bounds_center
    )
    clip = plate.buffer(-0.05)
    for hx, polys in mm_layers:
        # Never place same-filament art on the plate — it would be invisible.
        if hx.upper() == bh.upper():
            warnings.append(f"art_skipped_same_as_backing:{hx}")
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
        if not combined.is_watertight:
            warnings.append(
                f"approval_required:non_watertight_art:{hx} "
                "(noisy/photo-like region — review before print)"
            )
        parts.append(SolidPart(name=f"art_{hx}", hex=hx, mesh=combined, role="artwork"))

    if not parts:
        raise ValueError("no solid parts produced")
    combined = trimesh.util.concatenate([p.mesh for p in parts])
    bounds = tuple(float(x) for x in combined.bounds.flatten())
    return SolidModel(
        parts=parts,
        thickness_mm=thickness_mm,
        artwork_height_mm=artwork_height_mm,
        bounds_mm=bounds,  # type: ignore[arg-type]
        backing=backing,
        warnings=warnings,
    )
