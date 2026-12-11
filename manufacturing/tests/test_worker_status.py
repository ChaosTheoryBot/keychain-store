"""Unit tests for Phase 5 worker status mapping and backoff."""

from __future__ import annotations

from keychain_manufacturing.models import ManufacturingStatus
from keychain_worker.payload import build_job_dict, hole_from_placement, shape_to_engine
from keychain_worker.status import (
    DB_FAILED,
    DB_READY_FOR_MANUAL_APPROVAL,
    map_engine_status_to_db,
    retry_backoff_seconds,
    should_retry,
)
from keychain_worker.storage import production_object_path


def test_map_engine_statuses():
    assert map_engine_status_to_db(ManufacturingStatus.NEEDS_REVIEW) == "needs_review"
    assert map_engine_status_to_db(ManufacturingStatus.VALIDATED) == "validated"
    assert (
        map_engine_status_to_db(ManufacturingStatus.READY_FOR_MANUAL_APPROVAL)
        == DB_READY_FOR_MANUAL_APPROVAL
    )
    assert map_engine_status_to_db(ManufacturingStatus.FAILED) == DB_FAILED
    assert map_engine_status_to_db("Ready for Manual Approval") == DB_READY_FOR_MANUAL_APPROVAL
    assert map_engine_status_to_db("approved_for_printing") == DB_READY_FOR_MANUAL_APPROVAL
    assert map_engine_status_to_db("unknown") == DB_FAILED
    assert map_engine_status_to_db(None) == DB_FAILED


def test_backoff_and_retry():
    assert retry_backoff_seconds(1) == 30
    assert retry_backoff_seconds(2) == 60
    assert retry_backoff_seconds(3) == 120
    assert retry_backoff_seconds(20) == 3600
    assert should_retry(1, 5) is True
    assert should_retry(5, 5) is False


def test_payload_builder_from_checkout_snapshot():
    job = build_job_dict(
        job_id="job-1",
        order_id="ord-1",
        artwork_path="/tmp/art.png",
        configuration={
            "shape": "rounded_rect",
            "size": {"widthMm": 40, "heightMm": 40, "thicknessMm": 3},
            "holePlacement": "top",
            "palette": [{"hex": "#F5F5F0", "filamentName": "Matte White"}],
            "text": "Hi",
            "nfc": {"enabled": True, "mountType": "surface"},
            "notes": "test",
        },
        quantity=2,
    )
    assert job["job_id"] == "job-1"
    assert job["shape"] == "rounded_rectangle"
    assert job["nfc"]["enabled"] is True
    assert job["nfc"]["mode"] == "surface"
    assert job["text"]["content"] == "Hi"
    assert job["colors"][0]["hex"] == "#F5F5F0"
    assert production_object_path("job-1", "stl/base.stl") == "jobs/job-1/stl/base.stl"


def test_shape_and_hole_helpers():
    assert shape_to_engine("circle") == "circle"
    assert shape_to_engine("tag") == "rounded_rectangle"
    assert shape_to_engine("silhouette") == "silhouette"
    assert shape_to_engine("subject") == "silhouette"
    hole = hole_from_placement("top", 40, 40)
    assert hole["diameter_mm"] == 5.0
    assert hole["y_mm"] > 0
    sil = build_job_dict(
        job_id="job-sil",
        order_id=None,
        artwork_path="/tmp/art.png",
        configuration={"shape": "silhouette", "size": {"widthMm": 60, "heightMm": 60}},
    )
    assert sil["shape"] == "silhouette"
    assert sil["hole"]["auto"] is True
    assert sil["hole"]["diameter_mm"] == 5.0
    assert sil["dimensions"]["thickness_mm"] == 4.0
    # Defaults when size omitted
    bare = build_job_dict(
        job_id="job-bare",
        order_id=None,
        artwork_path="/tmp/art.png",
        configuration={"shape": "silhouette"},
    )
    assert bare["dimensions"]["width_mm"] == 60
    assert bare["dimensions"]["height_mm"] == 60
    assert bare["dimensions"]["thickness_mm"] == 4
