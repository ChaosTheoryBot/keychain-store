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


# Seed inventory matching Phase 1 schema assumptions (Overture Matte PLA).
# Configurable; not hardcoded into geometry logic.
DEFAULT_FILAMENT_INVENTORY: list[FilamentSku] = [
    FilamentSku("ovt-matte-white", "Overture", "PLA Matte", "White", "#F5F5F0", 5, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-black", "Overture", "PLA Matte", "Black", "#1A1A1A", 5, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-red", "Overture", "PLA Matte", "Red", "#C62828", 3, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-blue", "Overture", "PLA Matte", "Blue", "#1565C0", 3, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-yellow", "Overture", "PLA Matte", "Yellow", "#F9A825", 2, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-green", "Overture", "PLA Matte", "Green", "#2E7D32", 2, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-orange", "Overture", "PLA Matte", "Orange", "#EF6C00", 2, 22.0, (0.2, 0.4)),
    FilamentSku("ovt-matte-gray", "Overture", "PLA Matte", "Gray", "#757575", 3, 22.0, (0.2, 0.4)),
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
    nozzle_mm: float = 0.4,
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
    nozzle_mm: float = 0.4,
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


def get_nozzle_profile(nozzle_mm: float) -> NozzleProfile:
    if nozzle_mm not in NOZZLE_PROFILES:
        raise ValueError(
            f"unsupported nozzle {nozzle_mm}; supported: {sorted(NOZZLE_PROFILES)}"
        )
    return NOZZLE_PROFILES[nozzle_mm]
