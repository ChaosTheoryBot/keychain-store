"""Shapely / Trimesh geometry generation for keychain bodies and artwork layers."""

from __future__ import annotations

from typing import Any

import numpy as np
import trimesh
from shapely.affinity import translate
from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

from keychain_manufacturing.artwork import ArtworkResult, masks_to_polygons
from keychain_manufacturing.config import hex_to_rgb
from keychain_manufacturing.models import (
    ArtworkMode,
    ColorMesh,
    JobConfig,
    ManufacturedModel,
    NfcMode,
    ShapeKind,
    TextSpec,
)


def _rounded_rect(hw: float, hh: float, r: float) -> Polygon:
    if r <= 0:
        return box(-hw, -hh, hw, hh)
    r = min(r, hw, hh)
    core = box(-hw + r, -hh, hw - r, hh).union(box(-hw, -hh + r, hw, hh - r))
    corners = [
        Point(-hw + r, -hh + r).buffer(r, quad_segs=24),
        Point(hw - r, -hh + r).buffer(r, quad_segs=24),
        Point(-hw + r, hh - r).buffer(r, quad_segs=24),
        Point(hw - r, hh - r).buffer(r, quad_segs=24),
    ]
    return unary_union([core, *corners])


def oval_polygon(hw: float, hh: float) -> Polygon:
    # Affine-scale a unit circle
    circle = Point(0, 0).buffer(1.0, quad_segs=64)
    from shapely.affinity import scale

    return scale(circle, xfact=hw, yfact=hh, origin=(0, 0))


def build_body_outline(cfg: JobConfig) -> Polygon:
    w, h = cfg.dimensions.width_mm, cfg.dimensions.height_mm
    hw, hh = w / 2.0, h / 2.0
    if cfg.shape == ShapeKind.CIRCLE:
        return Point(0, 0).buffer(min(hw, hh), quad_segs=64)
    if cfg.shape == ShapeKind.OVAL:
        return oval_polygon(hw, hh)
    if cfg.shape == ShapeKind.RECTANGLE:
        return box(-hw, -hh, hw, hh)
    return _rounded_rect(hw, hh, cfg.corner_radius_mm)


def hole_polygon(cfg: JobConfig) -> Polygon:
    r = cfg.hole.diameter_mm / 2.0
    return Point(cfg.hole.x_mm, cfg.hole.y_mm).buffer(r, quad_segs=48)


def extrude_polygon(
    poly: Polygon,
    height: float,
    z0: float = 0.0,
) -> trimesh.Trimesh:
    """Extrude a (multi)polygon into a watertight mesh."""
    if poly.is_empty or height <= 0:
        return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))

    cleaned = _clean_poly(poly)
    if cleaned.is_empty:
        return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))

    geoms = [cleaned] if cleaned.geom_type == "Polygon" else list(cleaned.geoms)
    meshes: list[trimesh.Trimesh] = []
    for g in geoms:
        if g.is_empty or g.area < 1e-6:
            continue
        if g.geom_type == "MultiPolygon":
            for sub in g.geoms:
                m = _extrude_single(sub, height, z0)
                if len(m.faces):
                    meshes.append(m)
        elif g.geom_type == "Polygon":
            m = _extrude_single(g, height, z0)
            if len(m.faces):
                meshes.append(m)
    if not meshes:
        return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))
    if len(meshes) == 1:
        return ensure_watertight(meshes[0])
    combined = trimesh.util.concatenate(meshes)
    return ensure_watertight(combined)


def _clean_poly(poly):
    from shapely.validation import make_valid

    g = make_valid(poly) if not poly.is_valid else poly
    if g.is_empty:
        return g
    # Slight positive buffer then negative to heal self-touches / micro gaps
    g = g.buffer(0.02).buffer(-0.02)
    if g.is_empty:
        g = make_valid(poly).buffer(0)
    if hasattr(g, "simplify"):
        g = g.simplify(0.04, preserve_topology=True)
    return g


def _extrude_single(poly: Polygon, height: float, z0: float) -> trimesh.Trimesh:
    poly = _clean_poly(poly)
    if poly.is_empty or poly.geom_type != "Polygon":
        if poly.geom_type == "MultiPolygon" and len(poly.geoms):
            meshes = [_extrude_single(g, height, z0) for g in poly.geoms if g.area > 1e-6]
            meshes = [m for m in meshes if len(m.faces)]
            if not meshes:
                return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))
            return ensure_watertight(trimesh.util.concatenate(meshes))
        return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))
    try:
        mesh = trimesh.creation.extrude_polygon(poly, height=height)
    except Exception:
        # Fallback: exterior only (drop holes)
        simple = Polygon(poly.exterior)
        if simple.is_empty or simple.area < 1e-6:
            return trimesh.Trimesh(vertices=np.zeros((0, 3)), faces=np.zeros((0, 3), dtype=int))
        mesh = trimesh.creation.extrude_polygon(simple, height=height)
    mesh.apply_translation([0, 0, z0])
    trimesh.repair.fix_normals(mesh)
    return ensure_watertight(mesh)


