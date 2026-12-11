"""Consumer unit tests with fake Supabase + storage (no network, no credentials)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from keychain_worker.config import WorkerConfig
from keychain_worker.consumer import JobConsumer, _infer_file_kind


class FakeStorage:
    def __init__(self) -> None:
        self.uploads: list[tuple[str, str, Path]] = []
        self.downloads: dict[tuple[str, str], bytes] = {}

    def download(self, bucket: str, path: str, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = self.downloads.get((bucket, path), b"")
        dest.write_bytes(data)

    def upload(
        self,
        bucket: str,
        path: str,
        file_path: Path,
        content_type: str | None = None,
    ) -> None:
        self.uploads.append((bucket, path, file_path))


class FakeRPC:
    def __init__(self, parent: FakeSupabase, name: str, params: dict[str, Any]) -> None:
        self.parent = parent
        self.name = name
        self.params = params

    def execute(self) -> Any:
        return self.parent._rpc(self.name, self.params)


class FakeQuery:
    def __init__(self, parent: FakeSupabase, table: str) -> None:
        self.parent = parent
        self.table = table
        self._filters: dict[str, Any] = {}
        self._payload: Any = None
        self._op = "select"
        self._cols = "*"

    def select(self, cols: str) -> FakeQuery:
        self._cols = cols
        return self

    def eq(self, key: str, value: Any) -> FakeQuery:
        self._filters[key] = value
        return self

    def maybe_single(self) -> FakeQuery:
        return self

    def upsert(self, payload: Any, on_conflict: str | None = None) -> FakeQuery:
        self._op = "upsert"
        self._payload = payload
        return self

    def execute(self) -> Any:
        class R:
            data: Any = None

        r = R()
        if self.table == "designs":
            r.data = self.parent.designs.get(self._filters.get("id"))
        elif self.table == "uploaded_assets":
            r.data = self.parent.assets.get(self._filters.get("id"))
        elif self.table == "nfc_configs":
            r.data = self.parent.nfc.get(self._filters.get("order_item_id"))
        elif self.table == "production_files" and self._op == "upsert":
            self.parent.production_files.append(self._payload)
            r.data = self._payload
        return r


class FakeSupabase:
    def __init__(self) -> None:
        self.claimed: dict[str, Any] | None = None
        self.completed: list[dict[str, Any]] = []
        self.requeued: list[dict[str, Any]] = []
        self.production_files: list[dict[str, Any]] = []
        self.designs: dict[str, Any] = {}
        self.assets: dict[str, Any] = {}
        self.nfc: dict[str, Any] = {}

    def rpc(self, name: str, params: dict[str, Any]) -> FakeRPC:
        return FakeRPC(self, name, params)

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)

    def _rpc(self, name: str, params: dict[str, Any]) -> Any:
        class R:
            data: Any = None

        r = R()
        if name == "claim_manufacturing_job":
            r.data = self.claimed
            self.claimed = None
        elif name == "complete_manufacturing_job":
            self.completed.append(params)
            r.data = {"id": params["p_job_id"], "status": params["p_status"]}
        elif name == "requeue_manufacturing_job":
            self.requeued.append(params)
            r.data = {"id": params["p_job_id"]}
        return r


def _cfg(tmp: Path) -> WorkerConfig:
    return WorkerConfig(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="service-role-not-real",
        worker_id="test-worker",
        poll_interval_seconds=1.0,
        work_dir=str(tmp),
        production_bucket="production-files",
        preview_bucket="manufacturing-previews",
        max_claim_idle_loops=0,
        configured=True,
    )


def test_process_success_uploads_and_completes(tmp_path: Path):
    sb = FakeSupabase()
    storage = FakeStorage()
    out_stl = tmp_path / "fake.stl"
    out_stl.write_text("solid fake\nendsolid fake\n", encoding="utf-8")
    preview = tmp_path / "preview.png"
    preview.write_bytes(b"\x89PNG\r\n\x1a\n")

    def fake_run(job: Any, output_dir: Any) -> dict[str, Any]:
        Path(output_dir).mkdir(parents=True, exist_ok=True)
        return {
            "job_id": "j1",
            "status": "Ready for Manual Approval",
            "print_ready": True,  # must be forced false by consumer
            "files": {"stl": str(out_stl), "preview": str(preview)},
            "validation_report": {
                "status": "Ready for Manual Approval",
                "print_ready": True,
                "errors": [],
                "notes": ["ok"],
            },
        }

    consumer = JobConsumer(sb, storage, _cfg(tmp_path / "work"), run_job_fn=fake_run)
    job = {
        "id": "11111111-1111-1111-1111-111111111111",
        "order_item_id": None,
        "attempts": 1,
        "max_attempts": 5,
        "payload": {
            "orderId": "ord-1",
            "quantity": 1,
            "configuration": {
                "shape": "circle",
                "size": {"widthMm": 40, "heightMm": 40, "thicknessMm": 3},
                "palette": [{"hex": "#111111"}],
            },
        },
    }
    outcome = consumer.process_claimed(job)
    assert outcome.status == "ready_for_manual_approval"
    assert outcome.files_uploaded == 2
    assert sb.completed
    assert sb.completed[0]["p_status"] == "ready_for_manual_approval"
    assert sb.completed[0]["p_result"]["print_ready"] is False
    assert sb.completed[0]["p_validation_report"]["print_ready"] is False
    assert len(storage.uploads) == 2
    assert sb.production_files


def test_process_exception_requeues_with_backoff(tmp_path: Path):
    sb = FakeSupabase()
    storage = FakeStorage()

    def boom(_job: Any, _out: Any) -> dict[str, Any]:
        raise RuntimeError("mesh exploded")

    consumer = JobConsumer(sb, storage, _cfg(tmp_path / "work"), run_job_fn=boom)
    job = {
        "id": "22222222-2222-2222-2222-222222222222",
        "attempts": 1,
        "max_attempts": 5,
        "payload": {"configuration": {}},
    }
    outcome = consumer.process_claimed(job)
    assert outcome.retried is True
    assert outcome.status == "queued"
    assert sb.requeued
    assert sb.requeued[0]["p_backoff_seconds"] == 30


def test_exhausted_retries_mark_failed(tmp_path: Path):
    sb = FakeSupabase()
    storage = FakeStorage()

    def boom(_job: Any, _out: Any) -> dict[str, Any]:
        raise RuntimeError("still broken")

    consumer = JobConsumer(sb, storage, _cfg(tmp_path / "work"), run_job_fn=boom)
    job = {
        "id": "33333333-3333-3333-3333-333333333333",
        "attempts": 5,
        "max_attempts": 5,
        "payload": {},
    }
    outcome = consumer.process_claimed(job)
    assert outcome.retried is False
    assert outcome.status == "failed"
    assert sb.requeued


def test_infer_file_kind():
    assert _infer_file_kind(Path("model.stl")) == "stl"
    assert _infer_file_kind(Path("pack.3mf")) == "3mf"
    assert _infer_file_kind(Path("job_preview.png")) == "preview"
    assert _infer_file_kind(Path("materials.json")) == "materials"


def test_local_process_writes_report(tmp_path: Path):
    from keychain_worker.consumer import process_local_job_file

    job = {
        "job_id": "local-1",
        "dimensions": {"width_mm": 40, "height_mm": 40, "thickness_mm": 4},
        "shape": "circle",
        "hole": {"x_mm": 0, "y_mm": 10, "diameter_mm": 5},
        "max_colors": 1,
        "base_color_hex": "#FFFFFF",
        "nozzle_mm": 0.4,
        "tolerances": {"min_wall_mm": 3.0, "min_hole_diameter_mm": 5.0},
    }
    path = tmp_path / "job.json"
    path.write_text(json.dumps(job), encoding="utf-8")
    result = process_local_job_file(path, tmp_path / "out")
    assert result["print_ready"] is False
    assert result["status"] in {
        "Ready for Manual Approval",
        "Validated",
        "Needs Review",
        "Failed",
    }
