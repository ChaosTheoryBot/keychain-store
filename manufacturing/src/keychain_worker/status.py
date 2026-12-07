"""Status mapping and retry backoff for the durable job consumer.

Engine statuses (spec §19 display labels) map onto Postgres enum values.
``Approved for Printing`` is owner-only and is never assigned by the worker.
``print_ready`` from the engine is ignored / forced false.
"""

from __future__ import annotations

from keychain_manufacturing.models import ManufacturingStatus

# Postgres manufacturing_job_status enum (Phase 1 schema)
DB_QUEUED = "queued"
DB_PROCESSING = "processing"
DB_NEEDS_REVIEW = "needs_review"
DB_VALIDATED = "validated"
DB_READY_FOR_MANUAL_APPROVAL = "ready_for_manual_approval"
DB_APPROVED_FOR_PRINTING = "approved_for_printing"
DB_FAILED = "failed"
DB_CANCELLED = "cancelled"

_ENGINE_TO_DB: dict[str, str] = {
    ManufacturingStatus.PROCESSING.value: DB_PROCESSING,
    ManufacturingStatus.NEEDS_REVIEW.value: DB_NEEDS_REVIEW,
    ManufacturingStatus.VALIDATED.value: DB_VALIDATED,
    ManufacturingStatus.READY_FOR_MANUAL_APPROVAL.value: DB_READY_FOR_MANUAL_APPROVAL,
    ManufacturingStatus.FAILED.value: DB_FAILED,
    # Defensive aliases (snake / lower)
    "processing": DB_PROCESSING,
    "needs_review": DB_NEEDS_REVIEW,
    "needs review": DB_NEEDS_REVIEW,
    "validated": DB_VALIDATED,
    "ready_for_manual_approval": DB_READY_FOR_MANUAL_APPROVAL,
    "ready for manual approval": DB_READY_FOR_MANUAL_APPROVAL,
    "failed": DB_FAILED,
    # If somehow present, demote — owner-only approval
    "approved_for_printing": DB_READY_FOR_MANUAL_APPROVAL,
    "approved for printing": DB_READY_FOR_MANUAL_APPROVAL,
}

# Worker may only finalize to these QC statuses — never approved_for_printing.
WORKER_FINAL_STATUSES = frozenset(
    {
        DB_NEEDS_REVIEW,
        DB_VALIDATED,
        DB_READY_FOR_MANUAL_APPROVAL,
        DB_FAILED,
    }
)


def map_engine_status_to_db(status: str | ManufacturingStatus | None) -> str:
    """Map engine / human label → DB enum. Unknown → failed (visible)."""
    if status is None:
        return DB_FAILED
    if isinstance(status, ManufacturingStatus):
        key = status.value
    else:
        key = str(status).strip()
    mapped = _ENGINE_TO_DB.get(key) or _ENGINE_TO_DB.get(key.lower())
    if mapped == DB_APPROVED_FOR_PRINTING:
        # Worker must never elevate to owner-only approval.
        return DB_READY_FOR_MANUAL_APPROVAL
    if mapped in WORKER_FINAL_STATUSES or mapped == DB_PROCESSING:
        return mapped
    return DB_FAILED


def retry_backoff_seconds(attempt: int, base: int = 30, cap: int = 3600) -> int:
    """Exponential backoff: base * 2^(attempt-1), capped.

    attempt is 1-based (after the failed try). Paid orders stay queued until
    max_attempts is exhausted, then status becomes failed (never deleted).
    """
    if attempt < 1:
        attempt = 1
    delay = base * (2 ** (attempt - 1))
    return int(min(delay, cap))


def should_retry(attempts: int, max_attempts: int) -> bool:
    """True when another queue attempt is allowed."""
    return attempts < max_attempts
