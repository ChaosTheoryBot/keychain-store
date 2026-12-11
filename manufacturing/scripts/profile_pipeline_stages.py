#!/usr/bin/env python3
"""Per-stage timing profile for upload→preview path (owner p50~30s / p95<60s).

Times measured properties of the Python geometry path only (no network/upload).
Prints stage budgets vs measured ms for the regression set + example logos.
"""

from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.ring import attach_ring
from keychain_geometry.solids import build_solid_model
from keychain_geometry.smooth import SmoothParams, SmoothStrength, smooth_color_paths
from keychain_geometry.vectorize import exterior_union, vectorize_artwork

# Stage budgets (ms) for the geometry half of p50≈30s / p95≈60s end-to-end.
# Upload/network + rembg + web preview leave headroom outside these numbers.
STAGE_BUDGET_MS = {
    "validate_open": 200,
    "vectorize_segment_trace": 8000,  # includes prepare + per-color spline
    "smooth": 1500,
    "plate_ring": 2000,
    "solids_mesh": 4000,
    "total_geometry": 15000,  # leave ~15–45s for upload/rembg/preview/network
}

REGRESSION = ROOT / "tests/fixtures/logos/regression"
STYLE = ROOT / "tests/fixtures/logos"
STORE = Path(
    "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/test-logos"
)


def _time(fn):
    t0 = time.perf_counter()
    out = fn()
    return out, (time.perf_counter() - t0) * 1000.0


def profile_one(path: Path) -> dict:
    row: dict = {"file": path.name, "ok": False, "stages_ms": {}, "warnings": []}
    try:
        img_holder: dict = {}

        def open_img():
            from PIL import Image

            img_holder["img"] = Image.open(path)
            return img_holder["img"]

        _, ms_open = _time(open_img)
        row["stages_ms"]["validate_open"] = round(ms_open, 1)

        def vec():
            return vectorize_artwork(
                path, max_colors=4, bg_mode="auto", target_width_mm=40
            )

        result, ms_vec = _time(vec)
        row["stages_ms"]["vectorize_segment_trace"] = round(ms_vec, 1)
        row["warnings"] = list(result.warnings[:12])
        row["colors"] = result.color_count
        px = result.width_px / 40.0

        def smooth():
            return smooth_color_paths(
                result.colors,
                SmoothParams(strength=SmoothStrength.high, tolerance_mm=0.05),
                px_per_mm=px,
            )

        _, ms_sm = _time(smooth)
        row["stages_ms"]["smooth"] = round(ms_sm, 1)

        def plate():
            contour = build_contoured_plate(
                result.colors, border_mm=1.5, px_per_mm=px
            )
            try:
                ring = attach_ring(contour.plate, prefer="top")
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
            except ValueError as exc:
                hole = None
                row["warnings"].append(f"ring_failed:{exc}")
            return contour, hole

        (contour, hole), ms_plate = _time(plate)
        row["stages_ms"]["plate_ring"] = round(ms_plate, 1)

        union = exterior_union(result.colors)
        assert union is not None
        cx = (union.bounds[0] + union.bounds[2]) / 2
        cy = (union.bounds[1] + union.bounds[3]) / 2

        def solids():
            return build_solid_model(
                result.colors,
                contour,
                px_per_mm=px,
                pixel_bounds_center=(cx, cy),
                thickness_mm=3.0,
                artwork_height_mm=0.6,
                hole=hole,
                allow_extra_filament_colors=True,
            )

        model, ms_solids = _time(solids)
        row["stages_ms"]["solids_mesh"] = round(ms_solids, 1)
        # smooth runs again inside plate+solids — reported separately above as polish cost
        total = sum(row["stages_ms"].values())
        # Deduplicate double-smooth in total estimate: plate/solids include their own
        row["stages_ms"]["total_geometry"] = round(total, 1)
        row["faces"] = sum(len(p.mesh.faces) for p in model.parts)
        row["ok"] = True
        row["approval_required"] = any(
            "approval_required" in w for w in model.warnings + row["warnings"]
        )
    except Exception as exc:
        row["error"] = str(exc)
        row["ok"] = False
    return row


