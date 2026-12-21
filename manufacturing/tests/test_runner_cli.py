"""Job runner, plate batching, CLI, and filament mapping tests."""

from __future__ import annotations

import json
from pathlib import Path

from keychain_manufacturing.cli import main
from keychain_manufacturing.config import assign_extruders, get_nozzle_profile, map_to_inventory
from keychain_manufacturing.models import ManufacturingStatus
from keychain_manufacturing.plate import pack_plate
from keychain_manufacturing.runner import run_job, run_plate_batch


def test_nozzle_profiles():
    assert get_nozzle_profile(0.2).min_feature_mm == 0.4
    try:
        get_nozzle_profile(0.4)
        raise AssertionError("0.4 mm nozzle must be rejected")
    except ValueError as exc:
        assert "0.2" in str(exc)


def test_filament_mapping():
    sku = map_to_inventory("#C62828")
    assert sku is not None
    assert "red" in sku.color_name.lower() or sku.color_hex.upper() == "#C62828"
    colors = assign_extruders(["#FFFFFF", "#000000", "#C62828", "#1565C0"], max_slots=4)
    assert len(colors) == 4
    assert [c.extruder for c in colors] == [1, 2, 3, 4]


def test_run_job_end_to_end(base_job: dict, tmp_out: Path):
    result = run_job(base_job, tmp_out)
    assert result["print_ready"] is False
    assert result["status"] != ManufacturingStatus.PROCESSING.value
    report = json.loads((tmp_out / "validation_report.json").read_text())
    assert report["print_ready"] is False
    assert "files" in report
    assert (tmp_out / f"{base_job['job_id']}_preview.png").exists()
    stl_dir = tmp_out / "stl"
    assert stl_dir.exists()
    assert any(stl_dir.glob("*.stl"))


def test_run_job_with_nfc_and_text(base_job: dict, tmp_out: Path):
    job = dict(base_job)
    job["job_id"] = "nfc-text"
    job["nfc"] = {
        "enabled": True,
        "mode": "recessed",
        "width_mm": 20,
        "height_mm": 12,
        "depth_mm": 0.4,
        "x_mm": 0,
        "y_mm": -2,
    }
    job["text"] = {"content": "OK", "font_size_mm": 4, "height_mm": 0.5, "y_mm": -12}
    result = run_job(job, tmp_out / "nfc")
    assert result["job_id"] == "nfc-text"
    assert result["print_ready"] is False


def test_run_job_surface_nfc(base_job: dict, tmp_out: Path):
    job = dict(base_job)
    job["job_id"] = "nfc-surface"
    job["nfc"] = {"enabled": True, "mode": "surface"}
    result = run_job(job, tmp_out / "surf")
    notes = result["validation_report"]["notes"]
    assert any("NFC" in n for n in notes)


def test_failed_job_bad_config(tmp_out: Path):
    result = run_job(
        {
            "job_id": "bad",
            "dimensions": {"width_mm": -1, "height_mm": 10, "thickness_mm": 3},
            "nozzle_mm": 0.2,
        },
        tmp_out,
    )
    assert result["status"] == ManufacturingStatus.FAILED.value


def test_plate_batch(base_job: dict, simple_logo: Path, tmp_out: Path):
    jobs = []
    for i in range(3):
        j = dict(base_job)
        j["job_id"] = f"batch-{i}"
        j["artwork_path"] = str(simple_logo)
        jobs.append(j)
    out = tmp_out / "plate"
    summary = run_plate_batch(jobs, out)
    assert summary["print_ready"] is False
    assert len(summary["placements"]) >= 1
    assert (out / "plate_batch_report.json").exists()


def test_pack_plate_overflow():
    from keychain_manufacturing.geometry import generate_model
    from keychain_manufacturing.models import Dimensions, JobConfig, ShapeKind

    models = []
    dims = []
    for i in range(2):
        cfg = JobConfig(
            job_id=f"big-{i}",
            dimensions=Dimensions(200, 200, 3),
            shape=ShapeKind.RECTANGLE,
        )
        models.append(generate_model(cfg))
        dims.append((200.0, 200.0))
    layout = pack_plate(models, dims, plate_width_mm=100, plate_depth_mm=100)
    assert layout.overflow


def test_cli_validate_and_run(base_job: dict, tmp_path: Path):
    job_path = tmp_path / "job.json"
    job_path.write_text(json.dumps(base_job))
    assert main(["validate-job", str(job_path)]) == 0
    out = tmp_path / "cli-out"
    rc = main(["run", str(job_path), "-o", str(out)])
    assert rc in (0, 1)  # Needs Review may return 0; Failed returns 1
    assert (out / "validation_report.json").exists()
