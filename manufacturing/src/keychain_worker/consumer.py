"""Durable manufacturing job consumer loop.

Claim → download artwork → run_job → upload files → complete / requeue.
Failures are visible; paid orders are never deleted.
"""

from __future__ import annotations

import json
import logging
import shutil
import tempfile
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from keychain_manufacturing.runner import run_job
from keychain_worker.config import WorkerConfig, load_config
from keychain_worker.payload import build_job_dict
from keychain_worker.status import (
    DB_FAILED,
    WORKER_FINAL_STATUSES,
    map_engine_status_to_db,
    retry_backoff_seconds,
    should_retry,
)
from keychain_worker.storage import (
    StorageClient,
    SupabaseStorageAdapter,
    content_type_for,
    production_object_path,
)

logger = logging.getLogger("keychain_worker")


@dataclass
class ProcessOutcome:
    job_id: str
    status: str
    retried: bool
    error: str | None = None
    files_uploaded: int = 0


class JobConsumer:
    """Processes one claimed job or polls forever."""

    def __init__(
        self,
        supabase: Any,
        storage: StorageClient,
        config: WorkerConfig,
        run_job_fn: Callable[..., dict[str, Any]] = run_job,
    ) -> None:
        self.supabase = supabase
        self.storage = storage
        self.config = config
        self.run_job_fn = run_job_fn

    def claim_one(self) -> dict[str, Any] | None:
        result = self.supabase.rpc(
            "claim_manufacturing_job",
            {"worker_id": self.config.worker_id},
        ).execute()
        data = result.data
        if not data:
            return None
        if isinstance(data, list):
            return data[0] if data else None
        return data

    def process_claimed(self, job: dict[str, Any]) -> ProcessOutcome:
        job_id = str(job["id"])
        attempts = int(job.get("attempts") or 1)
        max_attempts = int(job.get("max_attempts") or 5)
        work_root = Path(self.config.work_dir) / job_id
        if work_root.exists():
            shutil.rmtree(work_root, ignore_errors=True)
        work_root.mkdir(parents=True, exist_ok=True)

        try:
            payload = job.get("payload") or {}
            if isinstance(payload, str):
                payload = json.loads(payload)

            artwork_local = self._download_artwork(payload, work_root)
            order_id = payload.get("orderId") or payload.get("order_id")
            configuration = payload.get("configuration") or {}
            quantity = int(payload.get("quantity") or 1)

            nfc = self._load_nfc(job.get("order_item_id"))

            unit_index = payload.get("unitIndex")
            if unit_index is None and isinstance(configuration, dict):
                unit_index = configuration.get("unitIndex")
            try:
                unit_index_int = int(unit_index) if unit_index is not None else None
            except (TypeError, ValueError):
                unit_index_int = None
            job_dict = build_job_dict(
                job_id=job_id,
                order_id=str(order_id) if order_id else None,
                artwork_path=str(artwork_local) if artwork_local else None,
                configuration=configuration if isinstance(configuration, dict) else {},
                quantity=quantity,
                nfc=nfc,
                unit_index=unit_index_int,
            )
            (work_root / "job.json").write_text(
                json.dumps(job_dict, indent=2), encoding="utf-8"
            )

            result = self.run_job_fn(job_dict, work_root / "out")
            # Force honesty: engine must never claim print-ready.
            if result.get("print_ready"):
                result["print_ready"] = False
            report = result.get("validation_report") or {}
            if isinstance(report, dict):
                report["print_ready"] = False

            db_status = map_engine_status_to_db(result.get("status"))
            if db_status not in WORKER_FINAL_STATUSES:
                db_status = DB_FAILED

            files_meta = self._upload_outputs(job_id, result.get("files") or {})
            self._record_production_files(job_id, files_meta, db_status)

            error_msgs = None
            if db_status == DB_FAILED:
                errs = report.get("errors") if isinstance(report, dict) else None
                if errs:
                    error_msgs = "; ".join(str(e) for e in errs[:5])
                else:
                    error_msgs = "Manufacturing job failed validation"

            self._complete(
                job_id,
                db_status,
                result={
                    "engine_status": result.get("status"),
                    "print_ready": False,
                    "files": files_meta,
                    "notes": (report.get("notes") if isinstance(report, dict) else None),
                },
                validation_report=report if isinstance(report, dict) else None,
                last_error=error_msgs,
            )
            return ProcessOutcome(
                job_id=job_id,
                status=db_status,
                retried=False,
                error=error_msgs,
                files_uploaded=len(files_meta),
            )
        except Exception as exc:
            logger.exception("Job %s failed", job_id)
            err = f"{type(exc).__name__}: {exc}"
            detail = traceback.format_exc()
            return self._handle_failure(job_id, attempts, max_attempts, err, detail)

    def _handle_failure(
        self,
        job_id: str,
        attempts: int,
        max_attempts: int,
        error: str,
        detail: str,
    ) -> ProcessOutcome:
        if should_retry(attempts, max_attempts):
            backoff = retry_backoff_seconds(attempts)
            self.supabase.rpc(
                "requeue_manufacturing_job",
                {
                    "p_job_id": job_id,
                    "p_backoff_seconds": backoff,
                    "p_last_error": f"{error} (retry in {backoff}s)\n{detail[:1500]}",
                },
            ).execute()
            return ProcessOutcome(
                job_id=job_id, status="queued", retried=True, error=error
            )

        self.supabase.rpc(
            "requeue_manufacturing_job",
            {
                "p_job_id": job_id,
                "p_backoff_seconds": 1,
                "p_last_error": f"{error}\n{detail[:1500]}",
            },
        ).execute()
        # requeue with exhausted attempts sets failed
        return ProcessOutcome(
            job_id=job_id, status=DB_FAILED, retried=False, error=error
        )

    def _complete(
        self,
        job_id: str,
        status: str,
        *,
        result: dict[str, Any],
        validation_report: dict[str, Any] | None,
        last_error: str | None,
    ) -> None:
        self.supabase.rpc(
            "complete_manufacturing_job",
            {
                "p_job_id": job_id,
                "p_status": status,
                "p_result": result,
                "p_validation_report": validation_report,
                "p_last_error": last_error,
            },
        ).execute()

    def _download_artwork(
        self, payload: dict[str, Any], work_root: Path
    ) -> Path | None:
        """Resolve artwork from payload configuration / design asset refs."""
        config = payload.get("configuration") or {}
        bucket = (
            payload.get("artworkBucket")
            or config.get("artworkBucket")
            or config.get("artwork_bucket")
        )
        path = (
            payload.get("artworkPath")
            or config.get("artworkPath")
            or config.get("artwork_path")
            or config.get("approvedArtworkPath")
        )
        design_id = payload.get("designId") or config.get("designId")

        if (not bucket or not path) and design_id:
            asset = self._resolve_design_asset(str(design_id))
            if asset:
                bucket, path = asset

        if not bucket or not path:
            return None

        dest = work_root / "artwork" / Path(str(path)).name
        self.storage.download(str(bucket), str(path), dest)
        return dest

    def _resolve_design_asset(self, design_id: str) -> tuple[str, str] | None:
        design = (
            self.supabase.table("designs")
            .select("approved_asset_id")
            .eq("id", design_id)
            .maybe_single()
            .execute()
        )
        data = design.data
        if not data or not data.get("approved_asset_id"):
            return None
        asset = (
            self.supabase.table("uploaded_assets")
            .select("storage_bucket, storage_path")
            .eq("id", data["approved_asset_id"])
            .maybe_single()
            .execute()
        )
        row = asset.data
        if not row:
            return None
        return str(row["storage_bucket"]), str(row["storage_path"])

    def _load_nfc(self, order_item_id: str | None) -> dict[str, Any] | None:
        if not order_item_id:
            return None
        res = (
            self.supabase.table("nfc_configs")
            .select("enabled, target_url, mount_type, programmed, tested")
            .eq("order_item_id", order_item_id)
            .maybe_single()
            .execute()
        )
        return res.data

    def _upload_outputs(
        self, job_id: str, files: dict[str, Any]
    ) -> list[dict[str, str]]:
        uploaded: list[dict[str, str]] = []
        flat: list[tuple[str, Path]] = []

        def walk(kind_prefix: str, value: Any) -> None:
            if isinstance(value, str):
                p = Path(value)
                if p.exists() and p.is_file():
                    flat.append((kind_prefix, p))
            elif isinstance(value, dict):
                for k, v in value.items():
                    walk(f"{kind_prefix}/{k}" if kind_prefix else str(k), v)
            elif isinstance(value, list):
                for i, v in enumerate(value):
                    walk(f"{kind_prefix}/{i}", v)

        walk("", files)
        for _kind, path in flat:
            file_kind = _infer_file_kind(path)
            bucket = (
                self.config.preview_bucket
                if file_kind == "preview"
                else self.config.production_bucket
            )
            object_path = production_object_path(job_id, f"{file_kind}/{path.name}")
            self.storage.upload(bucket, object_path, path, content_type_for(path))
            uploaded.append(
                {
                    "file_kind": file_kind,
                    "storage_bucket": bucket,
                    "storage_path": object_path,
                    "local_name": path.name,
                }
            )
        return uploaded

    def _record_production_files(
        self, job_id: str, files_meta: list[dict[str, str]], db_status: str
    ) -> None:
        is_validated = db_status in {
            "validated",
            "ready_for_manual_approval",
        }
        for meta in files_meta:
            self.supabase.table("production_files").upsert(
                {
                    "manufacturing_job_id": job_id,
                    "file_kind": meta["file_kind"],
                    "storage_bucket": meta["storage_bucket"],
                    "storage_path": meta["storage_path"],
                    "metadata": {"local_name": meta.get("local_name")},
                    "is_validated": is_validated and meta["file_kind"] in {"stl", "3mf"},
                },
                on_conflict="storage_bucket,storage_path",
            ).execute()

    def run_forever(self) -> None:
        idle = 0
        logger.info(
            "Worker %s starting (poll=%ss, configured=%s)",
            self.config.worker_id,
            self.config.poll_interval_seconds,
            self.config.configured,
        )
        while True:
            job = self.claim_one()
            if job:
                idle = 0
                outcome = self.process_claimed(job)
                logger.info(
                    "Job %s → %s (retried=%s files=%s)",
                    outcome.job_id,
                    outcome.status,
                    outcome.retried,
                    outcome.files_uploaded,
                )
            else:
                idle += 1
                if (
                    self.config.max_claim_idle_loops > 0
                    and idle >= self.config.max_claim_idle_loops
                ):
                    logger.info("Idle limit reached; exiting")
                    return
                time.sleep(self.config.poll_interval_seconds)


