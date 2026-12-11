"""Bambu Studio–flavoured 3MF with modifier parts + embedded project settings.

Research (open BambuStudio ``bbs_3mf`` / ``ModelVolume::type_to_string`` source,
bambu-3mf docs, and Bambu Wiki — not a live Bambu Studio import in this
environment):

- ``Metadata/model_settings.config``: each ``<part>`` has ``subtype``.
  Printable solids use ``normal_part``; localized process overrides use
  ``modifier_part`` (maps to ``ModelVolumeType::PARAMETER_MODIFIER``).
  Per-part overrides are ``<metadata key="…" value="…"/>`` children
  (e.g. ``sparse_infill_density`` = ``100%``).
- ``Metadata/Slic3r_PE_model.config``: Prusa/Slic3r-family mirror; part role
  may appear as ``type="modifier_part"`` — we emit the same part list for
  loaders that read this filename.
- ``Metadata/project_settings.config``: flat JSON of slicer options. Body
  defaults: gyroid 15% infill, 3 wall loops, 5 top / 5 bottom shells.
- Modifier meshes are components of the same object assembly (not separate
  build-plate items), so Studio applies them as volumes and does not print
  them as extra objects when ``subtype=modifier_part`` is recognized.

Cannot run Bambu Studio here — owner should verify on first P1S slice/print
(see IMPORT_NOTES.txt inside the package and the PR description).
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from keychain_manufacturing.models import FilamentColor, ManufacturedModel, ModifierMesh
from keychain_manufacturing.nfc_cavity import build_custom_gcode_per_layer_xml
from keychain_manufacturing.reinforcement import (
    BODY_BOTTOM_SHELL_LAYERS,
    BODY_SPARSE_INFILL_DENSITY,
    BODY_SPARSE_INFILL_PATTERN,
    BODY_TOP_SHELL_LAYERS,
    BODY_WALL_LOOPS,
    RING_MODIFIER_INFILL_DENSITY,
)


def _xml_escape(s: str) -> str:
    return (
        s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _mesh_xml(mesh) -> tuple[str, str]:
    verts = [
        f'<vertex x="{v[0]:.5f}" y="{v[1]:.5f}" z="{v[2]:.5f}"/>' for v in mesh.vertices
    ]
    tris = [
        f'<triangle v1="{int(f[0])}" v2="{int(f[1])}" v3="{int(f[2])}"/>' for f in mesh.faces
    ]
    return "\n".join(verts), "\n".join(tris)


def _part_id(index: int) -> int:
    """Odd ids 1,3,5… matching common Bambu multi-part layout."""
    return 2 * index + 1


def build_model_settings_config(model: ManufacturedModel) -> str:
    """Per-part extruder + modifier metadata for ``model_settings.config``."""
    parts_xml: list[str] = []
    for i, part in enumerate(model.parts):
        part_id = _part_id(i)
        parts_xml.append(
            f'    <part id="{part_id}" subtype="normal_part">\n'
            f'      <metadata key="name" value="{_xml_escape(part.name)}"/>\n'
            f'      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n'
            f'      <metadata key="extruder" value="{int(part.extruder)}"/>\n'
            f"    </part>"
        )

    base_index = len(model.parts)
    for j, mod in enumerate(model.modifiers or []):
        part_id = _part_id(base_index + j)
        subtype = getattr(mod, "subtype", None) or "modifier_part"
        meta_lines = [
            f'      <metadata key="name" value="{_xml_escape(mod.name)}"/>',
            '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>',
            f'      <metadata key="extruder" value="{int(model.parts[0].extruder) if model.parts else 1}"/>',
        ]
        settings = dict(mod.settings or {})
        if subtype == "modifier_part":
            settings.setdefault("sparse_infill_density", RING_MODIFIER_INFILL_DENSITY)
        for key, value in settings.items():
            meta_lines.append(
                f'      <metadata key="{_xml_escape(key)}" value="{_xml_escape(str(value))}"/>'
            )
        parts_xml.append(
            f'    <part id="{part_id}" subtype="{_xml_escape(subtype)}">\n'
            + "\n".join(meta_lines)
            + "\n    </part>"
        )

    body = "\n".join(parts_xml)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n"
        '  <object id="2">\n'
        f'    <metadata key="name" value="{_xml_escape(model.job_id)}"/>\n'
        f'    <metadata key="extruder" value="{int(model.parts[0].extruder) if model.parts else 1}"/>\n'
        f'    <metadata key="sparse_infill_density" value="{BODY_SPARSE_INFILL_DENSITY}"/>\n'
        f'    <metadata key="sparse_infill_pattern" value="{BODY_SPARSE_INFILL_PATTERN}"/>\n'
        f'    <metadata key="wall_loops" value="{BODY_WALL_LOOPS}"/>\n'
        f'    <metadata key="top_shell_layers" value="{BODY_TOP_SHELL_LAYERS}"/>\n'
        f'    <metadata key="bottom_shell_layers" value="{BODY_BOTTOM_SHELL_LAYERS}"/>\n'
        f"{body}\n"
        "  </object>\n"
        "  <plate>\n"
        '    <metadata key="plater_id" value="1"/>\n'
        '    <metadata key="plater_name" value="plate_1"/>\n'
        "    <model_instance>\n"
        '      <metadata key="object_id" value="2"/>\n'
        '      <metadata key="instance_id" value="0"/>\n'
        '      <metadata key="identify_id" value="2"/>\n'
        "    </model_instance>\n"
        "  </plate>\n"
        "</config>\n"
    )


def build_slic3r_pe_model_config(model: ManufacturedModel) -> str:
    """Prusa/Slic3r-family sidecar mirroring modifier parts.

    Uses ``type=\"modifier_part\"`` on parts (documented Slic3r_PE convention)
    while keeping the same object/part id scheme as ``model_settings.config``.
    """
    parts_xml: list[str] = []
    for i, part in enumerate(model.parts):
        part_id = _part_id(i)
        parts_xml.append(
            f'    <part id="{part_id}" type="normal_part">\n'
            f'      <metadata key="name" value="{_xml_escape(part.name)}"/>\n'
            f'      <metadata key="extruder" value="{int(part.extruder)}"/>\n'
            f"    </part>"
        )
    base_index = len(model.parts)
    for j, mod in enumerate(model.modifiers or []):
        part_id = _part_id(base_index + j)
        subtype = getattr(mod, "subtype", None) or "modifier_part"
        density = (mod.settings or {}).get(
            "sparse_infill_density", RING_MODIFIER_INFILL_DENSITY
        )
        extra = ""
        if subtype == "modifier_part":
            extra = (
                f'      <metadata key="sparse_infill_density" '
                f'value="{_xml_escape(str(density))}"/>\n'
            )
        parts_xml.append(
            f'    <part id="{part_id}" type="{_xml_escape(subtype)}">\n'
            f'      <metadata key="name" value="{_xml_escape(mod.name)}"/>\n'
            f"{extra}"
            f"    </part>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n"
        '  <object id="2">\n'
        f"{chr(10).join(parts_xml)}\n"
        "  </object>\n"
        "</config>\n"
    )


def build_project_settings_config(
    model: ManufacturedModel,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Minimal embedded process settings for Bambu Studio project JSON."""
    colors: list[str] = []
    types: list[str] = []
    if filaments:
        for f in sorted(filaments, key=lambda x: x.extruder):
            colors.append(f.hex if f.hex.startswith("#") else f"#{f.hex}")
            types.append(f.material or "PLA")
    else:
        seen: list[tuple[int, str]] = []
        for p in sorted(model.parts, key=lambda x: x.extruder):
            key = (p.extruder, p.hex.upper())
            if key in seen:
                continue
            seen.append(key)
            colors.append(p.hex if p.hex.startswith("#") else f"#{p.hex}")
            types.append("PLA")
    if not colors:
        colors = ["#FFFFFF"]
        types = ["PLA"]

    n = len(colors)
    return {
        "sparse_infill_pattern": BODY_SPARSE_INFILL_PATTERN,
        "sparse_infill_density": BODY_SPARSE_INFILL_DENSITY,
        "wall_loops": str(BODY_WALL_LOOPS),
        "top_shell_layers": str(BODY_TOP_SHELL_LAYERS),
        "bottom_shell_layers": str(BODY_BOTTOM_SHELL_LAYERS),
        "filament_colour": colors,
        "filament_type": types,
        "filament_settings_id": ["Custom Keyworks PLA"] * n,
        "from_prusa_printer": "0",
        # Keys Studio looks for when accepting project settings
        "printer_model": "Bambu Lab P1S",
        "nozzle_diameter": ["0.4"],
        "layer_height": "0.16",
        "curr_bed_type": "Textured PEI Plate",
        "_keychain_manufacturing_note": (
            "Embedded process defaults for Custom Keyworks keychains. "
            "Ring attachment uses a modifier_part at 100% infill. "
            "Not verified against a live Bambu Studio install in CI."
        ),
    }


