"""Shared data models for manufacturing jobs, geometry, and validation."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import StrEnum
from typing import Any


class ManufacturingStatus(StrEnum):
    """QC / pipeline statuses produced by the engine (spec §19).

    ``Approved for Printing`` is owner-only and is never auto-assigned here.
    The engine never labels output as guaranteed print-ready.
    """

    PROCESSING = "Processing"
    NEEDS_REVIEW = "Needs Review"
    VALIDATED = "Validated"
    READY_FOR_MANUAL_APPROVAL = "Ready for Manual Approval"
    FAILED = "Failed"


class ShapeKind(StrEnum):
    """Body outline mode.

    ``silhouette`` / ``custom_contour`` extrudes the artwork subject outline.
    Geometric plaques: circle, square, rectangle (and legacy rounded/oval).
    """

    SILHOUETTE = "silhouette"
    CUSTOM_CONTOUR = "custom_contour"
    CIRCLE = "circle"
    SQUARE = "square"
    RECTANGLE = "rectangle"
    ROUNDED_RECTANGLE = "rounded_rectangle"
    OVAL = "oval"


class RingSide(StrEnum):
    """Key-ring attachment side on the finished body."""

    LEFT = "left"
    TOP = "top"
    RIGHT = "right"


class ArtworkMode(StrEnum):
    RAISED = "raised"
    RECESSED = "recessed"


class NfcMode(StrEnum):
    SURFACE = "surface"
    RECESSED = "recessed"
    EMBEDDED = "embedded"


# Product geometry defaults (owner-locked for P1S keychains)
KEYCHAIN_MAX_BOUND_MM = 60.0
KEYCHAIN_DEFAULT_THICKNESS_MM = 4.0
KEYCHAIN_HOLE_DIAMETER_MM = 5.0
KEYCHAIN_RING_WALL_MM = 3.0  # material around hole → boss OD ≥ 11 mm


@dataclass
class Dimensions:
    width_mm: float = 40.0
    height_mm: float = 40.0
    thickness_mm: float = 4.0

    def validate(self) -> list[str]:
        errors: list[str] = []
        if self.width_mm <= 0 or self.height_mm <= 0 or self.thickness_mm <= 0:
            errors.append("dimensions must be positive")
        # Design scales to fit within 60×60 mm bounding box
        if self.width_mm > KEYCHAIN_MAX_BOUND_MM or self.height_mm > KEYCHAIN_MAX_BOUND_MM:
            errors.append(
                f"dimensions exceed {KEYCHAIN_MAX_BOUND_MM:.0f}×{KEYCHAIN_MAX_BOUND_MM:.0f} mm "
                "keychain bounding limit"
            )
        if self.width_mm > 200 or self.height_mm > 200:
            errors.append("dimensions exceed 200 mm safety limit")
        if self.thickness_mm > 20:
            errors.append("thickness exceeds 20 mm safety limit")
        if self.width_mm < 18 or self.height_mm < 18:
            errors.append("dimensions below 18 mm minimum printable size")
        return errors


@dataclass
class HoleSpec:
    x_mm: float = 0.0
    y_mm: float = 15.0
    diameter_mm: float = 5.0  # Owner decision: 5 mm ring hole
    # When True, silhouette engine places a ring boss (ignored for plaque shapes).
    auto: bool = False

    def validate(self, dims: Dimensions, min_wall_mm: float) -> list[str]:
        errors: list[str] = []
        if self.diameter_mm <= 0:
            errors.append("hole diameter must be positive")
        if self.auto:
            # Position is chosen during silhouette build; only diameter matters here
            return errors
        r = self.diameter_mm / 2.0
        # Hole must fit inside body with wall clearance (plaque shapes)
        half_w = dims.width_mm / 2.0
        half_h = dims.height_mm / 2.0
        if abs(self.x_mm) + r + min_wall_mm > half_w + 1e-6:
            errors.append("hole too close to left/right edge")
        if abs(self.y_mm) + r + min_wall_mm > half_h + 1e-6:
            errors.append("hole too close to top/bottom edge")
        return errors


@dataclass
class NfcSpec:
    enabled: bool = False
    mode: NfcMode = NfcMode.SURFACE
    width_mm: float = 25.5
    height_mm: float = 25.5
    depth_mm: float = 0.5
    x_mm: float = 0.0
    y_mm: float = 0.0
    # Embedded cylindrical cavity extras
    diameter_mm: float = 25.5
    exterior_wall_mm: float = 0.8
    pause_z_mm: float = 0.0
    floor_z_mm: float = 0.0
    roof_z_mm: float = 0.0
    fit_ok: bool = True
    fit_reason: str = ""


@dataclass
class TextSpec:
    content: str = ""
    font_size_mm: float = 4.0
    height_mm: float = 0.6
    x_mm: float = 0.0
    y_mm: float = -12.0
    color_hex: str = "#000000"


@dataclass
class FilamentColor:
    hex: str
    name: str = ""
    filament_id: str = ""
    brand: str = "Overture"
    material: str = "PLA Matte"
    extruder: int = 1  # 1-based AMS slot


@dataclass
class Tolerances:
    min_feature_mm: float = 0.8
    # Owner decision: ≥3 mm solid material around the ring hole.
    min_wall_mm: float = 3.0
    min_hole_diameter_mm: float = 5.0
    max_overlap_mm: float = 0.05
    small_artifact_px: int = 12
    dimension_tolerance_mm: float = 0.5


@dataclass
class NozzleProfile:
    diameter_mm: float
    name: str
    min_feature_mm: float
    layer_height_mm: float


NOZZLE_PROFILES: dict[float, NozzleProfile] = {
    0.2: NozzleProfile(0.2, "0.2 mm fine detail", min_feature_mm=0.4, layer_height_mm=0.08),
    0.4: NozzleProfile(0.4, "0.4 mm standard", min_feature_mm=0.8, layer_height_mm=0.16),
}


@dataclass
class JobConfig:
    """Serializable manufacturing job input (JSON-compatible)."""

    job_id: str
    artwork_path: str | None = None
    dimensions: Dimensions = field(default_factory=Dimensions)
    shape: ShapeKind = ShapeKind.SILHOUETTE
    corner_radius_mm: float = 4.0
    hole: HoleSpec = field(default_factory=lambda: HoleSpec(auto=True))
    artwork_mode: ArtworkMode = ArtworkMode.RAISED
    artwork_height_mm: float = 0.6  # embossed default; overridden by finish
    # Multi-level relief finish: flat | embossed | deep_embossed
    finish: str = "embossed"
    # Per-color raised overrides: {"#AABBCC": true/false}
    region_overrides: dict[str, bool] = field(default_factory=dict)
    # AMS hard limit: TOTAL distinct filaments incl. base/border/artwork/text.
    max_colors: int = 4
    colors: list[FilamentColor] = field(default_factory=list)
    nfc: NfcSpec = field(default_factory=NfcSpec)
    text: TextSpec | None = None
    nozzle_mm: float = 0.4
    tolerances: Tolerances = field(default_factory=Tolerances)
    base_color_hex: str = "#FFFFFF"
    order_id: str | None = None
    notes: str = ""
    # Outward border around subject silhouette (mm). ≥ hole wall clearance.
    silhouette_border_mm: float = 3.0
    # When True, fit/scale customer text inside the silhouette automatically.
    auto_fit_text: bool = True
    # Horizontal bias for auto ring boss (-1 left … +1 right).
    ring_x_bias: float = 0.0
    # Explicit ring side: left | top | right (aliases accepted in from_dict).
    ring_side: str = "top"
    # Attach a connected nameplate under custom contour when text is present.
    nameplate: bool = False
    # Optional nameplate face color (AMS slot); falls back to base if unset.
    nameplate_bg_hex: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> JobConfig:
        dims = Dimensions(**data["dimensions"]) if "dimensions" in data else Dimensions()
        raw_shape = str(data.get("shape", "silhouette")).lower().replace("-", "_")
        shape_aliases = {
            "custom_contour": "silhouette",
            "subject": "silhouette",
            "subject_silhouette": "silhouette",
            "rounded_rect": "rounded_rectangle",
            "tag": "rounded_rectangle",
        }
        shape = ShapeKind(shape_aliases.get(raw_shape, raw_shape))
        # Prefer silhouette enum for custom_contour alias downstream
        if raw_shape == "custom_contour":
            shape = ShapeKind.SILHOUETTE
        hole_raw = data.get("hole") or {}
        if hole_raw:
            hole = HoleSpec(
                **{
                    k: v
                    for k, v in hole_raw.items()
                    if k in HoleSpec.__dataclass_fields__
                }
            )
        else:
            hole = HoleSpec()
        # Contour + geometric plaques default to automatic ring-boss placement
        contour_like = shape in (
            ShapeKind.SILHOUETTE,
            ShapeKind.CIRCLE,
            ShapeKind.SQUARE,
            ShapeKind.RECTANGLE,
            ShapeKind.ROUNDED_RECTANGLE,
            ShapeKind.OVAL,
        )
        if contour_like and "auto" not in hole_raw:
            hole.auto = True
        nfc_raw = data.get("nfc") or {}
        mode_raw = str(
            nfc_raw.get("mode") or nfc_raw.get("mountType") or nfc_raw.get("mount_type") or "surface"
        ).lower()
        if mode_raw in ("none", ""):
            mode_raw = "embedded" if nfc_raw.get("enabled") else "surface"
        try:
            nfc_mode = NfcMode(mode_raw)
        except ValueError:
            nfc_mode = NfcMode.EMBEDDED if nfc_raw.get("enabled") else NfcMode.SURFACE
        diam = float(nfc_raw.get("diameter_mm", 25.5))
        nfc = NfcSpec(
            enabled=bool(nfc_raw.get("enabled", False)),
            mode=nfc_mode,
            width_mm=float(nfc_raw.get("width_mm", diam)),
            height_mm=float(nfc_raw.get("height_mm", diam)),
            depth_mm=float(nfc_raw.get("depth_mm", 0.5)),
            x_mm=float(nfc_raw.get("x_mm", 0.0)),
            y_mm=float(nfc_raw.get("y_mm", 0.0)),
            diameter_mm=diam,
            exterior_wall_mm=float(nfc_raw.get("exterior_wall_mm", 0.8)),
            pause_z_mm=float(nfc_raw.get("pause_z_mm", 0.0)),
            floor_z_mm=float(nfc_raw.get("floor_z_mm", 0.0)),
            roof_z_mm=float(nfc_raw.get("roof_z_mm", 0.0)),
            fit_ok=bool(nfc_raw.get("fit_ok", True)),
            fit_reason=str(nfc_raw.get("fit_reason", "")),
        )
        text = None
        if data.get("text") and data["text"].get("content"):
            text = TextSpec(**{k: v for k, v in data["text"].items() if k in TextSpec.__dataclass_fields__})
        colors = [
            FilamentColor(**{k: v for k, v in c.items() if k in FilamentColor.__dataclass_fields__})
            for c in data.get("colors", [])
        ][:4]  # AMS hard limit: total incl. base/border/artwork/text
        tol_raw = data.get("tolerances") or {}
        tolerances = Tolerances(
            **{k: v for k, v in tol_raw.items() if k in Tolerances.__dataclass_fields__}
        ) if tol_raw else Tolerances()
        # Apply nozzle profile defaults for min feature when not overridden
        nozzle = float(data.get("nozzle_mm", 0.4))
        if "tolerances" not in data or "min_feature_mm" not in tol_raw:
            profile = NOZZLE_PROFILES.get(nozzle)
            if profile:
                tolerances.min_feature_mm = profile.min_feature_mm
        return cls(
            job_id=str(data["job_id"]),
            artwork_path=data.get("artwork_path"),
            dimensions=dims,
            shape=shape,
            corner_radius_mm=float(data.get("corner_radius_mm", 4.0)),
            hole=hole,
            artwork_mode=ArtworkMode(data.get("artwork_mode", "raised")),
            artwork_height_mm=float(data.get("artwork_height_mm", 0.6)),
            finish=str(data.get("finish") or data.get("relief_finish") or "embossed"),
            region_overrides={
                str(k).upper(): bool(v)
                for k, v in (data.get("region_overrides") or data.get("regionOverrides") or {}).items()
            },
            max_colors=min(4, max(1, int(data.get("max_colors", 4)))),
            colors=colors,
            nfc=nfc,
            text=text,
            nozzle_mm=nozzle,
            tolerances=tolerances,
            base_color_hex=str(data.get("base_color_hex", "#FFFFFF")),
            order_id=data.get("order_id"),
            notes=str(data.get("notes", "")),
            silhouette_border_mm=float(data.get("silhouette_border_mm", 1.6)),
            auto_fit_text=bool(data.get("auto_fit_text", True)),
            ring_x_bias=float(data.get("ring_x_bias", 0.0)),
            ring_side=str(
                data.get("ring_side")
                or data.get("hole_placement")
                or data.get("holePlacement")
                or "top"
            ),
            nameplate=bool(
                data.get(
                    "nameplate",
                    bool(data.get("text") and data["text"].get("content")),
                )
            ),
            nameplate_bg_hex=(
                str(data["nameplate_bg_hex"])
                if data.get("nameplate_bg_hex")
                else None
            ),
        )

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["shape"] = self.shape.value
        d["artwork_mode"] = self.artwork_mode.value
        d["nfc"]["mode"] = self.nfc.mode.value
        return d


@dataclass
class CheckResult:
    name: str
    passed: bool
    message: str
    severity: str = "error"  # error | warning


@dataclass
class ValidationReport:
    status: ManufacturingStatus
    checks: list[CheckResult] = field(default_factory=list)
    color_count: int = 0
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    print_ready: bool = False  # always False unless owner sets elsewhere
    bambu_project_verified: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status.value,
            "checks": [asdict(c) for c in self.checks],
            "color_count": self.color_count,
            "warnings": self.warnings,
            "errors": self.errors,
            "notes": self.notes,
            "print_ready": self.print_ready,
            "bambu_project_verified": self.bambu_project_verified,
            "disclaimer": (
                "Geometry validation does not guarantee printability. "
                "Owner must approve files before printing. "
                "Bambu Studio import compatibility is not verified in this environment."
            ),
        }


@dataclass
class ColorMesh:
    name: str
    hex: str
    extruder: int
    mesh: Any  # trimesh.Trimesh
    filament_id: str = ""


@dataclass
class ModifierMesh:
    """Non-printable slicer modifier / negative volume."""

    name: str
    mesh: Any  # trimesh.Trimesh
    settings: dict[str, str] = field(default_factory=dict)
    # normal modifier_part | negative_part (empty cavity)
    subtype: str = "modifier_part"


@dataclass
class ManufacturedModel:
    job_id: str
    parts: list[ColorMesh]
    preview_rgba: Any | None = None  # numpy array
    body_bounds: tuple[float, float, float, float, float, float] | None = None
    # Optional Bambu/Orca modifier volumes (not counted as printable objects)
    modifiers: list[ModifierMesh] = field(default_factory=list)
    # 2D ring boss + hole after geometry build (for reinforcement / QC)
    ring_boss_2d: Any | None = None
    body_2d: Any | None = None
    hole: HoleSpec | None = None
    ring_side: str = "top"
    # Embedded NFC cavity plan + pause
    nfc_pause_z_mm: float | None = None
    nfc_cavity_2d: Any | None = None
    manufacturing_manifest: dict[str, Any] = field(default_factory=dict)
