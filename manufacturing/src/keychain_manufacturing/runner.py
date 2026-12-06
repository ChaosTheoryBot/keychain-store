"""JSON job-runner interface for a queue worker.

Contract:
  Input:  job JSON (file or dict) describing artwork + product settings
  Output: STL/3MF files, preview image, material map, validation report JSON
"""

from __future__ import annotations

import json
import traceback
from pathlib import Path
from typing import Any

from keychain_manufacturing.artwork import process_artwork
from keychain_manufacturing.config import assign_extruders, get_nozzle_profile
from keychain_manufacturing.export import export_all
from keychain_manufacturing.geometry import ensure_watertight, generate_model
from keychain_manufacturing.models import (
    JobConfig,
    ManufacturingStatus,
    ValidationReport,
)
from keychain_manufacturing.plate import pack_plate
from keychain_manufacturing.preview import render_preview
from keychain_manufacturing.validate import config_preflight, validate_model


def run_job(
    job: dict[str, Any] | JobConfig | str | Path,
    output_dir: str | Path,
) -> dict[str, Any]:
    """Run a single manufacturing job. Safe for a queue worker to call.

    Never raises for expected validation failures — returns Failed status.
    """
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    report_path = out / "validation_report.json"
    try:
        cfg = _parse_job(job)
        # Apply nozzle profile
        get_nozzle_profile(cfg.nozzle_mm)

        pre = config_preflight(cfg)
        if pre:
            report = ValidationReport(
                status=ManufacturingStatus.FAILED,
                errors=pre,
                notes=["preflight failed"],
                print_ready=False,
            )
            _write_report(report_path, report, cfg)
            return _result(cfg, report, {}, out)

        # Auto-assign filament/extruders from artwork colors if not provided
        artwork = None
        art_errors: list[str] = []
        art_warnings: list[str] = []
        if cfg.artwork_path:
            artwork = process_artwork(
                cfg.artwork_path,
                max_colors=cfg.max_colors,
                tolerances=cfg.tolerances,
                target_width_mm=cfg.dimensions.width_mm * 0.85,
                target_height_mm=cfg.dimensions.height_mm * 0.85,
            )
            art_errors = list(artwork.errors)
            art_warnings = list(artwork.warnings)
            if not cfg.colors and artwork.layers:
                hexes = [cfg.base_color_hex] + [L.hex for L in artwork.layers]
                # unique preserve order
                seen = set()
                uniq = []
                for h in hexes:
                    k = h.upper()
                    if k not in seen:
                        seen.add(k)
                        uniq.append(h)
                uniq = uniq[: cfg.max_colors]
                cfg.colors = assign_extruders(uniq, nozzle_mm=cfg.nozzle_mm, max_slots=cfg.max_colors)
            if art_errors and not artwork.layers:
                report = ValidationReport(
                    status=ManufacturingStatus.FAILED,
                    errors=art_errors,
                    warnings=art_warnings,
                    print_ready=False,
                )
                _write_report(report_path, report, cfg)
                return _result(cfg, report, {}, out)

        if not cfg.colors:
            cfg.colors = assign_extruders(
                [cfg.base_color_hex], nozzle_mm=cfg.nozzle_mm, max_slots=cfg.max_colors
            )

        model = generate_model(cfg, artwork=artwork)
        for part in model.parts:
            part.mesh = ensure_watertight(part.mesh)

        exports = export_all(model, out, filaments=cfg.colors)
        preview_path = out / f"{cfg.job_id}_preview.png"
        render_preview(model, cfg, path=preview_path)
        exports["preview"] = str(preview_path)

        report = validate_model(
            model,
            cfg,
            artwork_color_count=artwork.color_count if artwork else None,
            artwork_errors=art_errors,
            artwork_warnings=art_warnings,
        )
        # If validated cleanly elevate note about Ready for Manual Approval
        if report.status == ManufacturingStatus.READY_FOR_MANUAL_APPROVAL:
            report.notes.append(
                "Geometry checks passed. Status is Ready for Manual Approval — "
                "not Approved for Printing, not print-ready."
            )

        _write_report(report_path, report, cfg, exports)
        return _result(cfg, report, exports, out)

    except Exception as exc:
        job_id = "unknown"
        try:
            if isinstance(job, JobConfig):
                job_id = job.job_id
            elif isinstance(job, dict):
                job_id = str(job.get("job_id", "unknown"))
        except Exception:
            pass
        report = ValidationReport(
            status=ManufacturingStatus.FAILED,
            errors=[f"{type(exc).__name__}: {exc}"],
            notes=[traceback.format_exc()],
            print_ready=False,
        )
        _write_report(report_path, report, None)
        return {
            "job_id": job_id,
            "status": report.status.value,
            "output_dir": str(out),
            "validation_report": report.to_dict(),
            "files": {},
            "print_ready": False,
        }