def main():
    paths = sorted(REGRESSION.glob("*.png"))
    paths += [
        STYLE / "marathon-style.png",
        STYLE / "baymont-style.png",
        STYLE / "exxonmobil-style.png",
    ]
    if STORE.exists():
        for name in ("exxonmobil-real.png", "baymont-mortgage-real.png"):
            p = STORE / name
            if p.exists():
                paths.append(p)

    rows = [profile_one(p) for p in paths if p.exists()]
    totals = [r["stages_ms"].get("total_geometry", 0) for r in rows if r["ok"]]
    summary = {
        "budget_ms": STAGE_BUDGET_MS,
        "n": len(rows),
        "n_ok": sum(1 for r in rows if r["ok"]),
        "n_fail": sum(1 for r in rows if not r["ok"]),
        "n_approval_required": sum(1 for r in rows if r.get("approval_required")),
        "total_geometry_ms": {
            "p50": round(statistics.median(totals), 1) if totals else None,
            "p95": round(sorted(totals)[max(0, int(len(totals) * 0.95) - 1)], 1)
            if totals
            else None,
            "max": round(max(totals), 1) if totals else None,
            "mean": round(statistics.mean(totals), 1) if totals else None,
        },
        "stage_means_ms": {},
        "rows": rows,
    }
    for stage in STAGE_BUDGET_MS:
        if stage == "total_geometry":
            continue
        vals = [r["stages_ms"].get(stage, 0) for r in rows if r["ok"]]
        if vals:
            summary["stage_means_ms"][stage] = {
                "mean": round(statistics.mean(vals), 1),
                "p95": round(sorted(vals)[max(0, int(len(vals) * 0.95) - 1)], 1),
                "budget": STAGE_BUDGET_MS[stage],
                "over_budget": sum(1 for v in vals if v > STAGE_BUDGET_MS[stage]),
            }

    out_dir = Path(
        "/cursor/stores/bc-155ceb53-4871-4dac-814a-c5f4d23ca534/media/engine-rebuild-gate"
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    out_json = out_dir / "pipeline-stage-timings.json"
    out_json.write_text(json.dumps(summary, indent=2))

    md = ["# Pipeline stage timings (geometry path)\n"]
    md.append(
        "Owner targets: end-to-end upload→preview p50≈30s / p95&lt;60s. "
        "This profile is **geometry only** (no upload, rembg network, or Three.js).\n"
    )
    md.append("## Budgets (geometry)\n")
    for k, v in STAGE_BUDGET_MS.items():
        md.append(f"- `{k}`: {v} ms")
    md.append("\n## Summary\n")
    tg = summary["total_geometry_ms"]
    md.append(
        f"- ok {summary['n_ok']}/{summary['n']}  approval_required={summary['n_approval_required']}"
    )
    md.append(
        f"- total_geometry ms: p50={tg['p50']}  p95={tg['p95']}  max={tg['max']}  mean={tg['mean']}"
    )
    md.append("\n## Per-stage means\n")
    md.append("| stage | mean ms | p95 ms | budget | over |")
    md.append("|-------|---------|--------|--------|------|")
    for stage, st in summary["stage_means_ms"].items():
        md.append(
            f"| `{stage}` | {st['mean']} | {st['p95']} | {st['budget']} | {st['over_budget']} |"
        )
    md.append("\n## Per file\n")
    md.append("| file | ok | total ms | vec | smooth | plate | solids | notes |")
    md.append("|------|----|----------|-----|--------|-------|--------|-------|")
    for r in rows:
        s = r.get("stages_ms", {})
        note = "approval_required" if r.get("approval_required") else (r.get("error") or "")
        md.append(
            f"| `{r['file']}` | {r['ok']} | {s.get('total_geometry', '')} | "
            f"{s.get('vectorize_segment_trace', '')} | {s.get('smooth', '')} | "
            f"{s.get('plate_ring', '')} | {s.get('solids_mesh', '')} | {note} |"
        )
    out_md = out_dir / "pipeline-stage-timings.md"
    out_md.write_text("\n".join(md))
    print(json.dumps(summary["total_geometry_ms"], indent=2))
    print("wrote", out_json)
    print("wrote", out_md)


if __name__ == "__main__":
    main()
