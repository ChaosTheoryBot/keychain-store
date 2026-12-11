"""Durable manufacturing job consumer (Phase 5).

Polls Supabase `manufacturing_jobs`, claims with SKIP LOCKED, runs
`keychain_manufacturing.run_job`, uploads STL/3MF/preview to private storage,
and updates visible QC statuses. Never claims print-ready. Never deletes paid
orders. Long geometry work runs here — never inside HTTP request handlers.
"""

from keychain_worker.status import map_engine_status_to_db, retry_backoff_seconds

__version__ = "0.5.0"
__all__ = [
    "map_engine_status_to_db",
    "retry_backoff_seconds",
    "__version__",
]
