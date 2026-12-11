"""Keychain manufacturing engine — independent of the Next.js storefront.

Phase 3: artwork intake, geometry generation, mesh validation, STL/3MF export,
CLI, and JSON job-runner interface for a queue worker.
"""

from keychain_manufacturing.models import ManufacturingStatus, ValidationReport
from keychain_manufacturing.runner import run_job

__version__ = "0.6.0"
__all__ = [
    "ManufacturingStatus",
    "ValidationReport",
    "run_job",
    "__version__",
]