def build_filament_hint_json(
    model: ManufacturedModel,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Backward-compatible filament colour hint companion."""
    project = build_project_settings_config(model, filaments)
    return {
        "filament_colour": project["filament_colour"],
        "filament_type": project["filament_type"],
        "verified_in_bambu_studio": False,
    }


def write_bambu_sidecars(
    model: ManufacturedModel,
    path: Path,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Write a Bambu-flavoured 3MF with modifiers + project_settings.config."""
    ns = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
    p_ns = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"

    object_files: dict[str, str] = {}
    components: list[str] = []
    all_volumes: list[tuple[int, object]] = []
    for i, part in enumerate(model.parts):
        all_volumes.append((_part_id(i), part.mesh))
    base_index = len(model.parts)
    for j, mod in enumerate(model.modifiers or []):
        all_volumes.append((_part_id(base_index + j), mod.mesh))

    for part_id, mesh in all_volumes:
        verts, tris = _mesh_xml(mesh)
        obj_name = f"object_{part_id}.model"
        # type="model" for geometry resources; role comes from model_settings subtype
        object_files[f"3D/Objects/{obj_name}"] = (
            f'<?xml version="1.0" encoding="UTF-8"?>'
            f'<model unit="millimeter" xmlns="{ns}">'
            f"<resources>"
            f'<object id="{part_id}" type="model">'
            f"<mesh><vertices>{verts}</vertices><triangles>{tris}</triangles></mesh>"
            f"</object></resources><build></build></model>"
        )
        components.append(
            f'<component p:path="/3D/Objects/{obj_name}" objectid="{part_id}" '
            f'transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
        )

    root_model = (
        f'<?xml version="1.0" encoding="UTF-8"?>'
        f'<model unit="millimeter" xmlns="{ns}" '
        f'xmlns:p="{p_ns}" requiredextensions="p">'
        f'<metadata name="Application">BambuStudio</metadata>'
        f'<metadata name="BambuStudio:3mfVersion">1</metadata>'
        f'<metadata name="Title">{_xml_escape(model.job_id)}</metadata>'
        f"<resources>"
        f'<object id="2" type="model">'
        f"<components>{''.join(components)}</components>"
        f"</object></resources>"
        # Single printable assembly — modifiers are parts of this object, not extra build items
        f'<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0" printable="1"/></build>'
        f"</model>"
    )

    content_types = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="application/octet-stream"/>
  <Default Extension="json" ContentType="application/json"/>
  <Default Extension="txt" ContentType="text/plain"/>
</Types>
"""
    rels = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0"
    Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""
    model_rels_parts = []
    for part_id, _ in all_volumes:
        model_rels_parts.append(
            f'<Relationship Target="/3D/Objects/object_{part_id}.model" '
            f'Id="rel{part_id}" '
            f'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
        )
    model_rels = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f"{''.join(model_rels_parts)}"
        "</Relationships>"
    )

    settings = build_model_settings_config(model)
    slic3r_cfg = build_slic3r_pe_model_config(model)
    project = build_project_settings_config(model, filaments)
    filament_hint = build_filament_hint_json(model, filaments)
    has_negative = any(
        (getattr(m, "subtype", "") == "negative_part") for m in (model.modifiers or [])
    )
    has_pause = model.nfc_pause_z_mm is not None and model.nfc_pause_z_mm > 0

    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", root_model)
        zf.writestr("3D/_rels/3dmodel.model.rels", model_rels)
        for fname, content in object_files.items():
            zf.writestr(fname, content)
        zf.writestr("Metadata/model_settings.config", settings)
        zf.writestr("Metadata/Slic3r_PE_model.config", slic3r_cfg)
        zf.writestr(
            "Metadata/project_settings.config",
            json.dumps(project, indent=2),
        )
        zf.writestr(
            "Metadata/filament_colour_hint.json",
            json.dumps(filament_hint, indent=2),
        )
        if model.manufacturing_manifest:
            zf.writestr(
                "Metadata/manufacturing_manifest.json",
                json.dumps(model.manufacturing_manifest, indent=2),
            )
        if has_pause:
            zf.writestr(
                "Metadata/custom_gcode_per_layer.xml",
                build_custom_gcode_per_layer_xml(pause_z_mm=float(model.nfc_pause_z_mm)),
            )
        zf.writestr(
            "Metadata/IMPORT_NOTES.txt",
            (
                "Custom Keyworks Bambu-style 3MF\n"
                "================================\n"
                "- normal_part color meshes + modifier_part ring_reinforcement (100%).\n"
                "- Relief finish: Flat / Embossed 0.6 mm (default) / Deep Embossed 1.0 mm.\n"
                "- negative_part nfc_cavity_negative when Embedded NFC is on.\n"
                "- custom_gcode_per_layer.xml pause (M400 U1) at cavity roof when NFC on.\n"
                "- project_settings: gyroid 15%, wall_loops=3, top/bottom shells=5.\n\n"
                "This environment cannot run Bambu Studio. Owner first-print checklist:\n"
                "1. ring_reinforcement = Modifier; nfc_cavity_negative = Negative part.\n"
                "2. Pause layer at cavity roof; insert tag, then resume (no nozzle hit).\n"
                "3. Slice: cavity empty (not infilled), 5 mm ring hole clear, AMS colors OK.\n"
                "4. Check raised relief heights match finish; thin features not skipped.\n"
                "5. First P1S: pause height, sealed cavity, ring strength, relief adhesion.\n"
            ),
        )

    return {
        "includes_model_settings_extruders": True,
        "includes_full_project_settings": True,
        "includes_modifier_part": bool(model.modifiers),
        "includes_nfc_negative_part": has_negative,
        "includes_nfc_pause": has_pause,
        "nfc_pause_z_mm": model.nfc_pause_z_mm,
        "modifier_count": len(model.modifiers or []),
        "printable_part_count": len(model.parts),
        "bambu_studio_import_verified": False,
        "filament_slots": [p.extruder for p in model.parts],
        "part_count": len(model.parts),
        "project_settings_keys": [
            "sparse_infill_pattern",
            "sparse_infill_density",
            "wall_loops",
            "top_shell_layers",
            "bottom_shell_layers",
        ],
    }
