#!/usr/bin/env python3
"""Before/after contour zooms: pixel stairs vs spline supersample (generic engine)."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import cv2
from shapely.geometry import Polygon

from keychain_geometry.vectorize import (
    _prepare_raster,
    _rgb_to_hex,
    vectorize_artwork,
)

STORE = Path("/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media")
OUT = STORE / "engine-rebuild-gate" / "smooth-before-after"
LOGOS = STORE / "test-logos"


def _font(size: int = 20):
    try:
        return ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size
        )
    except Exception:
        return ImageFont.load_default()


def _turn_mean(poly: Polygon) -> float:
    pts = np.asarray(poly.exterior.coords[:-1], float)
    n = len(pts)
    if n < 3:
        return 0.0
    angs = []
    for i in range(n):
        v1 = pts[(i - 1) % n] - pts[i]
        v2 = pts[(i + 1) % n] - pts[i]
        n1 = np.linalg.norm(v1)
        n2 = np.linalg.norm(v2)
        if n1 < 1e-9 or n2 < 1e-9:
            continue
        cos = float(np.clip(np.dot(v1, v2) / (n1 * n2), -1, 1))
        angs.append(abs(math.degrees(math.pi - math.acos(cos))))
    return float(np.mean(angs)) if angs else 0.0


def _legacy_opencv_colors(prepared: Image.Image) -> list[tuple[str, list[Polygon]]]:
    """Pre-fix path: exact mask → CHAIN_APPROX_NONE (pixel stairs)."""
    arr = np.array(prepared.convert("RGBA"))
    counts: dict[tuple[int, int, int], int] = {}
    h, w = arr.shape[:2]
    for y in range(h):
        for x in range(w):
            if arr[y, x, 3] < 128:
                continue
            key = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
            counts[key] = counts.get(key, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: -kv[1])[:4]
    out = []
    for rgb, _ in ranked:
        m = (
            (arr[:, :, 0] == rgb[0])
            & (arr[:, :, 1] == rgb[1])
            & (arr[:, :, 2] == rgb[2])
            & (arr[:, :, 3] >= 128)
        )
        u8 = (m.astype(np.uint8) * 255)
        cnts, _ = cv2.findContours(u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        polys = []
        for c in cnts:
            if len(c) < 3:
                continue
            poly = Polygon([(float(p[0][0]), float(p[0][1])) for p in c])
            if poly.is_valid and poly.area > 8:
                polys.append(poly.simplify(0.25, preserve_topology=True))
        if polys:
            out.append((_rgb_to_hex(*rgb), polys))
    return out


def _draw_paths(colors, title: str, size=(800, 560)) -> Image.Image:
    fig, ax = plt.subplots(figsize=(size[0] / 100, size[1] / 100), dpi=100)
    ax.set_title(title, fontsize=13, fontweight="bold")
    ax.set_aspect("equal")
    ax.invert_yaxis()
    for hx, polys in colors:
        for poly in polys:
            if poly.is_empty:
                continue
            xs, ys = poly.exterior.xy
            ax.plot(xs, ys, color=hx, linewidth=1.5, solid_joinstyle="round")
    ax.axis("off")
    fig.tight_layout()
    fig.canvas.draw()
    w, h = fig.canvas.get_width_height()
    buf = np.asarray(fig.canvas.buffer_rgba())
    plt.close(fig)
    return Image.fromarray(buf).convert("RGB")


def _overlay(before, after, title: str) -> Image.Image:
    fig, ax = plt.subplots(figsize=(8, 5.5), dpi=100)
    ax.set_title(title, fontsize=13, fontweight="bold")
    ax.set_aspect("equal")
    ax.invert_yaxis()
    for _, polys in before:
        for poly in polys:
            xs, ys = poly.exterior.xy
            ax.plot(xs, ys, color="#C62828", linewidth=1.7, alpha=0.9)
    for _, polys in after:
        for poly in polys:
            xs, ys = poly.exterior.xy
            ax.plot(xs, ys, color="#1565C0", linewidth=1.5, alpha=0.95)
    ax.legend(
        handles=[
            plt.Line2D([0], [0], color="#C62828", lw=2, label="before (pixel stairs)"),
            plt.Line2D([0], [0], color="#1565C0", lw=2, label="after (spline+supersample)"),
        ],
        loc="upper right",
        fontsize=9,
    )
    ax.axis("off")
    fig.tight_layout()
    fig.canvas.draw()
    w, h = fig.canvas.get_width_height()
    buf = np.asarray(fig.canvas.buffer_rgba())
    plt.close(fig)
    return Image.fromarray(buf).convert("RGB")


def _zoom(im: Image.Image, frac, out=640) -> Image.Image:
    w, h = im.size
    cx, cy, zw, zh = frac
    box = (
        int(max(0, (cx - zw / 2) * w)),
        int(max(0, (cy - zh / 2) * h)),
        int(min(w, (cx + zw / 2) * w)),
        int(min(h, (cy + zh / 2) * h)),
    )
    return im.crop(box).resize((out, out), Image.Resampling.LANCZOS)


def _prepare_mimi_crop(src: Path, dest: Path) -> Path:
    im = Image.open(src).convert("RGB")
    w, h = im.size
    box = (int(w * 0.08), int(h * 0.12), int(w * 0.92), int(h * 0.72))
    crop = im.crop(box)
    arr = np.asarray(crop).astype(np.float32)
    lum = arr.mean(axis=2)
    arr[lum > 200] = 255
    out = Image.fromarray(arr.astype(np.uint8)).convert("RGBA")
    dest.parent.mkdir(parents=True, exist_ok=True)
    out.save(dest)
    return dest


def _compose(name, source, before, after, overlay, zb, za, zo, metrics: str) -> Image.Image:
    pad, th, lh = 20, 56, 32
    cw, ch, z = 480, 360, 420
    width = pad * 2 + cw * 3 + pad * 2
    height = th + lh + ch + pad + lh + 280 + pad + lh + z + 50
    canvas = Image.new("RGB", (width, height), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)
    font, font_s = _font(24), _font(15)
    draw.text((pad, 12), f"Smoother contours — {name}", fill=(20, 20, 20), font=font)
    draw.text(
        (pad, 40),
        "Generic engine: supersample → VTracer spline → dense chords → Chaikin polish",
        fill=(70, 70, 70),
        font=font_s,
    )

    def fit(im, w, h):
        im = im.copy()
        im.thumbnail((w, h), Image.Resampling.LANCZOS)
        c = Image.new("RGB", (w, h), (245, 246, 248))
        c.paste(im, ((w - im.size[0]) // 2, (h - im.size[1]) // 2))
        return c

    y = th
    for i, (im, lab) in enumerate(
        [(source, "source"), (before, "before (stairs)"), (after, "after (spline)")]
    ):
        x = pad + i * (cw + pad)
        draw.text((x, y), lab, fill=(40, 40, 40), font=font_s)
        canvas.paste(fit(im, cw, ch), (x, y + lh))
    y = th + lh + ch + pad
    draw.text((pad, y), "overlay (red=before, blue=after)", fill=(40, 40, 40), font=font_s)
    canvas.paste(fit(overlay, width - 2 * pad, 260), (pad, y + lh))
    y = y + lh + 260 + pad
    for i, (im, lab) in enumerate(
        [(zb, "zoom before"), (za, "zoom after"), (zo, "zoom overlay")]
    ):
        x = pad + i * (z + pad)
        draw.text((x, y), lab, fill=(40, 40, 40), font=font_s)
        canvas.paste(fit(im, z, z), (x, y + lh))
    draw.text((pad, height - 36), metrics, fill=(50, 50, 50), font=font_s)
    return canvas


CASES = [
    {
        "name": "exxonmobil",
        "label": "ExxonMobil (example)",
        "path": LOGOS / "exxonmobil-real.png",
        "zoom": (0.38, 0.52, 0.42, 0.55),
    },
    {
        "name": "baymont",
        "label": "Baymont (example)",
        "path": LOGOS / "baymont-mortgage-real.png",
        "zoom": (0.58, 0.32, 0.40, 0.40),
    },
    {
        "name": "mimi",
        "label": "Mimi printed quality bar (example)",
        "path": None,
        "quality_bar": LOGOS / "owner-printed-mimi-montgomery.jpg",
        "zoom": (0.55, 0.28, 0.40, 0.40),
    },
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    report = ["# Contour smoothing before/after (owner: less jagged)\n"]
    report.append(
        "Engine is generic — these logos are examples only. "
        "Path: supersample mask → VTracer spline → arc-length chords (~0.05 mm) "
        "→ corner-preserving Chaikin.\n"
    )
    all_meta = []
    for case in CASES:
        name = case["name"]
        path = case.get("path")
        if name == "mimi":
            path = _prepare_mimi_crop(case["quality_bar"], OUT / "_mimi-crop.png")
        if not Path(path).exists():
            print("skip missing", path)
            continue
        prepared, *_ = _prepare_raster(
            Image.open(path), bg_mode="auto", max_colors=4
        )
        before = _legacy_opencv_colors(prepared)
        result = vectorize_artwork(path, max_colors=4, bg_mode="auto", target_width_mm=40)
        after = [(c.hex, c.polygons) for c in result.colors]

        before_im = _draw_paths(before, f"{case['label']} — before")
        after_im = _draw_paths(after, f"{case['label']} — after")
        overlay_im = _overlay(before, after, f"{case['label']} — overlay")
        z = case["zoom"]
        zb, za, zo = _zoom(before_im, z), _zoom(after_im, z), _zoom(overlay_im, z)

        b_means = [_turn_mean(p) for _, ps in before for p in ps]
        a_means = [_turn_mean(p) for _, ps in after for p in ps]
        metrics = (
            f"mean|turn°| {np.mean(b_means):.1f}→{np.mean(a_means):.1f}  "
            f"colors={result.color_count}  sources={[c.source for c in result.colors]}"
        )
        src = Image.open(case.get("quality_bar", path)).convert("RGB")
        panel = _compose(
            case["label"], src, before_im, after_im, overlay_im, zb, za, zo, metrics
        )
        case_dir = OUT / name
        case_dir.mkdir(parents=True, exist_ok=True)
        panel.save(case_dir / f"{name}-smooth-before-after.png", quality=95)
        zb.save(case_dir / f"{name}-zoom-before.png")
        za.save(case_dir / f"{name}-zoom-after.png")
        zo.save(case_dir / f"{name}-zoom-overlay.png")
        overlay_im.save(case_dir / f"{name}-paths-overlay.png")
        meta = {
            "name": name,
            "mean_turn_before": float(np.mean(b_means)) if b_means else None,
            "mean_turn_after": float(np.mean(a_means)) if a_means else None,
            "colors": [c.hex for c in result.colors],
            "sources": [c.source for c in result.colors],
            "warnings": result.warnings[:20],
        }
        (case_dir / f"{name}-metrics.json").write_text(json.dumps(meta, indent=2))
        all_meta.append(meta)
        print("wrote", case_dir / f"{name}-smooth-before-after.png", metrics)
        report.append(f"## {case['label']}\n")
        report.append(f"- {metrics}")
        report.append(f"- Artifacts: `smooth-before-after/{name}/`\n")

    (OUT / "smooth-before-after-report.md").write_text("\n".join(report))
    (OUT / "smooth-before-after-metrics.json").write_text(json.dumps(all_meta, indent=2))
    print("wrote", OUT / "smooth-before-after-report.md")


if __name__ == "__main__":
    main()