def _infer_file_kind(path: Path) -> str:
    name = path.name.lower()
    suffix = path.suffix.lower()
    if "preview" in name or suffix in {".png", ".jpg", ".jpeg", ".webp"}:
        return "preview"
    if suffix == ".stl":
        return "stl"
    if suffix == ".3mf":
        return "3mf"
    if suffix == ".json":
        if "material" in name:
            return "materials"
        return "report"
    return "other"


def create_consumer_from_env() -> JobConsumer:
    """Build a consumer using supabase-py. Raises if not configured."""
    config = load_config()
    if not config.configured:
        raise RuntimeError(
            "Manufacturing worker is not configured. Set SUPABASE_URL (or "
            "NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY. "
            "Never invent credentials."
        )
    try:
        from supabase import create_client
    except ImportError as exc:
        raise RuntimeError(
            "Install worker extras: pip install -e '.[worker]' "
            "(requires supabase package)."
        ) from exc

    client = create_client(config.supabase_url, config.supabase_service_role_key)
    storage = SupabaseStorageAdapter(client)
    return JobConsumer(client, storage, config)


def process_local_job_file(job_json: Path, output_dir: Path) -> dict[str, Any]:
    """Dev helper: run geometry without Supabase (no credentials required)."""
    data = json.loads(job_json.read_text(encoding="utf-8"))
    result = run_job(data, output_dir)
    result["print_ready"] = False
    return result


def main_once_temp() -> None:
    """Used by unit tests / smoke without network."""
    with tempfile.TemporaryDirectory() as tmp:
        process_local_job_file  # noqa: B018 — imported for re-export clarity
        _ = tmp