def run_plate_batch(
    jobs: list[dict[str, Any]],
    output_dir: str | Path,
    plate_width_mm: float = 256.0,
    plate_depth_mm: float = 256.0,
) -> dict[str, Any]:
    """Generate each job, then pack onto a plate and export a combined package."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    models = []
    dims = []
    single_results = []
    for i, j in enumerate(jobs):
        sub = out / f"item_{i:02d}"
        result = run_job(j, sub)
        single_results.append(result)
        # Reload model by re-running generation for packing only if success
        if result["status"] in {
            ManufacturingStatus.READY_FOR_MANUAL_APPROVAL.value,
            ManufacturingStatus.VALIDATED.value,
            ManufacturingStatus.NEEDS_REVIEW.value,
        }:
            cfg = _parse_job(j)
            artwork = None
            if cfg.artwork_path:
                artwork = process_artwork(
                    cfg.artwork_path,
                    max_colors=cfg.max_colors,
                    tolerances=cfg.tolerances,
                    target_width_mm=cfg.dimensions.width_mm * 0.85,
                    target_height_mm=cfg.dimensions.height_mm * 0.85,
                )
                if not cfg.colors and artwork.layers:
                    hexes = [cfg.base_color_hex] + [L.hex for L in artwork.layers]
                    seen, uniq = set(), []
                    for h in hexes:
                        if h.upper() not in seen:
                            seen.add(h.upper())
                            uniq.append(h)
                    cfg.colors = assign_extruders(
                        uniq[: cfg.max_colors], nozzle_mm=cfg.nozzle_mm, max_slots=cfg.max_colors
                    )
            if not cfg.colors:
                cfg.colors = assign_extruders(
                    [cfg.base_color_hex], nozzle_mm=cfg.nozzle_mm, max_slots=cfg.max_colors
                )
            model = generate_model(cfg, artwork=artwork)
            models.append(model)
            dims.append((cfg.dimensions.width_mm, cfg.dimensions.height_mm))

    layout = pack_plate(
        models,
        dims,
        plate_width_mm=plate_width_mm,
        plate_depth_mm=plate_depth_mm,
    )
    plate_files: dict[str, Any] = {}
    if layout.packed_model is not None:
        plate_dir = out / "plate"
        plate_files = export_all(layout.packed_model, plate_dir)

    summary = {
        "items": single_results,
        "placements": [
            {"job_id": jid, "x_mm": x, "y_mm": y} for jid, x, y in layout.placements
        ],
        "overflow": layout.overflow,
        "plate_files": plate_files,
        "print_ready": False,
        "note": "Plate batch is for prep only; each item retains its own validation status.",
    }
    (out / "plate_batch_report.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def _parse_job(job: dict[str, Any] | JobConfig | str | Path) -> JobConfig:
    if isinstance(job, JobConfig):
        return job
    if isinstance(job, (str, Path)):
        data = json.loads(Path(job).read_text(encoding="utf-8"))
        return JobConfig.from_dict(data)
    return JobConfig.from_dict(job)


def _write_report(
    path: Path,
    report: ValidationReport,
    cfg: JobConfig | None,
    exports: dict | None = None,
) -> None:
    payload = report.to_dict()
    if cfg is not None:
        payload["job_id"] = cfg.job_id
        payload["nozzle_mm"] = cfg.nozzle_mm
        payload["max_colors"] = cfg.max_colors
    if exports:
        payload["files"] = exports
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _result(
    cfg: JobConfig,
    report: ValidationReport,
    exports: dict,
    out: Path,
) -> dict[str, Any]:
    return {
        "job_id": cfg.job_id,
        "status": report.status.value,
        "output_dir": str(out),
        "validation_report": report.to_dict(),
        "files": exports,
        "print_ready": False,
    }
