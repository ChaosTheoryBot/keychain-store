"""
keychain_geometry — modular geometry-processing core (product-agnostic).

keychains today; magnets / signs / coasters later. HTTP auth, queues, and
product job runners stay outside this package.
"""

from keychain_geometry.backing_color import (
    ArtFitResult,
    BackingChoice,
    choose_backing_color,
    fit_art_colors,
)
from keychain_geometry.contour import ContourResult, build_contoured_plate
from keychain_geometry.plate import PlateParams, PlateResult, build_backing_plate
from keychain_geometry.ring import RingAttachment, attach_ring
from keychain_geometry.smooth import (
    SmoothParams,
    SmoothStrength,
    SmoothnessMetrics,
    smooth_color_paths,
    smooth_plate_polygon,
)
from keychain_geometry.solids import SolidModel, SolidPart, build_solid_model
from keychain_geometry.vectorize import ColorPath, VectorizeResult, vectorize_artwork

__all__ = [
    "vectorize_artwork",
    "VectorizeResult",
    "ColorPath",
    "build_contoured_plate",
    "ContourResult",
    "build_backing_plate",
    "PlateParams",
    "PlateResult",
    "choose_backing_color",
    "BackingChoice",
    "fit_art_colors",
    "ArtFitResult",
    "attach_ring",
    "RingAttachment",
    "build_solid_model",
    "SolidModel",
    "SolidPart",
    "SmoothParams",
    "SmoothStrength",
    "SmoothnessMetrics",
    "smooth_color_paths",
    "smooth_plate_polygon",
]