def boolean_difference(a: trimesh.Trimesh, b: trimesh.Trimesh) -> trimesh.Trimesh:
    """Subtract b from a. Prefer manifold engine; fall back to polygon-level caller."""
    if a.is_empty or len(a.faces) == 0:
        return a
    if b.is_empty or len(b.faces) == 0:
        return a
    try:
        result = a.difference(b, engine="manifold")
        if isinstance(result, list):
            result = trimesh.util.concatenate(result) if result else a
        if result is None or (hasattr(result, "is_empty") and result.is_empty):
            # Try blender-less path via remesh skip
            return a
        return result
    except Exception:
        try:
            result = trimesh.boolean.difference([a, b], engine="auto")
            if isinstance(result, list):
                return trimesh.util.concatenate(result) if result else a
            return result if result is not None else a
        except Exception:
            return a


def text_polygons(spec: TextSpec, clip: Polygon | None = None) -> list[Polygon]:
    """Rasterize text with PIL and convert to polygons (mm coords already in spec offset)."""
    from PIL import Image, ImageDraw, ImageFont

    from keychain_manufacturing.artwork import masks_to_polygons

    # Oversample for smoother outlines
    scale = 20  # px per mm
    # Estimate canvas
    font_px = max(8, int(spec.font_size_mm * scale))
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", font_px)
    except OSError:
        font = ImageFont.load_default()

    # Measure
    tmp = Image.new("L", (8, 8), 0)
    draw = ImageDraw.Draw(tmp)
    bbox = draw.textbbox((0, 0), spec.content, font=font)
    tw = max(8, bbox[2] - bbox[0] + 4)
    th = max(8, bbox[3] - bbox[1] + 4)
    img = Image.new("L", (tw, th), 0)
    draw = ImageDraw.Draw(img)
    draw.text((-bbox[0] + 2, -bbox[1] + 2), spec.content, fill=255, font=font)
    mask = np.array(img) > 128
    width_mm = tw / scale
    height_mm = th / scale
    polys = masks_to_polygons(mask, width_mm, height_mm, simplify_mm=0.08)
    shifted = []
    for p in polys:
        p2 = translate(p, xoff=spec.x_mm, yoff=spec.y_mm)
        if clip is not None:
            p2 = p2.intersection(clip)
        if not p2.is_empty:
            if p2.geom_type == "Polygon":
                shifted.append(p2)
            elif p2.geom_type == "MultiPolygon":
                shifted.extend(list(p2.geoms))
    return shifted


def nfc_recess_polygon(cfg: JobConfig) -> Polygon | None:
    if not cfg.nfc.enabled or cfg.nfc.mode != NfcMode.RECESSED:
        return None
    hw, hh = cfg.nfc.width_mm / 2.0, cfg.nfc.height_mm / 2.0
    return box(
        cfg.nfc.x_mm - hw,
        cfg.nfc.y_mm - hh,
        cfg.nfc.x_mm + hw,
        cfg.nfc.y_mm + hh,
    )


