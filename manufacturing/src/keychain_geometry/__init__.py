"""
keychain_geometry — modular geometry-processing core (product-agnostic).

keychains today; magnets / signs / coasters later. HTTP auth, queues, and
product job runners stay outside this package.
"""

from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.solids import SolidModel, SolidPart, build_solid_model
from keychain_geometry.vectorize import ColorPath, VectorizeResult, vectorize_artwork

__all__ = [
    "vectorize_artwork",
    "VectorizeResult",
    "ColorPath",
    "build_contoured_plate",
    "ContourResult",
    "build_solid_model",
    "SolidModel",
    "SolidPart",
]
