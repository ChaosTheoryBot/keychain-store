"""Default filament inventory and manufacturing configuration."""

from __future__ import annotations

from dataclasses import dataclass

from keychain_manufacturing.models import NOZZLE_PROFILES, FilamentColor, NozzleProfile


@dataclass(frozen=True)
class FilamentSku:
    filament_id: str
    brand: str
    material: str
    color_name: str
    color_hex: str
    stock: int
    cost_per_kg_usd: float
    compatible_nozzles_mm: tuple[float, ...]
    available: bool = True


# Owner stock. Mirror of web/src/config/filament-inventory.ts.
# Add colors here + web config + DB seed when inventory expands.
DEFAULT_FILAMENT_INVENTORY: list[FilamentSku] = [
    FilamentSku("fil-black", "Owner", "PLA", "Black", "#1A1A1A", 5, 22.0, (0.2,)),
    FilamentSku("fil-white", "Owner", "PLA", "White", "#F5F5F0", 5, 22.0, (0.2,)),
    FilamentSku("fil-navy", "Owner", "PLA", "Navy", "#1B2A4A", 3, 22.0, (0.2,)),
    FilamentSku("fil-blue", "Owner", "PLA", "Blue", "#2563EB", 3, 22.0, (0.2,)),
    FilamentSku("fil-red", "Owner", "PLA", "Red", "#DC2626", 3, 22.0, (0.2,)),
    FilamentSku("fil-yellow", "Owner", "PLA", "Yellow", "#EAB308", 3, 22.0, (0.2,)),
    FilamentSku("fil-purple", "Owner", "PLA", "Purple", "#7C3AED", 3, 22.0, (0.2,)),
    FilamentSku("fil-gray", "Owner", "PLA", "Gray", "#6B7280", 3, 22.0, (0.2,)),
    FilamentSku("fil-army-green", "Owner", "PLA", "Army Green", "#4B5320", 3, 22.0, (0.2,)),
]


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def color_distance(a: str, b: str) -> float:
    ar, ag, ab = hex_to_rgb(a)
    br, bg, bb = hex_to_rgb(b)
    return ((ar - br) ** 2 + (ag - bg) ** 2 + (ab - bb) ** 2) ** 0.5


def map_to_inventory(
    hex_color: str,
    inventory: list[FilamentSku] | None = None,
    nozzle_mm: float = 0.2,
) -> FilamentSku | None:
    """Nearest available filament compatible with the nozzle."""
    inv = inventory or DEFAULT_FILAMENT_INVENTORY
    candidates = [
        s
        for s in inv
        if s.available and s.stock > 0 and nozzle_mm in s.compatible_nozzles_mm
    ]
    if not candidates:
        return None
    return min(candidates, key=lambda s: color_distance(hex_color, s.color_hex))


# Bambu AMS hard limit — total filaments per keychain (base/border/art/text).
AMS_MAX_FILAMENT_COLORS = 4


def assign_extruders(
    colors: list[str],
    inventory: list[FilamentSku] | None = None,
    nozzle_mm: float = 0.2,
    max_slots: int = AMS_MAX_FILAMENT_COLORS,
) -> list[FilamentColor]:
    """Map hex colors to AMS extruder slots (1-based) via filament inventory.

    ``max_slots`` is hard-capped at ``AMS_MAX_FILAMENT_COLORS`` (4). The count is
    the TOTAL palette for the keychain (body/base, border, artwork, text).
    """
    max_slots = min(max_slots, AMS_MAX_FILAMENT_COLORS)
    if len(colors) > max_slots:
        raise ValueError(
            f"color count {len(colors)} exceeds AMS hard limit of {max_slots} "
            "(includes base/border/artwork/text)"
        )
    result: list[FilamentColor] = []
    used_ids: set[str] = set()
    for i, hx in enumerate(colors):
        sku = map_to_inventory(hx, inventory, nozzle_mm)
        # Prefer unique SKUs when possible
        if sku and sku.filament_id in used_ids:
            inv = inventory or DEFAULT_FILAMENT_INVENTORY
            alternates = sorted(
                [
                    s
                    for s in inv
                    if s.available
                    and s.stock > 0
                    and nozzle_mm in s.compatible_nozzles_mm
                    and s.filament_id not in used_ids
                ],
                key=lambda s: color_distance(hx, s.color_hex),
            )
            sku = alternates[0] if alternates else sku
        if sku:
            used_ids.add(sku.filament_id)
            result.append(
                FilamentColor(
                    hex=sku.color_hex,
                    name=sku.color_name,
                    filament_id=sku.filament_id,
                    brand=sku.brand,
                    material=sku.material,
                    extruder=i + 1,
                )
            )
        else:
            result.append(FilamentColor(hex=hx, name=f"Custom {hx}", extruder=i + 1))
    return result


STORE_NOZZLE_MM = 0.2


def get_nozzle_profile(nozzle_mm: float) -> NozzleProfile:
    if abs(float(nozzle_mm) - STORE_NOZZLE_MM) > 1e-6:
        raise ValueError(
            f"unsupported nozzle {nozzle_mm}; supported: [{STORE_NOZZLE_MM}]"
        )
    return NOZZLE_PROFILES[STORE_NOZZLE_MM]
