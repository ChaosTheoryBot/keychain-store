"""
keychain_image_prep — SEPARATE from geometry manufacturing.

Phase 2 image-prep module (Pillow / optional OpenCV): background removal,
palette reduction, edge cleanup, filament-oriented color mapping helpers.

The Next.js Design Studio runs a Workers-compatible TypeScript mirror of this
pipeline for request-path prep. This package is the Python authority for
offline / worker-side prep and is intentionally independent of
`keychain_manufacturing` geometry code.
"""

from .pipeline import prepare_manufacturable_artwork, PipelineResult

__all__ = ["prepare_manufacturable_artwork", "PipelineResult"]
