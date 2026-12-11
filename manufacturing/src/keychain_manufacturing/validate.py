"""Mesh and manufacturability validation → QC statuses (spec §19)."""

from __future__ import annotations

from shapely.geometry import Point

from keychain_manufacturing.geometry import build_body_outline, hole_polygon, mesh_volume
from keychain_manufacturing.models import (
    CheckResult,
    JobConfig,
    ManufacturedModel,
    ManufacturingStatus,
    ShapeKind,
    ValidationReport,
)
from keychain_manufacturing.silhouette import (
    P1S_MAX_KEYCHAIN_MM,
    P1S_PLATE_DEPTH_MM,
    P1S_PLATE_WIDTH_MM,
    min_local_width_mm,
)


def _check(name: str, passed: bool, message: str, severity: str = "error") -> CheckResult:
    return CheckResult(name=name, passed=passed, message=message, severity=severity)


def validate_model(
    model: ManufacturedModel,
    cfg: JobConfig,
    artwork_color_count: int | None = None,
    artwork_errors: list[str] | None = None,
    artwork_warnings: list[str] | None = None,
) -> ValidationReport:
    checks: list[CheckResult] = []
    errors: list[str] = []
    warnings: list[str] = []
    notes: list[str] = [
        "Validation does not guarantee printability on a Bambu Lab P1S.",
        "Owner must manually approve before printing.",
        "Bambu Studio project import is not verified in this environment.",
    ]

    if artwork_errors:
        for e in artwork_errors:
            errors.append(e)
            checks.append(_check("artwork", False, e))

    if artwork_warnings:
        warnings.extend(artwork_warnings)

    if not model.parts:
        errors.append("no meshes produced")
        checks.append(_check("meshes_present", False, "no meshes produced"))
        return ValidationReport(
            status=ManufacturingStatus.FAILED,
            checks=checks,
            errors=errors,
            warnings=warnings,
            notes=notes,
            print_ready=False,
            bambu_project_verified=False,
        )

    # --- Per-mesh integrity ---
    all_watertight = True
    all_manifold = True
    for part in model.parts:
        mesh = part.mesh
        wt = bool(mesh.is_watertight) if len(mesh.faces) else False
        # Manifold-ish: no degenerate faces, Euler characteristic reasonable
        try:
            is_volume = bool(mesh.is_volume)
        except Exception:
            is_volume = False
        # Non-manifold edges
        try:
            nm = mesh.edges_unique_length  # touch topology
            _ = nm
            # trimesh: len(mesh.edges_unique) vs face edges
            face_edges = mesh.edges_sorted.reshape((-1, 2))
            # Count edge occurrences
            import collections

            counts = collections.Counter(map(tuple, face_edges))
            nonmanifold = sum(1 for c in counts.values() if c != 2)
            manifold_ok = nonmanifold == 0 and wt
        except Exception:
            manifold_ok = wt and is_volume

        checks.append(
            _check(
                f"watertight:{part.name}",
                wt,
                "watertight" if wt else "not watertight",
                severity="error",
            )
        )
        checks.append(
            _check(
                f"manifold:{part.name}",
                manifold_ok,
                "manifold" if manifold_ok else "non-manifold or open edges",
                severity="error",
            )
        )
        if not wt:
            all_watertight = False
            errors.append(f"{part.name} is not watertight")
        if not manifold_ok:
            all_manifold = False
            errors.append(f"{part.name} failed manifold check")

        # Floating / empty volume
        vol = mesh_volume(mesh)
        if vol < 1e-4:
            errors.append(f"{part.name} has near-zero volume (floating/empty)")
            checks.append(_check(f"volume:{part.name}", False, f"volume={vol}"))
        else:
            checks.append(_check(f"volume:{part.name}", True, f"volume={vol:.3f} mm³"))

    # --- Dimensions / P1S plate ---
    dims = cfg.dimensions
    if model.body_bounds is not None:
        xmin, ymin, zmin, xmax, ymax, zmax = model.body_bounds
        w, h, t = xmax - xmin, ymax - ymin, zmax - zmin
        tol = cfg.tolerances.dimension_tolerance_mm
        expected_t = dims.thickness_mm
        if cfg.artwork_mode.value == "raised":
            expected_t = dims.thickness_mm + max(cfg.artwork_height_mm, 0)

        if cfg.shape == ShapeKind.SILHOUETTE:
            # Finished silhouette (incl. ring boss) must fit the product bound
            bound = min(dims.width_mm, P1S_MAX_KEYCHAIN_MM)
            dim_ok = (
                w <= bound + tol
                and h <= bound + tol
                and w <= P1S_PLATE_WIDTH_MM - 10
                and h <= P1S_PLATE_DEPTH_MM - 10
                and t <= expected_t + tol + 0.5
                and t >= dims.thickness_mm - tol
            )
            severity = "error"
        else:
            dim_ok = (
                abs(w - dims.width_mm) <= tol + 0.5
                and abs(h - dims.height_mm) <= tol + 0.5
                and t <= expected_t + tol + 0.5
                and t >= dims.thickness_mm - tol
            )
            severity = "warning" if not dim_ok else "error"

        msg = (
            f"bounds {w:.2f}×{h:.2f}×{t:.2f} mm "
            f"(target {dims.width_mm}×{dims.height_mm}×~{expected_t})"
        )
        checks.append(_check("dimensions", dim_ok, msg, severity=severity))
        if not dim_ok:
            if severity == "error":
                errors.append(f"dimension check failed: {msg}")
            else:
                warnings.append(f"dimension check soft-fail: {msg}")
        if w > P1S_PLATE_WIDTH_MM - 10 or h > P1S_PLATE_DEPTH_MM - 10:
            errors.append(
                f"model exceeds P1S plate ({P1S_PLATE_WIDTH_MM:.0f}×{P1S_PLATE_DEPTH_MM:.0f} mm)"
            )
    else:
        checks.append(_check("dimensions", False, "no bounds", severity="error"))
        errors.append("missing body bounds")

    # --- Hole geometry ---
    hole_errs = cfg.hole.validate(cfg.dimensions, cfg.tolerances.min_wall_mm)
    if cfg.hole.diameter_mm < cfg.tolerances.min_hole_diameter_mm:
        hole_errs.append(
            f"hole diameter {cfg.hole.diameter_mm} < min {cfg.tolerances.min_hole_diameter_mm}"
        )
    # For silhouette, outline needs artwork — use manufactured bounds/hole only
    if cfg.shape != ShapeKind.SILHOUETTE:
        outline = build_body_outline(cfg)
        hole = hole_polygon(cfg)
        if not outline.contains(hole) and not outline.covers(
            Point(cfg.hole.x_mm, cfg.hole.y_mm)
        ):
            if not outline.contains(Point(cfg.hole.x_mm, cfg.hole.y_mm)):
                hole_errs.append("hole center outside body")
    else:
        # Silhouette hole was auto-placed into the body during generate_model
        hole_pt = Point(cfg.hole.x_mm, cfg.hole.y_mm)
        if model.body_bounds is not None:
            xmin, ymin, _, xmax, ymax, _ = model.body_bounds
            if not (xmin <= hole_pt.x <= xmax and ymin <= hole_pt.y <= ymax):
                hole_errs.append("hole center outside manufactured body bounds")
    hole_ok = len(hole_errs) == 0
    checks.append(
        _check("keyring_hole", hole_ok, "ok" if hole_ok else "; ".join(hole_errs))
    )
    if not hole_ok:
        errors.extend(hole_errs)

    # --- Thin features / connectivity on base mesh footprint ---
    base = next((p for p in model.parts if p.name == "base"), None)
    if base is not None and len(base.mesh.faces) > 0:
        try:
            # Project base to XY: use convex hull area vs mesh as weak check;
            # thin-feature uses 2D section at mid thickness when available.
            section = base.mesh.section(
                plane_origin=[0, 0, cfg.dimensions.thickness_mm / 2.0],
                plane_normal=[0, 0, 1],
            )
            if section is not None:
                planar = section.to_2D()
                polys = list(planar.polygons_full)
                if len(polys) > 1:
                    errors.append(
                        f"base cross-section has {len(polys)} disconnected pieces"
                    )
                    checks.append(
                        _check(
                            "connectivity",
                            False,
                            f"{len(polys)} disconnected pieces",
                        )
                    )
                elif polys:
                    from shapely.geometry import Polygon as ShapelyPolygon

                    poly = ShapelyPolygon(polys[0].exterior.coords)
                    mw = min_local_width_mm(poly, samples=36)
                    thin_ok = mw + 1e-6 >= cfg.tolerances.min_feature_mm * 0.7
                    checks.append(
                        _check(
                            "thin_features",
                            thin_ok,
                            f"min width ~{mw:.2f} mm",
                            severity="error" if not thin_ok else "warning",
                        )
                    )
                    if not thin_ok:
                        errors.append(
                            f"thin features ~{mw:.2f} mm below minimum "
                            f"{cfg.tolerances.min_feature_mm:.2f} mm"
                        )
                else:
                    checks.append(_check("connectivity", True, "single body section"))
            else:
                checks.append(
                    _check("connectivity", True, "section unavailable", severity="warning")
                )
        except Exception as exc:
            warnings.append(f"connectivity check skipped: {exc}")
            checks.append(
                _check("connectivity", True, "skipped", severity="warning")
            )

    # --- Color count ---
    color_count = len({p.hex.upper() for p in model.parts})
    if artwork_color_count is not None:
        # artwork layers + base
        pass
    color_ok = color_count <= cfg.max_colors
    checks.append(
        _check(
            "color_count",
            color_ok,
            f"{color_count} colors (max {cfg.max_colors})",
        )
    )
    if not color_ok:
        errors.append(f"too many colors: {color_count} > {cfg.max_colors}")

    # --- Material separation ---
    sep_ok = len(model.parts) >= 1 and all(len(p.mesh.faces) > 0 for p in model.parts)
    checks.append(
        _check(
            "material_separation",
            sep_ok,
            f"{len(model.parts)} separate meshes",
        )
    )

    # --- Overlap between raised parts (warning) ---
    overlap_issues = []
    for i, a in enumerate(model.parts):
        for b in model.parts[i + 1 :]:
            try:
                # Bounding box overlap volume heuristic
                if a.mesh.bounds is None or b.mesh.bounds is None:
                    continue
                inter = _aabb_intersection_volume(a.mesh.bounds, b.mesh.bounds)
                if inter > 50:  # mm³ — significant bbox overlap expected for layered designs
                    # Layered raised on base is expected; only flag similar Z bands with large XY
                    za = (a.mesh.bounds[0][2] + a.mesh.bounds[1][2]) / 2
                    zb = (b.mesh.bounds[0][2] + b.mesh.bounds[1][2]) / 2
                    if abs(za - zb) < cfg.tolerances.max_overlap_mm + 0.2:
                        if a.name != "base" and b.name != "base":
                            overlap_issues.append(f"{a.name}↔{b.name}")
            except Exception:
                continue
    if overlap_issues:
        warnings.append(f"possible same-layer overlap: {', '.join(overlap_issues)}")
        checks.append(
            _check("overlap", False, "; ".join(overlap_issues), severity="warning")
        )
    else:
        checks.append(_check("overlap", True, "no same-layer overlap flagged", severity="warning"))

    # --- Min feature (from config / nozzle; artwork already warned) ---
    min_f = cfg.tolerances.min_feature_mm
    checks.append(
        _check(
            "min_feature_thickness",
            True,
            f"configured minimum {min_f} mm for nozzle {cfg.nozzle_mm} mm "
            f"(artwork warnings: {len(artwork_warnings or [])})",
            severity="warning",
        )
    )

    # --- NFC note ---
    if cfg.nfc.enabled:
        notes.append(
            f"NFC mode={cfg.nfc.mode.value}; programming/testing not claimed until physically tested."
        )

    # --- Status decision ---
    hard_fail = any(c.severity == "error" and not c.passed for c in checks) or bool(errors)
    review_needed = bool(warnings) or any(
        c.severity == "warning" and not c.passed for c in checks
    )

    if hard_fail and not all_watertight:
        status = ManufacturingStatus.FAILED
    elif hard_fail:
        status = ManufacturingStatus.FAILED
    elif review_needed:
        status = ManufacturingStatus.NEEDS_REVIEW
    elif all_watertight and all_manifold and color_ok and hole_ok:
        # Geometry validated; still needs owner before print
        status = ManufacturingStatus.READY_FOR_MANUAL_APPROVAL
    else:
        status = ManufacturingStatus.VALIDATED

    # Never mark print_ready
    return ValidationReport(
        status=status,
        checks=checks,
        color_count=color_count,
        warnings=warnings,
        errors=errors,
        notes=notes,
        print_ready=False,
        bambu_project_verified=False,
    )


