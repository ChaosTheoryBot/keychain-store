"""
keychain_image_prep — SEPARATE from geometry manufacturing.

Background removal, palette reduction, and prep helpers. The Next.js Design
Studio mirrors request-path prep in TypeScript; this package is the Python
authority for worker-side / geometry-service prep.
"""

from .pipeline import (
    PipelineResult,
    prepare_manufacturable_artwork,
    remove_solid_background,
)

__all__ = [
    "prepare_manufacturable_artwork",
    "PipelineResult",
    "remove_solid_background",
]
