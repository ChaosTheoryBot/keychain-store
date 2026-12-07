"""STL and 3MF export with separate material meshes."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from keychain_manufacturing.bambu_3mf import write_bambu_sidecars
from keychain_manufacturing.models import FilamentColor, ManufacturedModel


def export_stls(model: ManufacturedModel, out_dir: Path) -> list[Path]:
    """Write one STL per color/material mesh. Returns paths."""
    out_dir.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    for i, part in enumerate(model.parts):
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in part.name)
        path = out_dir / f"{model.job_id}_{i:02d}_{safe}.stl"
        part.mesh.export(path)
        paths.append(path)
    return paths


def _mesh_to_3mf_vertices_triangles(mesh) -> tuple[str, str]:
    verts = []
    for v in mesh.vertices:
        verts.append(f'<vertex x="{v[0]:.5f}" y="{v[1]:.5f}" z="{v[2]:.5f}"/>')
    tris = []
    for f in mesh.faces:
        tris.append(f'<triangle v1="{int(f[0])}" v2="{int(f[1])}" v3="{int(f[2])}"/>')
    return "\n".join(verts), "\n".join(tris)


def export_standard_3mf(model: ManufacturedModel, path: Path) -> Path:
    """Export a multi-object standard 3MF (one object per material mesh).

    This is a valid 3MF package. It is NOT claimed to be a Bambu Studio project.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    ns = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"

    resources_xml = []
    build_items = []
    for i, part in enumerate(model.parts):
        oid = i + 1
        verts, tris = _mesh_to_3mf_vertices_triangles(part.mesh)
        resources_xml.append(
            f'<object id="{oid}" type="model" name="{_xml_escape(part.name)}">'
            f"<mesh><vertices>{verts}</vertices><triangles>{tris}</triangles></mesh>"
            f"</object>"
        )
        build_items.append(f'<item objectid="{oid}"/>')

    model_xml = (
        f'<?xml version="1.0" encoding="UTF-8"?>'
        f'<model unit="millimeter" xml:lang="en-US" xmlns="{ns}">'
        f"<metadata name=\"Application\">keychain-manufacturing</metadata>"
        f"<metadata name=\"Title\">{_xml_escape(model.job_id)}</metadata>"
        f"<resources>{''.join(resources_xml)}</resources>"
        f"<build>{''.join(build_items)}</build>"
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
  <Relationship Target="/3D/3dmodel.model"
    Id="rel0"
    Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""

    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", model_xml)

    return path


def export_bambu_style_3mf(
    model: ManufacturedModel,
    path: Path,
    filaments: list[FilamentColor] | None = None,
) -> tuple[Path, dict]:
    """Export 3MF plus researched Bambu-style sidecars.

    Verified against public documentation of ``Metadata/model_settings.config``
    extruder assignment (open-source bbs_3mf loader references). Full
    ``project_settings.config`` printer profiles are NOT emitted as complete
    Bambu Studio projects — actual Bambu Studio import cannot be verified here.

    Returns (path, metadata_about_what_was_written).
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    # Build as multi-part assembly style closer to Bambu layout:
    # root model with components + Objects/*.model + model_settings.config
    meta = write_bambu_sidecars(model, path, filaments=filaments)
    return path, meta


def write_material_map(model: ManufacturedModel, path: Path) -> Path:
    mapping = [
        {
            "name": p.name,
            "hex": p.hex,
            "extruder": p.extruder,
            "filament_id": p.filament_id,
            "triangles": int(len(p.mesh.faces)),
            "vertices": int(len(p.mesh.vertices)),
        }
        for p in model.parts
    ]
    path.write_text(json.dumps(mapping, indent=2), encoding="utf-8")
    return path


def _xml_escape(s: str) -> str:
    return (
        s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def export_all(
    model: ManufacturedModel,
    out_dir: Path,
    filaments: list[FilamentColor] | None = None,
) -> dict:
    """Export STLs, standard 3MF, Bambu-style 3MF attempt, and material map."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stl_dir = out_dir / "stl"
    stls = export_stls(model, stl_dir)
    standard = export_standard_3mf(model, out_dir / f"{model.job_id}.3mf")
    bambu_path = out_dir / f"{model.job_id}.bambu.3mf"
    _, bambu_meta = export_bambu_style_3mf(model, bambu_path, filaments=filaments)
    mmap = write_material_map(model, out_dir / f"{model.job_id}.materials.json")
    return {
        "stls": [str(p) for p in stls],
        "standard_3mf": str(standard),
        "bambu_style_3mf": str(bambu_path),
        "bambu_meta": bambu_meta,
        "materials_json": str(mmap),
    }
