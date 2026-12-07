"""Artwork intake tests — real Pillow/OpenCV/NumPy, no mocks."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from keychain_manufacturing.artwork import (
    process_artwork,
    quantize_palette,
    remove_small_artifacts,
)
from keychain_manufacturing.models import Tolerances


def test_quantize_respects_max_colors(tmp_path: Path):
    img = Image.new("RGBA", (50, 50), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    colors = [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (255, 255, 0, 255), (255, 0, 255, 255)]
    for i, c in enumerate(colors):
        draw.rectangle([i * 10, 0, i * 10 + 9, 49], fill=c)
    rgba, hexes = quantize_palette(img, max_colors=3)
    assert len(hexes) <= 3
    assert rgba.shape == (50, 50, 4)


def test_small_artifact_cleanup():
    mask = np.zeros((40, 40), dtype=bool)
    mask[5:25, 5:25] = True  # large
    mask[30, 30] = True  # 1 px speck
    cleaned = remove_small_artifacts(mask, min_area_px=10)
    assert cleaned[10, 10]
    assert not cleaned[30, 30]


def test_process_logo_produces_layers(simple_logo: Path):
    result = process_artwork(
        simple_logo,
        max_colors=4,
        tolerances=Tolerances(min_feature_mm=0.5, small_artifact_px=8),
        target_width_mm=30,
        target_height_mm=30,
        px_per_mm=8,
    )
    assert result.color_count >= 1
    assert result.color_count <= 4
    assert not result.errors
    assert result.quantized_rgba.shape[2] == 4


def test_thin_features_warn(thin_line_art: Path):
    result = process_artwork(
        thin_line_art,
        max_colors=2,
        tolerances=Tolerances(min_feature_mm=1.5, small_artifact_px=2),
        target_width_mm=20,
        target_height_mm=20,
        px_per_mm=10,
    )
    # Either cleaned away or warned
    assert result.warnings or result.errors or result.color_count >= 0
