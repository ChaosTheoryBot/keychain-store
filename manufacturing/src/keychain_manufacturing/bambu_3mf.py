"""Best-effort Bambu Studio–flavoured 3MF sidecars.

Research sources (open documentation / open-source loader notes, not a live
Bambu Studio import test in this environment):

- ``Metadata/model_settings.config``: per-object / per-part ``extruder``
  (1-based) is read by the shared bbs_3mf loader used by Bambu Studio / Orca /
  Creality Print.
- ``Metadata/project_settings.config``: flat JSON of slicer options; filament
  array lengths must match; Application metadata often must identify as
  BambuStudio for the project settings to be accepted. A *complete* printer
  profile cannot be reliably synthesized here without a captured profile from
  a real Bambu Studio install.

What we emit:
1. Multi-object geometry with separate meshes per material.
2. ``model_settings.config`` with per-part extruder assignments (documented).
3. A minimal filament colour list JSON companion (NOT a full project profile).

What we do NOT claim:
- That the file opens as a ready-to-slice Bambu Studio project.
- That AMS mapping survives every Studio version without manual check.
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from keychain_manufacturing.models import FilamentColor, ManufacturedModel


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


def build_model_settings_config(model: ManufacturedModel) -> str:
    """Per-part extruder metadata matching documented model_settings.config shape."""
    # Object id 2 is the assembly; parts use odd ids 1,3,5… matching common Bambu layout.
    parts_xml = []
    for i, part in enumerate(model.parts):
        part_id = 2 * i + 1
        parts_xml.append(
            f'    <part id="{part_id}" subtype="normal_part">\n'
            f'      <metadata key="name" value="{_xml_escape(part.name)}"/>\n'
            f'      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n'
            f'      <metadata key="extruder" value="{int(part.extruder)}"/>\n'
            f"    </part>"
        )
    body = "\n".join(parts_xml)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n"
        '  <object id="2">\n'
        f'    <metadata key="name" value="{_xml_escape(model.job_id)}"/>\n'
        f'    <metadata key="extruder" value="{int(model.parts[0].extruder) if model.parts else 1}"/>\n'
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


def build_filament_hint_json(
    model: ManufacturedModel,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Minimal filament colour hint — NOT a full project_settings.config profile."""
    colors = []
    types = []
    if filaments:
        # Order by extruder slot
        ordered = sorted(filaments, key=lambda f: f.extruder)
        for f in ordered:
            colors.append(f.hex if f.hex.startswith("#") else f"#{f.hex}")
            types.append(f.material or "PLA")
    else:
        seen = []
        for p in sorted(model.parts, key=lambda x: x.extruder):
            key = (p.extruder, p.hex.upper())
            if key in seen:
                continue
            seen.append(key)
            colors.append(p.hex if p.hex.startswith("#") else f"#{p.hex}")
            types.append("PLA")
    return {
        "_comment": (
            "This is a filament colour HINT only, not a complete Bambu Studio "
            "project_settings.config. Import separated meshes and assign AMS "
            "slots in Bambu Studio, or paste colours into an existing profile."
        ),
        "filament_colour": colors,
        "filament_type": types,
        "verified_in_bambu_studio": False,
    }


def write_bambu_sidecars(
    model: ManufacturedModel,
    path: Path,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Write a Bambu-flavoured 3MF package with documented extruder metadata."""
    ns = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
    p_ns = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"

    # Sub-model objects
    object_files: dict[str, str] = {}
    components = []
    for i, part in enumerate(model.parts):
        part_id = 2 * i + 1
        verts, tris = _mesh_xml(part.mesh)
        obj_name = f"object_{part_id}.model"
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
        f'<metadata name="Application">keychain-manufacturing (bambu-style export)</metadata>'
        f'<metadata name="BambuStudio:3mfVersion">1</metadata>'
        f"<resources>"
        f'<object id="2" type="model">'
        f"<components>{''.join(components)}</components>"
        f"</object></resources>"
        f'<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0" printable="1"/></build>'
        f"</model>"
    )

    content_types = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="application/octet-stream"/>
  <Default Extension="json" ContentType="application/json"/>
</Types>
"""
    rels = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0"
    Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""
    model_rels_parts = []
    for i, _ in enumerate(model.parts):
        part_id = 2 * i + 1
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
    filament_hint = build_filament_hint_json(model, filaments)

    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", root_model)
        zf.writestr("3D/_rels/3dmodel.model.rels", model_rels)
        for fname, content in object_files.items():
            zf.writestr(fname, content)
        zf.writestr("Metadata/model_settings.config", settings)
        # Deliberately NOT writing a fake full project_settings.config
        zf.writestr(
            "Metadata/filament_colour_hint.json",
            json.dumps(filament_hint, indent=2),
        )
        zf.writestr(
            "Metadata/IMPORT_NOTES.txt",
            (
                "This package includes separated per-color meshes and\n"
                "Metadata/model_settings.config extruder assignments based on\n"
                "public Bambu/Orca 3MF loader documentation.\n\n"
                "It is NOT verified against a live Bambu Studio install in the\n"
                "build environment. Prefer: import STLs or this 3MF, confirm\n"
                "AMS/extruder mapping, slice, and only then print after owner\n"
                "approval. See docs/manufacturing.md.\n"
            ),
        )

    return {
        "includes_model_settings_extruders": True,
        "includes_full_project_settings": False,
        "bambu_studio_import_verified": False,
        "filament_slots": [p.extruder for p in model.parts],
        "part_count": len(model.parts),
    }
