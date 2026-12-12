#!/usr/bin/env python3
"""Render self-explanatory visual gate panels for the engine rebuild."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.path import Path as MplPath
from matplotlib.patches import PathPatch
from PIL import Image, ImageDraw
from shapely import affinity
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.ring import RingAttachment, attach_ring
from keychain_geometry.solids import SolidModel, build_solid_model
from keychain_geometry.vectorize import exterior_union, vectorize_artwork


def _hex_rgb(hx: str) -> tuple[int, int, int]:
    h = hx.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _poly_to_pathpatch(poly: Polygon, facecolor: str, edgecolor: str = "#111111", lw: float = 0.7):
    """Even-odd path so holes are true cutouts (no fake wedges)."""
    verts: list[tuple[float, float]] = []
    codes: list[int] = []

    def add_ring(ring) -> None:
        pts = list(ring.coords)
        if len(pts) < 3:
            return
        for i, (x, y) in enumerate(pts):
            verts.append((x, y))
            codes.append(MplPath.MOVETO if i == 0 else MplPath.LINETO)
        # CLOSEPOLY must repeat the start point — (0,0) drew wedges through the origin
        verts.append(pts[0])
        codes.append(MplPath.CLOSEPOLY)

    add_ring(poly.exterior)
    for hole in poly.interiors:
        add_ring(hole)
    path = MplPath(verts, codes)
    return PathPatch(
        path,
        facecolor=facecolor,
        edgecolor="none",
        lw=0,
        alpha=1.0,
        joinstyle="round",
    )


def _draw_colors(ax, colors, *, transform=None):
    # Largest first, details last
    ordered = sorted(colors, key=lambda c: sum(p.area for p in c.polygons), reverse=True)
    for c in ordered:
        for poly in c.polygons:
            g = poly
            if transform is not None:
                g = transform(poly)
            if g is None or g.is_empty:
                continue
            if g.geom_type == "Polygon":
                ax.add_patch(_poly_to_pathpatch(g, c.hex))
            elif g.geom_type == "MultiPolygon":
                for sub in g.geoms:
                    ax.add_patch(_poly_to_pathpatch(sub, c.hex))


def _caption(ax, text: str, fontsize: int = 11) -> None:
    ax.text(
        0.5,
        -0.06,
        text,
        transform=ax.transAxes,
        ha="center",
        va="top",
        fontsize=fontsize,
        wrap=True,
    )


def _camera_project(pts: np.ndarray, elev_deg: float, azim_deg: float) -> tuple[np.ndarray, np.ndarray]:
    """Return (xy_for_draw Nx2, depth N) with a standard turntable camera."""
    elev = np.radians(elev_deg)
    azim = np.radians(azim_deg)
    # Rotate world: azim about Z, then elev about X
    ca, sa = np.cos(azim), np.sin(azim)
    ce, se = np.cos(elev), np.sin(elev)
    Rz = np.array([[ca, -sa, 0.0], [sa, ca, 0.0], [0.0, 0.0, 1.0]])
    Rx = np.array([[1.0, 0.0, 0.0], [0.0, ce, -se], [0.0, se, ce]])
    view = pts @ Rz.T @ Rx.T
    # Camera looks toward -Y in this rotated frame; X right, Z up
    xy = np.column_stack([view[:, 0], view[:, 2]])
    depth = view[:, 1]  # larger = farther
    return xy, depth


def _rasterize_meshes(
    model: SolidModel,
    *,
    size: int = 520,
    elev_deg: float = 28,
    azim_deg: float = -50,
) -> Image.Image:
    """Z-buffered software render — each part keeps its filament color."""
    light = np.array([0.35, -0.6, 0.7], dtype=float)
    light /= np.linalg.norm(light)

    # Collect shaded projected triangles: (xyz_viewNx3, rgb)
    tris: list[tuple[np.ndarray, np.ndarray, tuple[int, int, int]]] = []
    for part in model.parts:
        mesh = part.mesh.copy()
        try:
            mesh.fix_normals()
        except Exception:
            pass
        rgb = np.array(_hex_rgb(part.hex), dtype=float)
        verts = np.asarray(mesh.vertices, dtype=float)
        faces = np.asarray(mesh.faces, dtype=int)
        # Never stride/subsample faces — that shreds letterforms into triangle
        # clouds when fast_simplification is unavailable. Prefer a real
        # decimator; otherwise render the full mesh (Chaikin now simplifies).
        if len(faces) > 80000:
            try:
                simplified = mesh.simplify_quadric_decimation(face_count=60000)
                verts = np.asarray(simplified.vertices, dtype=float)
                faces = np.asarray(simplified.faces, dtype=int)
            except Exception:
                pass  # keep full mesh; slower but intact
        # Near-overhead views: keep mostly horizontal faces so thin vertical
        # walls don't z-fight into a "shredded" top surface.
        top_biased = elev_deg >= 75.0
        for f in faces:
            tri = verts[f]
            n = np.cross(tri[1] - tri[0], tri[2] - tri[0])
            nn = np.linalg.norm(n)
            if nn < 1e-12:
                continue
            n /= nn
            if top_biased and abs(float(n[2])) < 0.55:
                continue
            xy, depth = _camera_project(tri, elev_deg, azim_deg)
            area2 = (xy[1, 0] - xy[0, 0]) * (xy[2, 1] - xy[0, 1]) - (xy[2, 0] - xy[0, 0]) * (
                xy[1, 1] - xy[0, 1]
            )
            if area2 <= 0:
                continue
            shade = float(np.clip(0.4 + 0.6 * max(0.0, float(n @ light)), 0.3, 1.0))
            col = tuple(int(x) for x in np.clip(rgb * shade, 0, 255))
            # view coords for z-buffer: xy + depth as z
            v = np.column_stack([xy, depth])
            tris.append((v, xy, col))

    if not tris:
        return Image.new("RGB", (size, size), (236, 238, 242))

    all_xy = np.vstack([t[1] for t in tris])
    min_xy = all_xy.min(axis=0)
    max_xy = all_xy.max(axis=0)
    span = np.maximum(max_xy - min_xy, 1e-3)
    pad = 0.1 * float(span.max())
    min_xy = min_xy - pad
    max_xy = max_xy + pad
    span = max_xy - min_xy
    scale = (size - 24) / float(max(span[0], span[1]))

    def to_pix_xy(xy: np.ndarray) -> np.ndarray:
        x = (xy[:, 0] - min_xy[0]) * scale + 12
        y = (max_xy[1] - xy[:, 1]) * scale + 12
        return np.column_stack([x, y])

    zbuf = np.full((size, size), np.inf, dtype=np.float64)
    img_arr = np.zeros((size, size, 3), dtype=np.uint8)
    img_arr[:] = (236, 238, 242)

    def barycentric(p0, p1, p2, p):
        v0 = p1 - p0
        v1 = p2 - p0
        v2 = p - p0
        d00 = float(v0 @ v0)
        d01 = float(v0 @ v1)
        d11 = float(v1 @ v1)
        d20 = float(v2 @ v0)
        d21 = float(v2 @ v1)
        denom = d00 * d11 - d01 * d01
        if abs(denom) < 1e-12:
            return None
        v = (d11 * d20 - d01 * d21) / denom
        w = (d00 * d21 - d01 * d20) / denom
        u = 1.0 - v - w
        return u, v, w

    for v, xy, col in tris:
        pix = to_pix_xy(xy)
        minx = max(0, int(np.floor(pix[:, 0].min())))
        maxx = min(size - 1, int(np.ceil(pix[:, 0].max())))
        miny = max(0, int(np.floor(pix[:, 1].min())))
        maxy = min(size - 1, int(np.ceil(pix[:, 1].max())))
        p0, p1, p2 = pix
        z0, z1, z2 = float(v[0, 2]), float(v[1, 2]), float(v[2, 2])
        # nearer = smaller depth in our camera (look along +depth away)
        # We used depth = view Y; after elev, farther is larger. Keep nearer = smaller depth.
        for yy in range(miny, maxy + 1):
            for xx in range(minx, maxx + 1):
                bc = barycentric(p0, p1, p2, np.array([xx + 0.5, yy + 0.5]))
                if bc is None:
                    continue
                u, vv, w = bc
                if u < -1e-4 or vv < -1e-4 or w < -1e-4:
                    continue
                z = u * z0 + vv * z1 + w * z2
                if z < zbuf[yy, xx]:
                    zbuf[yy, xx] = z
                    img_arr[yy, xx] = col

    img = Image.fromarray(img_arr, mode="RGB")
    # Crop to content so thin wordmarks (Baymont) fill the frame instead of
    # sitting as a skinny strip in a mostly empty square.
    bg = np.array((236, 238, 242), dtype=np.uint8)
    content = np.any(img_arr != bg, axis=2)
    if content.any():
        ys, xs = np.where(content)
        pad = 16
        y0 = max(0, int(ys.min()) - pad)
        y1 = min(size, int(ys.max()) + pad + 1)
        x0 = max(0, int(xs.min()) - pad)
        x1 = min(size, int(xs.max()) + pad + 1)
        cropped = img.crop((x0, y0, x1, y1))
        # Letterbox back to square for stable gate layout
        side = max(cropped.size)
        canvas = Image.new("RGB", (side, side), (236, 238, 242))
        canvas.paste(cropped, ((side - cropped.size[0]) // 2, (side - cropped.size[1]) // 2))
        img = canvas.resize((size, size), Image.Resampling.LANCZOS)
    return img


def _mesh_table(model: SolidModel) -> list[dict]:
    rows = []
    for p in model.parts:
        b = p.mesh.bounds
        vol = float(abs(p.mesh.volume)) if p.mesh.vertices.shape[0] else 0.0
        rows.append(
            {
                "name": p.name,
                "color": p.hex,
                "role": p.role,
                "z_min": float(b[0, 2]),
                "z_max": float(b[1, 2]),
                "volume_mm3": vol,
                "faces": int(len(p.mesh.faces)),
            }
        )
    return rows


def render_one(
    logo: Path,
    out_dir: Path,
    *,
    name: str | None = None,
    title: str | None = None,
    allow_extra_filament_colors: bool = False,
    max_filaments: int = 4,
) -> tuple[Path, list[dict], list[str]]:
    name = name or logo.stem.replace("-style", "").replace("-mortgage-real", "-real")
    # Vectorize keeps exact ≤4 opaque logos; extra AMS is a solids/backing concern
    result = vectorize_artwork(logo, max_colors=4, bg_mode="auto", target_width_mm=40)
    validation: list[str] = list(result.warnings)
    px_per_mm = result.width_px / 40.0
    union = exterior_union(result.colors)
    assert union is not None
    minx, miny, maxx, maxy = union.bounds
    cx, cy = (minx + maxx) / 2.0, (miny + maxy) / 2.0
    contour = build_contoured_plate(
        result.colors,
        border_mm=1.5,
        max_bridge_mm=5.0,
        closing_radius_mm=2.5,
        exterior_round_mm=1.5,
        simplify_tolerance_mm=0.1,
        px_per_mm=px_per_mm,
    )
    # Spec §7: top/left/right candidates, ≥2.5 mm wall, integrated filleted boss
    # (no thin-stem lollipop). Prefer top near roof/swoosh for badge logos.
    ring: RingAttachment | None = None
    try:
        ring = attach_ring(
            contour.plate,
            hole_diameter_mm=5.0,
            wall_mm=2.5,
            prefer="top",
        )
        contour = ContourResult(
            plate=ring.plate,
            border_mm=contour.border_mm,
            bridged=contour.bridged,
            component_count=contour.component_count,
        )
        hole = {
            "x_mm": ring.hole_x_mm,
            "y_mm": ring.hole_y_mm,
            "diameter_mm": ring.hole_diameter_mm,
        }
        validation.append(f"ring_attachment:{ring.side} — {ring.reason}")
    except ValueError as exc:
        hole = None
        validation.append(f"ring_attachment_failed:{exc}")
    model = build_solid_model(
        result.colors,
        contour,
        px_per_mm=px_per_mm,
        pixel_bounds_center=(cx, cy),
        thickness_mm=3.0,
        artwork_height_mm=0.6,
        hole=hole,
        max_filaments=max_filaments,
        allow_extra_filament_colors=allow_extra_filament_colors,
    )
    # Panel 3/4 show the same smoothed paths the solids pipeline extrudes.
    from keychain_geometry.smooth import SmoothParams, SmoothStrength, smooth_color_paths

    display_colors, _ = smooth_color_paths(
        result.colors,
        SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05),
        px_per_mm=px_per_mm,
    )
    if model.backing is not None:
        validation.append(
            f"backing:{model.backing.hex} source={model.backing.source} "
            f"art_max={model.backing.art_max_colors} shared={model.backing.shared_with_art}"
        )
    validation.extend(model.warnings)
    table = _mesh_table(model)
    art_parts = [p for p in model.parts if p.role == "artwork"]
    if result.color_count >= 2 and not art_parts:
        raise RuntimeError(f"{name}: expected raised artwork meshes, got only base")

    # Feature validation (0.4 mm nozzle-aware warnings)
    for c in result.colors:
        for i, p in enumerate(c.polygons):
            thick_mm = (4.0 * p.area / p.length) / px_per_mm if p.length else 0.0
            if thick_mm < 0.4:
                validation.append(
                    f"thin_stroke:{c.hex}#{i} ~{thick_mm:.2f}mm (<0.4mm nozzle risk)"
                )
            if p.area / (px_per_mm**2) < 0.4 * 0.4:
                validation.append(
                    f"small_island:{c.hex}#{i} area~{p.area / (px_per_mm**2):.3f}mm²"
                )
    if contour.bridged:
        validation.append("bridges:minimal_bridges_used_between_components")
    hull_ratio = 1.0 - (
        contour.plate.area / max(contour.plate.convex_hull.area, 1e-6)
    )
    if hull_ratio < 0.05:
        validation.append("plate_near_convex_hull:check_oversized_backing")

    def to_mm(poly: Polygon):
        g = affinity.translate(poly, xoff=-cx, yoff=-cy)
        return affinity.scale(g, xfact=1 / px_per_mm, yfact=-1 / px_per_mm, origin=(0, 0))

    # Large readable panels (owner request): bigger figure, higher DPI, larger type
    fig = plt.figure(figsize=(36, 9.0), dpi=160)
    title_fs, caption_fs = 18, 13

    ax1 = fig.add_subplot(1, 5, 1)
    src = Image.open(logo).convert("RGBA")
    panel1 = Image.new("RGBA", src.size, (255, 255, 255, 255))
    panel1 = Image.alpha_composite(panel1, src)
    ax1.imshow(np.array(panel1))
    ax1.set_title("1 original", fontsize=title_fs, fontweight="bold")
    ax1.axis("off")
    _caption(ax1, "Source artwork (unchanged).")

    ax2 = fig.add_subplot(1, 5, 2)
    ax2.imshow(result.quantized_rgba)
    ax2.set_title("2 segmentation", fontsize=title_fs, fontweight="bold")
    ax2.axis("off")
    _caption(ax2, "Background removed; flat AMS colors only.")

    ax3 = fig.add_subplot(1, 5, 3)
    ax3.set_aspect("equal")
    ax3.invert_yaxis()
    ax3.set_title("3 vector paths", fontsize=title_fs, fontweight="bold")
    _draw_colors(ax3, display_colors)
    ax3.autoscale_view()
    ax3.axis("off")
    _caption(ax3, "Smoothed vector paths (Chaikin); thin strokes preserved.")

    ax4 = fig.add_subplot(1, 5, 4)
    ax4.set_aspect("equal")
    ax4.set_title("4 backing contour + ring", fontsize=title_fs, fontweight="bold")
    backing_fill = model.backing.hex if model.backing else "#FFFFFF"
    ax4.add_patch(
        _poly_to_pathpatch(contour.plate, backing_fill, edgecolor="#D32F2F", lw=0)
    )
    _draw_colors(ax4, display_colors, transform=to_mm)
    xs, ys = contour.plate.exterior.xy
    ax4.plot(xs, ys, color="#D32F2F", linewidth=4.0, solid_capstyle="round", zorder=10)
    if ring is not None:
        # Show hole + wall ring and label chosen side
        hole_c = plt.Circle(
            (ring.hole_x_mm, ring.hole_y_mm),
            ring.hole_diameter_mm / 2.0,
            fill=False,
            edgecolor="#1565C0",
            linewidth=2.5,
            zorder=12,
        )
        wall_c = plt.Circle(
            (ring.hole_x_mm, ring.hole_y_mm),
            ring.hole_diameter_mm / 2.0 + ring.wall_mm,
            fill=False,
            edgecolor="#2E7D32",
            linewidth=2.0,
            linestyle="--",
            zorder=11,
        )
        ax4.add_patch(hole_c)
        ax4.add_patch(wall_c)
        ax4.annotate(
            f"ring: {ring.side}\n(≥{ring.wall_mm} mm wall)",
            xy=(ring.hole_x_mm, ring.hole_y_mm),
            xytext=(ring.hole_x_mm + 6, ring.hole_y_mm + 6),
            fontsize=10,
            fontweight="bold",
            color="#1565C0",
            arrowprops=dict(arrowstyle="->", color="#1565C0", lw=1.5),
            zorder=13,
        )
    ax4.autoscale_view()
    ax4.axis("off")
    backing_hx = model.backing.hex if model.backing else "?"
    ring_cap = (
        f"1.5 mm border + ≥5 mm bridges; {backing_hx} backing; "
        f"integrated {ring.side} ring (≥2.5 mm wall)."
        if ring
        else f"Fuller plate (1.5 mm border, closing 2.5 mm); backing {backing_hx}."
    )
    _caption(ax4, ring_cap)

    ax5 = fig.add_subplot(1, 5, 5)
    ax5.axis("off")
    ax5.set_title("5 assembled 3D", fontsize=title_fs, fontweight="bold")
    from keychain_geometry.solids import SolidPart

    rparts = []
    base_parts = [p for p in model.parts if p.role == "base"]
    art_sorted = sorted(
        [p for p in model.parts if p.role != "base"],
        key=lambda p: float(abs(p.mesh.volume)) if len(p.mesh.vertices) else 0.0,
        reverse=True,
    )
    for p in base_parts:
        rparts.append(SolidPart(name=p.name, hex=p.hex, mesh=p.mesh.copy(), role=p.role))
    for art_i, p in enumerate(art_sorted):
        m = p.mesh.copy()
        m.apply_translation([0, 0, 0.15 + 0.05 * art_i])
        rparts.append(SolidPart(name=p.name, hex=p.hex, mesh=m, role=p.role))
    render_model = SolidModel(
        parts=rparts,
        thickness_mm=model.thickness_mm,
        artwork_height_mm=model.artwork_height_mm,
        bounds_mm=model.bounds_mm,
    )
    view_top = _rasterize_meshes(render_model, size=560, elev_deg=89, azim_deg=0)
    view_a = _rasterize_meshes(render_model, size=560, elev_deg=32, azim_deg=-52)
    view_b = _rasterize_meshes(render_model, size=560, elev_deg=14, azim_deg=50)
    gap = 12
    combo = Image.new(
        "RGB",
        (view_top.width + view_a.width + view_b.width + 2 * gap, view_top.height),
        (236, 238, 242),
    )
    combo.paste(view_top, (0, 0))
    combo.paste(view_a, (view_top.width + gap, 0))
    combo.paste(view_b, (view_top.width + view_a.width + 2 * gap, 0))
    ax5.imshow(np.asarray(combo))
    _caption(ax5, "3D: top-down + lit ¾ + side — each color its own raised solid.")

    view_top.save(out_dir / f"gate-{name}-3d-top.png")
    view_a.save(out_dir / f"gate-{name}-3d-a.png")
    view_b.save(out_dir / f"gate-{name}-3d-b.png")

    fig.suptitle(
        title or f"Engine rebuild gate — {name}", fontsize=18, fontweight="bold", y=0.98
    )
    fig.tight_layout(rect=[0, 0.04, 1, 0.93])
    out_path = out_dir / f"gate-{name}-pipeline.png"
    fig.savefig(out_path, dpi=200, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print("wrote", out_path)
    for row in table:
        print(
            f"  {row['name']:20s} {row['color']} Z=[{row['z_min']:.3f},{row['z_max']:.3f}] "
            f"vol={row['volume_mm3']:.1f} faces={row['faces']}"
        )
    for v in validation:
        print("  WARN", v)
    return out_path, table, validation


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--out",
        type=Path,
        default=Path(
            "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/engine-rebuild-gate"
        ),
    )
    ap.add_argument("--logo", type=Path, action="append", default=None)
    ap.add_argument("--name", type=str, default=None)
    ap.add_argument("--title", type=str, default=None)
    ap.add_argument(
        "--allow-extra-filament-colors",
        action="store_true",
        help="Keep every art colour + backing (manual AMS swaps / extra slots).",
    )
    ap.add_argument("--max-filaments", type=int, default=4)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.logo:
        logos = [(p, args.name, args.title) for p in args.logo]
    else:
        logos = [
            (ROOT / "tests/fixtures/logos/marathon-style.png", None, None),
            (ROOT / "tests/fixtures/logos/exxonmobil-style.png", None, None),
            (ROOT / "tests/fixtures/logos/baymont-style.png", None, None),
        ]
    all_tables = {}
    all_validation = {}
    for logo, name, title in logos:
        _path, table, validation = render_one(
            logo,
            args.out,
            name=name,
            title=title,
            allow_extra_filament_colors=args.allow_extra_filament_colors,
            max_filaments=args.max_filaments,
        )
        key = name or logo.stem
        all_tables[key] = table
        all_validation[key] = validation

    md = ["# Gate mesh inventory (assembled solids)\n"]
    for stem, table in all_tables.items():
        md.append(f"## {stem}\n")
        md.append("| name | color | role | Z min | Z max | volume mm³ | faces |")
        md.append("|------|-------|------|-------|-------|------------|-------|")
        for r in table:
            md.append(
                f"| {r['name']} | `{r['color']}` | {r['role']} | {r['z_min']:.3f} | "
                f"{r['z_max']:.3f} | {r['volume_mm3']:.1f} | {r['faces']} |"
            )
        md.append("")
        warns = all_validation.get(stem) or []
        if warns:
            md.append("Validation / warnings:")
            for w in warns:
                md.append(f"- `{w}`")
            md.append("")
    if args.name:
        inv_name = f"mesh-inventory-{args.name}.md"
    else:
        inv_name = "mesh-inventory.md"
    (args.out / inv_name).write_text("\n".join(md))
    print("wrote", args.out / inv_name)


if __name__ == "__main__":
    main()
