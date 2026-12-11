"""Worker env config. Never invent credentials — missing → not configured."""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass


@dataclass(frozen=True)
class WorkerConfig:
    supabase_url: str
    supabase_service_role_key: str
    worker_id: str
    poll_interval_seconds: float
    work_dir: str
    production_bucket: str
    preview_bucket: str
    max_claim_idle_loops: int
    configured: bool


def load_config() -> WorkerConfig:
    url = (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    worker_id = (
        os.environ.get("MANUFACTURING_WORKER_ID")
        or f"worker-{socket.gethostname()}-{os.getpid()}"
    ).strip()
    poll = float(os.environ.get("WORKER_POLL_INTERVAL_SECONDS", "5"))
    work_dir = os.environ.get("WORKER_WORK_DIR", "/tmp/keychain-mfg-work").strip()
    production_bucket = os.environ.get("PRODUCTION_FILES_BUCKET", "production-files").strip()
    preview_bucket = os.environ.get("MANUFACTURING_PREVIEWS_BUCKET", "manufacturing-previews").strip()
    idle = int(os.environ.get("WORKER_MAX_IDLE_LOOPS", "0"))  # 0 = forever
    configured = bool(url and key)
    return WorkerConfig(
        supabase_url=url,
        supabase_service_role_key=key,
        worker_id=worker_id,
        poll_interval_seconds=max(poll, 0.5),
        work_dir=work_dir,
        production_bucket=production_bucket,
        preview_bucket=preview_bucket,
        max_claim_idle_loops=idle,
        configured=configured,
    )