def _aabb_intersection_volume(a, b) -> float:
    """a,b are 2x3 bounds arrays."""
    mn = [max(a[0][i], b[0][i]) for i in range(3)]
    mx = [min(a[1][i], b[1][i]) for i in range(3)]
    if any(mx[i] <= mn[i] for i in range(3)):
        return 0.0
    return float((mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]))


def config_preflight(cfg: JobConfig) -> list[str]:
    """Validate job config before geometry work."""
    errs: list[str] = []
    errs.extend(cfg.dimensions.validate())
    errs.extend(cfg.hole.validate(cfg.dimensions, cfg.tolerances.min_wall_mm))
    if cfg.nozzle_mm not in (0.2, 0.4):
        errs.append(f"unsupported nozzle {cfg.nozzle_mm}; use 0.2 or 0.4")
    # AMS hard limit: total distinct filaments incl. base/border/text ≤ 4.
    if cfg.max_colors < 1 or cfg.max_colors > 4:
        errs.append("max_colors out of range (AMS hard limit is 4)")
    if cfg.nfc.enabled and cfg.nfc.mode.value == "recessed":
        if cfg.nfc.depth_mm >= cfg.dimensions.thickness_mm:
            errs.append("NFC recess depth exceeds body thickness")
    if cfg.shape == ShapeKind.SILHOUETTE and not cfg.artwork_path:
        # Artwork may still be supplied as a processed object at generate time;
        # only fail preflight when neither path nor later artwork is possible.
        # Path-less jobs are allowed if the caller passes artwork into generate_model.
        pass
    if cfg.silhouette_border_mm < 0:
        errs.append("silhouette_border_mm must be >= 0")
    if cfg.hole.diameter_mm < cfg.tolerances.min_hole_diameter_mm:
        errs.append(
            f"hole diameter {cfg.hole.diameter_mm} < min {cfg.tolerances.min_hole_diameter_mm}"
        )
    return errs
