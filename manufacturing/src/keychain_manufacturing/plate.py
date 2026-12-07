"""Plate batching — pack multiple keychains onto a print plate."""

from __future__ import annotations

from dataclasses import dataclass

import trimesh

from keychain_manufacturing.models import ManufacturedModel


@dataclass
class PlateLayout:
    plate_width_mm: float
    plate_depth_mm: float
    placements: list[tuple[str, float, float]]  # job_id, x, y
    packed_model: ManufacturedModel | None
    overflow: list[str]


def pack_plate(
    models: list[ManufacturedModel],
    dims: list[tuple[float, float]],
    plate_width_mm: float = 256.0,
    plate_depth_mm: float = 256.0,
    gap_mm: float = 3.0,
    margin_mm: float = 5.0,
) -> PlateLayout:
    """Simple row-wise packer for keychain bounding boxes on a Bambu P1S plate.

    Default plate size matches Bambu Lab P1S textured PEI (~256×256 mm).
    """
    if len(models) != len(dims):
        raise ValueError("models and dims length mismatch")

    x = margin_mm
    y = margin_mm
    row_h = 0.0
    placements: list[tuple[str, float, float]] = []
    overflow: list[str] = []
    placed_parts = []

    for model, (w, h) in zip(models, dims, strict=True):
        bw = w + gap_mm
        bh = h + gap_mm
        if bw + 2 * margin_mm > plate_width_mm or bh + 2 * margin_mm > plate_depth_mm:
            overflow.append(model.job_id)
            continue
        if x + bw > plate_width_mm - margin_mm:
            x = margin_mm
            y += row_h
            row_h = 0.0
        if y + bh > plate_depth_mm - margin_mm:
            overflow.append(model.job_id)
            continue
        # Place with origin at center of keychain → translate so bbox min sits at x,y
        # Models are centered at 0; shift so left/bottom of bbox is at (x, y)
        cx = x + w / 2.0
        cy = y + h / 2.0
        placements.append((model.job_id, cx, cy))
        for part in model.parts:
            m = part.mesh.copy()
            m.apply_translation([cx, cy, 0])
            placed_parts.append(
                type(part)(
                    name=f"{model.job_id}__{part.name}",
                    hex=part.hex,
                    extruder=part.extruder,
                    mesh=m,
                    filament_id=part.filament_id,
                )
            )
        x += bw
        row_h = max(row_h, bh)

    packed = None
    if placed_parts:
        packed = ManufacturedModel(job_id="plate_batch", parts=placed_parts)

    return PlateLayout(
        plate_width_mm=plate_width_mm,
        plate_depth_mm=plate_depth_mm,
        placements=placements,
        packed_model=packed,
        overflow=overflow,
    )


def estimate_plate_utilization(layout: PlateLayout) -> float:
    if not layout.placements:
        return 0.0
    # Rough: count cells vs plate area — use placement count * avg footprint unknown;
    # return fraction of plate occupied by placement centers grid estimate
    area = layout.plate_width_mm * layout.plate_depth_mm
    # Without per-item dims stored, approximate via mesh bounds if available
    if layout.packed_model and layout.packed_model.parts:
        combined = trimesh.util.concatenate([p.mesh for p in layout.packed_model.parts])
        b = combined.bounds
        used = (b[1][0] - b[0][0]) * (b[1][1] - b[0][1])
        return float(min(1.0, used / area))
    return 0.0
