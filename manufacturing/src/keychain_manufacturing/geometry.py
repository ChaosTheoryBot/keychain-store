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
    HoleSpec,
    JobConfig,
    ManufacturedModel,
    NfcMode,
    ShapeKind,
    TextSpec,
)
from keychain_manufacturing.nfc_cavity import (
    NfcCavitySettings,
    nfc_spec_from_plan,
    plan_nfc_cavity,
)
from keychain_manufacturing.reinforcement import build_ring_reinforcement_modifier
from keychain_manufacturing.silhouette import (
    SilhouetteError,
    SilhouetteResult,
    attach_nameplate,
    build_silhouette_from_mask,
    fit_text_in_silhouette,
    normalize_ring_side,
    opaque_mask_from_layers,
    opaque_mask_from_rgba,
    place_ring_boss,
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


def build_plaque_outline(cfg: JobConfig) -> Polygon:
    """Geometric plaque outlines (circle / square / rect / oval)."""
    w, h = cfg.dimensions.width_mm, cfg.dimensions.height_mm
    if cfg.shape == ShapeKind.SQUARE:
        side = min(w, h)
        hw = hh = side / 2.0
    else:
        hw, hh = w / 2.0, h / 2.0
    if cfg.shape == ShapeKind.CIRCLE:
        return Point(0, 0).buffer(min(hw, hh), quad_segs=64)
    if cfg.shape == ShapeKind.OVAL:
        return oval_polygon(hw, hh)
    if cfg.shape == ShapeKind.RECTANGLE:
        # Slight rounded corners (owner: square/rectangle not sharp)
        return _rounded_rect(hw, hh, min(max(cfg.corner_radius_mm, 1.5), 2.5))
    if cfg.shape == ShapeKind.SQUARE:
        # Slight corner radius so edges print cleanly without sharp spikes
        return _rounded_rect(hw, hh, min(cfg.corner_radius_mm, 2.0))
    return _rounded_rect(hw, hh, cfg.corner_radius_mm)


def resolve_silhouette(
    cfg: JobConfig,
    artwork: ArtworkResult | None = None,
) -> SilhouetteResult:
    """Build subject-shaped body from artwork (required for silhouette shape)."""
    if artwork is None and not cfg.artwork_path:
        raise SilhouetteError(
            "silhouette shape requires artwork — provide artwork_path or processed artwork"
        )

    border = max(cfg.silhouette_border_mm, cfg.tolerances.min_wall_mm * 0.75)
    tw = cfg.dimensions.width_mm
    th = cfg.dimensions.height_mm

    if artwork is not None and artwork.layers:
        mask = opaque_mask_from_layers([L.mask for L in artwork.layers])
    elif artwork is not None and artwork.quantized_rgba is not None:
        mask = opaque_mask_from_rgba(artwork.quantized_rgba)
    else:
        from keychain_manufacturing.silhouette import silhouette_mask_from_artwork_path

        mask = silhouette_mask_from_artwork_path(
            cfg.artwork_path,  # type: ignore[arg-type]
            target_width_mm=tw,
            target_height_mm=th,
        )

    # Auto ring-boss unless the job explicitly disables it (hole.auto=False).
    auto_ring = cfg.hole.auto
    hole_override = None if auto_ring else cfg.hole
    want_nameplate = bool(
        cfg.nameplate
        or (cfg.text and cfg.text.content and cfg.text.content.strip())
    )

    return build_silhouette_from_mask(
        mask,
        target_width_mm=tw,
        target_height_mm=th,
        border_mm=border,
        hole_diameter_mm=cfg.hole.diameter_mm,
        tolerances=cfg.tolerances,
        auto_ring=auto_ring,
        hole_override=hole_override,
        ring_x_bias=cfg.ring_x_bias,
        ring_side=cfg.ring_side,
        nameplate=want_nameplate,
    )


def build_geometric_body_with_ring(
    cfg: JobConfig,
) -> tuple[Polygon, HoleSpec, Polygon | None, Polygon | None]:
    """Build plaque + fresh ring boss for geometric shapes (rebuild from scratch)."""
    ring_side = normalize_ring_side(cfg.ring_side, cfg.ring_x_bias)
    boss_od = cfg.hole.diameter_mm + 2.0 * cfg.tolerances.min_wall_mm + 0.4
    # Shrink plaque so finished bounds (body + boss) stay within 60 mm
    reserve = boss_od * 0.7
    w = cfg.dimensions.width_mm
    h = cfg.dimensions.height_mm
    if ring_side == "top":
        fit_w, fit_h = w, max(18.0, h - reserve)
    else:
        fit_w, fit_h = max(18.0, w - reserve), h

    # Temporarily override dims for outline, then restore via local copies
    saved = (cfg.dimensions.width_mm, cfg.dimensions.height_mm)
    cfg.dimensions.width_mm = fit_w
    cfg.dimensions.height_mm = fit_h
    try:
        outline = build_plaque_outline(cfg)
    finally:
        cfg.dimensions.width_mm, cfg.dimensions.height_mm = saved

    plate = None
    if cfg.nameplate or (cfg.text and cfg.text.content and cfg.text.content.strip()):
        outline, plate = attach_nameplate(outline)

    if cfg.hole.auto:
        body, hole, boss = place_ring_boss(
            outline,
            hole_diameter_mm=cfg.hole.diameter_mm,
            min_wall_mm=cfg.tolerances.min_wall_mm,
            x_bias=cfg.ring_x_bias,
            side=ring_side,
        )
    else:
        body, hole, boss = outline, cfg.hole, None

    # Center finished body
    minx, miny, maxx, maxy = body.bounds
    ox = -(minx + maxx) / 2.0
    oy = -(miny + maxy) / 2.0
    body = translate(body, xoff=ox, yoff=oy)
    if boss is not None:
        boss = translate(boss, xoff=ox, yoff=oy)
    if plate is not None:
        plate = translate(plate, xoff=ox, yoff=oy)
    hole = HoleSpec(
        x_mm=hole.x_mm + ox,
        y_mm=hole.y_mm + oy,
        diameter_mm=hole.diameter_mm,
        auto=hole.auto,
    )

    bw = maxx - minx
    bh = maxy - miny
    if bw > cfg.dimensions.width_mm + 1e-3 or bh > cfg.dimensions.height_mm + 1e-3:
        # Scale down around origin to fit target envelope
        from shapely.affinity import scale as shp_scale

        sx = cfg.dimensions.width_mm / max(bw, 1e-6)
        sy = cfg.dimensions.height_mm / max(bh, 1e-6)
        s = min(sx, sy, 1.0) * 0.98
        body = shp_scale(body, xfact=s, yfact=s, origin=(0, 0))
        if boss is not None:
            boss = shp_scale(boss, xfact=s, yfact=s, origin=(0, 0))
        if plate is not None:
            plate = shp_scale(plate, xfact=s, yfact=s, origin=(0, 0))
        hole = HoleSpec(
            x_mm=hole.x_mm * s,
            y_mm=hole.y_mm * s,
            diameter_mm=hole.diameter_mm,  # hole size stays absolute — re-place if needed
            auto=True,
        )
        # Re-place boss at absolute hole size after scale
        body_no_boss = outline
        body_no_boss = translate(body_no_boss, xoff=ox, yoff=oy)
        body_no_boss = shp_scale(body_no_boss, xfact=s, yfact=s, origin=(0, 0))
        body, hole, boss = place_ring_boss(
            body_no_boss,
            hole_diameter_mm=cfg.hole.diameter_mm,
            min_wall_mm=cfg.tolerances.min_wall_mm,
            side=ring_side,
        )
        minx, miny, maxx, maxy = body.bounds
        ox2 = -(minx + maxx) / 2.0
        oy2 = -(miny + maxy) / 2.0
        body = translate(body, xoff=ox2, yoff=oy2)
        if boss is not None:
            boss = translate(boss, xoff=ox2, yoff=oy2)
        if plate is not None:
            plate = translate(plate, xoff=ox2, yoff=oy2)
        hole = HoleSpec(
            x_mm=hole.x_mm + ox2,
            y_mm=hole.y_mm + oy2,
            diameter_mm=hole.diameter_mm,
            auto=True,
        )

    return body, hole, boss, plate


def build_body_outline(
    cfg: JobConfig,
    artwork: ArtworkResult | None = None,
    silhouette: SilhouetteResult | None = None,
) -> Polygon:
    """Body outline polygon. Silhouette uses subject shape; else legacy plaque."""
    if cfg.shape == ShapeKind.SILHOUETTE:
        sil = silhouette or resolve_silhouette(cfg, artwork)
        return sil.body
    return build_plaque_outline(cfg)


def hole_polygon(cfg: JobConfig, hole: HoleSpec | None = None) -> Polygon:
    h = hole or cfg.hole
    r = h.diameter_mm / 2.0
    return Point(h.x_mm, h.y_mm).buffer(r, quad_segs=48)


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
    """Legacy rectangular recess (top-face) for mode=recessed."""
    if not cfg.nfc.enabled or cfg.nfc.mode != NfcMode.RECESSED:
        return None
    hw, hh = cfg.nfc.width_mm / 2.0, cfg.nfc.height_mm / 2.0
    return box(
        cfg.nfc.x_mm - hw,
        cfg.nfc.y_mm - hh,
        cfg.nfc.x_mm + hw,
        cfg.nfc.y_mm + hh,
    )


def nfc_cavity_disk(cfg: JobConfig) -> Polygon | None:
    """Embedded cylindrical cavity footprint (XY)."""
    if not cfg.nfc.enabled or cfg.nfc.mode != NfcMode.EMBEDDED:
        return None
    if not cfg.nfc.fit_ok:
        return None
    r = (cfg.nfc.diameter_mm or cfg.nfc.width_mm) / 2.0
    return Point(cfg.nfc.x_mm, cfg.nfc.y_mm).buffer(r, quad_segs=48)


def generate_model(
    cfg: JobConfig,
    artwork: ArtworkResult | None = None,
) -> ManufacturedModel:
    """Build separate watertight meshes per color/material.

    For ``shape=silhouette`` the body follows the artwork subject outline
    (not a round/rect plaque), with automatic ring-boss placement.
    Geometric shapes (circle / square / rectangle) also rebuild a fresh
    ring attachment for the selected left / top / right position.
    """
    sil: SilhouetteResult | None = None
    ring_boss_2d = None
    nameplate_2d = None
    ring_side = normalize_ring_side(cfg.ring_side, cfg.ring_x_bias)
    if cfg.shape == ShapeKind.SILHOUETTE:
        sil = resolve_silhouette(cfg, artwork)
        # Persist auto-placed hole back onto config for validation/export
        cfg.hole = sil.hole
        outline = sil.body
        ring_boss_2d = sil.ring_boss
        nameplate_2d = sil.nameplate
        # Artwork is mapped into the subject (inside the border), not the full body
        art_frame = sil.subject
    else:
        outline, hole_spec, ring_boss_2d, nameplate_2d = build_geometric_body_with_ring(
            cfg
        )
        cfg.hole = hole_spec
        art_frame = outline

    hole = hole_polygon(cfg)
    body_2d = outline.difference(hole)
    if body_2d.is_empty:
        raise SilhouetteError("body geometry empty after hole subtraction")
    if body_2d.geom_type == "MultiPolygon":
        # Hole should not split the body into disconnected printable pieces
        pieces = [g for g in body_2d.geoms if g.area > 1e-3]
        if len(pieces) > 1:
            raise SilhouetteError(
                f"hole split body into {len(pieces)} disconnected pieces — "
                "refusing to export a broken keychain"
            )
        body_2d = max(pieces, key=lambda g: g.area) if pieces else body_2d

    thickness = cfg.dimensions.thickness_mm
    parts: list[ColorMesh] = []
    nfc_pause_z: float | None = None
    nfc_cavity_2d = None
    from keychain_manufacturing.models import NOZZLE_PROFILES as _NP
    from keychain_manufacturing.relief import (
        build_relief_plan,
        height_for_layer_hex,
        normalize_finish,
        quantize_height_mm,
    )

    _prof = _NP.get(cfg.nozzle_mm) or next(iter(_NP.values()))
    layer_h = _prof.layer_height_mm
    finish = normalize_finish(cfg.finish)
    relief = build_relief_plan(
        artwork,
        finish=finish,
        layer_height_mm=layer_h,
        region_overrides=cfg.region_overrides,
        min_feature_mm=cfg.tolerances.min_feature_mm,
    )
    # Keep cfg.artwork_height_mm aligned to finish raise for validation/export
    artwork_h = relief.raise_mm if relief.raise_mm > 0 else quantize_height_mm(
        cfg.artwork_height_mm, layer_h
    )
    if finish.value == "flat":
        artwork_h = 0.0
    cfg.artwork_height_mm = artwork_h
    cfg.finish = finish.value

    # --- Embedded NFC cavity placement (may grow dims within 60 mm) ---
    if cfg.nfc.enabled and cfg.nfc.mode in (NfcMode.EMBEDDED, NfcMode.SURFACE):
        # Product upgrade defaults to embedded cylindrical cavity
        if cfg.nfc.mode == NfcMode.SURFACE:
            cfg.nfc.mode = NfcMode.EMBEDDED
        settings = NfcCavitySettings(
            diameter_mm=cfg.nfc.diameter_mm or 25.5,
            depth_mm=cfg.nfc.depth_mm or 0.5,
            exterior_wall_mm=cfg.nfc.exterior_wall_mm or 0.8,
            layer_height_mm=layer_h,
        )
        plan = plan_nfc_cavity(
            outline,
            thickness_mm=thickness,
            ring_boss=ring_boss_2d,
            hole=cfg.hole,
            settings=settings,
            enabled=True,
        )
        if not plan.fits and plan.suggested_width_mm:
            # Auto-grow envelope and rebuild geometric/silhouette body once
            from shapely.affinity import scale as shp_scale

            minx, miny, maxx, maxy = outline.bounds
            bw, bh = max(maxx - minx, 1e-3), max(maxy - miny, 1e-3)
            sx = min(60.0 / bw, (plan.suggested_width_mm or bw) / bw)
            sy = min(60.0 / bh, (plan.suggested_height_mm or bh) / bh)
            s = min(sx, sy)
            if s > 1.01:
                outline = shp_scale(outline, xfact=s, yfact=s, origin=(0, 0))
                if ring_boss_2d is not None:
                    ring_boss_2d = shp_scale(ring_boss_2d, xfact=s, yfact=s, origin=(0, 0))
                art_frame = shp_scale(art_frame, xfact=s, yfact=s, origin=(0, 0))
                cfg.hole = HoleSpec(
                    x_mm=cfg.hole.x_mm * s,
                    y_mm=cfg.hole.y_mm * s,
                    diameter_mm=cfg.hole.diameter_mm,
                    auto=cfg.hole.auto,
                )
                cfg.dimensions.width_mm = min(60.0, cfg.dimensions.width_mm * s)
                cfg.dimensions.height_mm = min(60.0, cfg.dimensions.height_mm * s)
                hole = hole_polygon(cfg)
                body_2d = outline.difference(hole)
                plan = plan_nfc_cavity(
                    outline,
                    thickness_mm=thickness,
                    ring_boss=ring_boss_2d,
                    hole=cfg.hole,
                    settings=settings,
                    enabled=True,
                )
        cfg.nfc = nfc_spec_from_plan(plan)
        cfg.nfc.fit_ok = plan.fits
        cfg.nfc.fit_reason = plan.reason
        if plan.fits:
            nfc_cavity_2d = plan.region_2d
            nfc_pause_z = plan.pause_z_mm

    # --- Base body ---
    base_height = thickness
    nfc_poly = nfc_recess_polygon(cfg)
    base_mesh = extrude_polygon(body_2d, base_height, z0=0.0)
    if len(base_mesh.faces) == 0:
        raise SilhouetteError("base mesh extrusion produced no faces")

    # Legacy NFC recessed pocket from top
    if nfc_poly is not None and cfg.nfc.depth_mm > 0:
        nfc_clipped = nfc_poly.intersection(body_2d)
        if not nfc_clipped.is_empty:
            cutter = extrude_polygon(
                nfc_clipped,
                cfg.nfc.depth_mm + 0.05,
                z0=thickness - cfg.nfc.depth_mm,
            )
            base_mesh = boolean_difference(base_mesh, cutter)

    # Embedded NFC: internal cavity above back wall (z = exterior_wall … roof)
    if (
        cfg.nfc.enabled
        and cfg.nfc.mode == NfcMode.EMBEDDED
        and cfg.nfc.fit_ok
        and nfc_cavity_2d is not None
    ):
        floor_z = cfg.nfc.floor_z_mm or cfg.nfc.exterior_wall_mm
        depth = cfg.nfc.depth_mm
        cutter = extrude_polygon(nfc_cavity_2d, depth + 0.02, z0=floor_z)
        base_mesh = boolean_difference(base_mesh, cutter)

    color_map = {c.hex.upper(): c for c in cfg.colors}

    def filament_for(hx: str, default_extruder: int) -> tuple[str, int, str]:
        key = hx.upper()
        if key in color_map:
            c = color_map[key]
            return c.hex, c.extruder, c.filament_id
        for k, c in color_map.items():
            if k.lstrip("#") == key.lstrip("#"):
                return c.hex, c.extruder, c.filament_id
        return hx, default_extruder, ""

    base_hex, base_ex, base_fid = filament_for(cfg.base_color_hex, 1)
    if cfg.colors:
        matched = next(
            (c for c in cfg.colors if c.hex.upper() == cfg.base_color_hex.upper()),
            None,
        )
        if matched:
            base_hex, base_ex, base_fid = matched.hex, matched.extruder, matched.filament_id

    # Clip artwork to subject interior (inside border), away from hole
    clip = art_frame.buffer(-0.15) if art_frame.area > 1 else art_frame
    clip = clip.difference(hole.buffer(cfg.tolerances.min_wall_mm * 0.5))
    if clip.is_empty:
        clip = art_frame.intersection(body_2d)

    art_meshes: list[ColorMesh] = []
    if artwork is not None:
        # Map artwork masks into the subject bounding box (not the full plaque box)
        minx, miny, maxx, maxy = art_frame.bounds
        w_mm = max(maxx - minx, 1e-3)
        h_mm = max(maxy - miny, 1e-3)
        cx = (minx + maxx) / 2.0
        cy = (miny + maxy) / 2.0

        for i, layer in enumerate(artwork.layers):
            polys = masks_to_polygons(layer.mask, w_mm, h_mm, simplify_mm=0.06)
            if not polys:
                continue
            shifted = [translate(p, xoff=cx, yoff=cy) for p in polys]
            merged = unary_union(shifted).intersection(clip)
            if merged.is_empty:
                continue
            hx, ex, fid = filament_for(layer.hex, i + 2)
            layer_h_mm = height_for_layer_hex(relief, layer.hex)

            if cfg.artwork_mode == ArtworkMode.RAISED:
                if layer_h_mm <= 1e-6:
                    # Flat / flush region — still a thin color film for AMS visibility
                    film = max(layer_h, 0.08)
                    mesh = extrude_polygon(merged, film, z0=thickness)
                else:
                    mesh = extrude_polygon(merged, layer_h_mm, z0=thickness)
                if len(mesh.faces) == 0:
                    continue
                art_meshes.append(ColorMesh(f"art_{hx}", hx, ex, mesh, fid))
            else:
                depth = min(max(layer_h_mm, artwork_h), thickness * 0.6)
                if depth <= 1e-6:
                    continue
                cutter = extrude_polygon(merged, depth + 0.05, z0=thickness - depth)
                base_mesh = boolean_difference(base_mesh, cutter)
                fill = extrude_polygon(merged, depth, z0=thickness - depth)
                if len(fill.faces) == 0:
                    continue
                art_meshes.append(ColorMesh(f"art_{hx}", hx, ex, fill, fid))

    # Nameplate face color (optional AMS region on the integrated plate)
    if nameplate_2d is not None and cfg.nameplate_bg_hex:
        plate_clip = nameplate_2d.difference(hole.buffer(0.2))
        if not plate_clip.is_empty:
            hx, ex, fid = filament_for(cfg.nameplate_bg_hex, 2)
            plate_h = max(0.35, min(artwork_h, 0.8))
            mesh = extrude_polygon(plate_clip, plate_h, z0=thickness)
            if len(mesh.faces) > 0:
                art_meshes.append(ColorMesh("nameplate_bg", hx, ex, mesh, fid))

    # Customer text — auto-fit on nameplate when attached, else inside silhouette
    if cfg.text and cfg.text.content.strip():
        text_spec = cfg.text
        fit_region = nameplate_2d if nameplate_2d is not None else None
        if fit_region is None and cfg.auto_fit_text and cfg.shape == ShapeKind.SILHOUETTE:
            fit_region = body_2d if not clip.is_empty else outline
        if cfg.auto_fit_text and fit_region is not None and not fit_region.is_empty:
            font, tx, ty = fit_text_in_silhouette(
                fit_region,
                text_spec.content,
                preferred_font_mm=text_spec.font_size_mm,
                min_font_mm=max(cfg.tolerances.min_feature_mm * 2.5, 2.5),
                pad_mm=max(1.0, cfg.tolerances.min_wall_mm * 0.35),
            )
            text_spec = TextSpec(
                content=text_spec.content,
                font_size_mm=font,
                height_mm=text_spec.height_mm,
                x_mm=tx,
                y_mm=ty,
                color_hex=text_spec.color_hex,
            )
            # Keep fitted placement on config for preview/report consumers
            cfg.text = text_spec

        text_clip = (
            nameplate_2d
            if nameplate_2d is not None
            else (clip if not clip.is_empty else body_2d)
        )
        tpolys = text_polygons(text_spec, clip=text_clip)
        if tpolys:
            merged = unary_union(tpolys)
            # Enforce minimum feature via font size already; drop dust
            if merged.area < 0.5:
                raise SilhouetteError(
                    "name/text geometry too small after fitting — "
                    "shorten the text or increase keychain size"
                )
            # Text must reuse an existing AMS palette slot — never a 5th color.
            text_hex = text_spec.color_hex
            if cfg.colors:
                palette_keys = {c.hex.upper() for c in cfg.colors}
                if text_hex.upper() not in palette_keys:
                    # Prefer a dark contrast slot, else last palette color.
                    pick = min(
                        cfg.colors,
                        key=lambda c: sum(
                            int(c.hex.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)
                        ),
                    )
                    text_hex = pick.hex
                    text_spec = TextSpec(
                        content=text_spec.content,
                        font_size_mm=text_spec.font_size_mm,
                        height_mm=text_spec.height_mm,
                        x_mm=text_spec.x_mm,
                        y_mm=text_spec.y_mm,
                        color_hex=text_hex,
                    )
                    cfg.text = text_spec
            hx, ex, fid = filament_for(text_hex, 1 if not cfg.colors else cfg.colors[-1].extruder)
            # Names follow finish raise (vector font outlines → same height band)
            text_h = (
                artwork_h
                if artwork_h > 0
                else quantize_height_mm(text_spec.height_mm, layer_h)
            )
            if finish.value == "flat":
                text_h = max(layer_h, 0.08)
            if cfg.artwork_mode == ArtworkMode.RAISED:
                mesh = extrude_polygon(merged, text_h, z0=thickness)
            else:
                depth = min(text_h, thickness * 0.5)
                cutter = extrude_polygon(merged, depth + 0.05, z0=thickness - depth)
                base_mesh = boolean_difference(base_mesh, cutter)
                mesh = extrude_polygon(merged, depth, z0=thickness - depth)
            if len(mesh.faces) == 0:
                raise SilhouetteError("text extrusion produced no mesh")
            art_meshes.append(ColorMesh("text", hx, ex, mesh, fid))

    if len(base_mesh.faces) > 0:
        base_mesh.remove_unreferenced_vertices()
        trimesh.repair.fix_normals(base_mesh)

    parts.append(ColorMesh("base", base_hex, base_ex, base_mesh, base_fid))
    parts.extend(art_meshes)
    parts = [p for p in parts if p.mesh is not None and len(p.mesh.faces) > 0]
    if not parts:
        raise SilhouetteError("no manufacturable meshes produced")

    bounds = None
    if parts:
        combined = trimesh.util.concatenate([p.mesh for p in parts])
        bounds = tuple(float(x) for x in combined.bounds.flatten())

    modifiers = []
    if cfg.hole.diameter_mm > 0 and outline is not None:
        try:
            mod, _region = build_ring_reinforcement_modifier(
                outline,
                cfg.hole,
                ring_boss_2d,
                thickness_mm=thickness,
                min_wall_mm=cfg.tolerances.min_wall_mm,
            )
            modifiers.append(mod)
        except ValueError:
            modifiers = []

    # Negative volume so slicer leaves cavity empty regardless of infill
    if (
        cfg.nfc.enabled
        and cfg.nfc.mode == NfcMode.EMBEDDED
        and cfg.nfc.fit_ok
        and nfc_cavity_2d is not None
    ):
        floor_z = cfg.nfc.floor_z_mm or cfg.nfc.exterior_wall_mm
        neg = extrude_polygon(nfc_cavity_2d, cfg.nfc.depth_mm + 0.02, z0=floor_z)
        if len(neg.faces) > 0:
            from keychain_manufacturing.models import ModifierMesh

            modifiers.append(
                ModifierMesh(
                    name="nfc_cavity_negative",
                    mesh=neg,
                    settings={},
                    subtype="negative_part",
                )
            )

    manifest = {
        "job_id": cfg.job_id,
        "shape": cfg.shape.value,
        "ring_side": ring_side,
        "finish": finish.value,
        "relief_raise_mm": artwork_h,
        "relief_regions": [
            {
                "hex": r.hex,
                "role": r.role.value,
                "raised": r.raised,
                "height_mm": r.height_mm,
                "thin_feature_warning": r.thin_feature_warning,
            }
            for r in relief.regions
        ],
        "relief_warnings": list(relief.warnings),
        "name": (cfg.text.content if cfg.text else "") or "",
        "nfc": {
            "enabled": bool(cfg.nfc.enabled and cfg.nfc.fit_ok),
            "mode": cfg.nfc.mode.value,
            "fit_ok": cfg.nfc.fit_ok,
            "fit_reason": cfg.nfc.fit_reason,
            "diameter_mm": cfg.nfc.diameter_mm,
            "depth_mm": cfg.nfc.depth_mm,
            "pause_z_mm": nfc_pause_z,
            "programming": (
                "insert_tag_at_pause_then_resume"
                if cfg.nfc.enabled and cfg.nfc.fit_ok
                else "none"
            ),
        },
    }

    return ManufacturedModel(
        job_id=cfg.job_id,
        parts=parts,
        body_bounds=bounds,
        modifiers=modifiers,
        ring_boss_2d=ring_boss_2d,
        body_2d=outline,
        hole=cfg.hole,
        ring_side=ring_side,
        nfc_pause_z_mm=nfc_pause_z,
        nfc_cavity_2d=nfc_cavity_2d,
        manufacturing_manifest=manifest,
    )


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