def generate_model(
    cfg: JobConfig,
    artwork: ArtworkResult | None = None,
) -> ManufacturedModel:
    """Build separate watertight meshes per color/material."""
    outline = build_body_outline(cfg)
    hole = hole_polygon(cfg)
    body_2d = outline.difference(hole)
    if body_2d.is_empty:
        raise ValueError("body geometry empty after hole subtraction")

    thickness = cfg.dimensions.thickness_mm
    artwork_h = cfg.artwork_height_mm
    parts: list[ColorMesh] = []

    # --- Base body ---
    # For raised artwork: full body thickness; artwork sits on top.
    # For recessed: body is full thickness; artwork regions cut then filled with color layers.
    base_height = thickness
    nfc_poly = nfc_recess_polygon(cfg)
    base_mesh = extrude_polygon(body_2d, base_height, z0=0.0)

    # NFC recessed pocket from top
    if nfc_poly is not None and cfg.nfc.depth_mm > 0:
        # Clip NFC to body
        nfc_clipped = nfc_poly.intersection(body_2d)
        if not nfc_clipped.is_empty:
            cutter = extrude_polygon(
                nfc_clipped,
                cfg.nfc.depth_mm + 0.05,
                z0=thickness - cfg.nfc.depth_mm,
            )
            base_mesh = boolean_difference(base_mesh, cutter)

    # Map colors from config or artwork
    color_map = {c.hex.upper(): c for c in cfg.colors}

    def filament_for(hx: str, default_extruder: int) -> tuple[str, int, str]:
        key = hx.upper()
        if key in color_map:
            c = color_map[key]
            return c.hex, c.extruder, c.filament_id
        # fuzzy: match ignoring case
        for k, c in color_map.items():
            if k.lstrip("#") == key.lstrip("#"):
                return c.hex, c.extruder, c.filament_id
        return hx, default_extruder, ""

    base_hex, base_ex, base_fid = filament_for(cfg.base_color_hex, 1)
    # If base not in colors list, use extruder 1
    if cfg.colors:
        # Prefer matching inventory entry
        matched = next((c for c in cfg.colors if c.hex.upper() == cfg.base_color_hex.upper()), None)
        if matched:
            base_hex, base_ex, base_fid = matched.hex, matched.extruder, matched.filament_id

    # Artwork layers
    art_meshes: list[ColorMesh] = []
    if artwork is not None:
        w_mm = cfg.dimensions.width_mm
        h_mm = cfg.dimensions.height_mm
        # Clip artwork to printable area inset from hole
        clip = body_2d.buffer(-0.2) if body_2d.area > 1 else body_2d

        for i, layer in enumerate(artwork.layers):
            polys = masks_to_polygons(layer.mask, w_mm, h_mm, simplify_mm=0.06)
            if not polys:
                continue
            merged = unary_union(polys).intersection(clip)
            if merged.is_empty:
                continue
            hx, ex, fid = filament_for(layer.hex, i + 2)

            if cfg.artwork_mode == ArtworkMode.RAISED:
                mesh = extrude_polygon(merged, artwork_h, z0=thickness)
                art_meshes.append(ColorMesh(f"art_{hx}", hx, ex, mesh, fid))
            else:
                # Recessed: cut from base, then fill with color layer
                depth = min(artwork_h, thickness * 0.6)
                cutter = extrude_polygon(merged, depth + 0.05, z0=thickness - depth)
                base_mesh = boolean_difference(base_mesh, cutter)
                fill = extrude_polygon(merged, depth, z0=thickness - depth)
                art_meshes.append(ColorMesh(f"art_{hx}", hx, ex, fill, fid))

    # Customer text
    if cfg.text and cfg.text.content.strip():
        tpolys = text_polygons(cfg.text, clip=body_2d)
        if tpolys:
            merged = unary_union(tpolys)
            hx, ex, fid = filament_for(cfg.text.color_hex, len(art_meshes) + 2)
            if cfg.artwork_mode == ArtworkMode.RAISED:
                mesh = extrude_polygon(merged, cfg.text.height_mm, z0=thickness)
            else:
                depth = min(cfg.text.height_mm, thickness * 0.5)
                cutter = extrude_polygon(merged, depth + 0.05, z0=thickness - depth)
                base_mesh = boolean_difference(base_mesh, cutter)
                mesh = extrude_polygon(merged, depth, z0=thickness - depth)
            art_meshes.append(ColorMesh("text", hx, ex, mesh, fid))

    # Clean base
    if len(base_mesh.faces) > 0:
        base_mesh.remove_unreferenced_vertices()
        trimesh.repair.fix_normals(base_mesh)

    parts.append(ColorMesh("base", base_hex, base_ex, base_mesh, base_fid))
    parts.extend(art_meshes)

    # Drop empty meshes
    parts = [p for p in parts if p.mesh is not None and len(p.mesh.faces) > 0]

    bounds = None
    if parts:
        combined = trimesh.util.concatenate([p.mesh for p in parts])
        bounds = tuple(float(x) for x in combined.bounds.flatten())

    return ManufacturedModel(job_id=cfg.job_id, parts=parts, body_bounds=bounds)


def mesh_volume(mesh: trimesh.Trimesh) -> float:
    if mesh.is_empty or len(mesh.faces) == 0:
        return 0.0
    try:
        return float(abs(mesh.volume))
    except Exception:
        return 0.0


def ensure_watertight(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    """Best-effort repair; may still fail validation afterward."""
    if mesh.is_empty or len(mesh.faces) == 0:
        return mesh
    mesh.merge_vertices(merge_tex=True, merge_norm=True)
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    trimesh.repair.fix_normals(mesh)
    try:
        trimesh.repair.fill_holes(mesh)
    except Exception:
        pass
    try:
        trimesh.repair.broken_faces(mesh, color=None)
    except Exception:
        pass
    # Drop degenerate faces
    try:
        mask = mesh.nondegenerate_faces()
        mesh.update_faces(mask)
        mesh.remove_unreferenced_vertices()
    except Exception:
        pass
    trimesh.repair.fix_normals(mesh)
    return mesh


def colorize_preview_mesh(model: ManufacturedModel) -> Any:
    """Concatenate meshes with vertex colors for preview rendering."""
    meshes = []
    for part in model.parts:
        m = part.mesh.copy()
        r, g, b = hex_to_rgb(part.hex)
        colors = np.tile([r, g, b, 255], (len(m.vertices), 1)).astype(np.uint8)
        m.visual.vertex_colors = colors
        meshes.append(m)
    if not meshes:
        return None
    return trimesh.util.concatenate(meshes)
