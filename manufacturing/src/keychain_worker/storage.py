"""Private Supabase Storage helpers for the manufacturing worker."""

from __future__ import annotations

import mimetypes
from pathlib import Path
from typing import Any, Protocol


class StorageClient(Protocol):
    def download(self, bucket: str, path: str, dest: Path) -> None: ...

    def upload(
        self,
        bucket: str,
        path: str,
        file_path: Path,
        content_type: str | None = None,
    ) -> None: ...


class SupabaseStorageAdapter:
    """Thin wrapper around supabase-py storage API."""

    def __init__(self, client: Any) -> None:
        self._client = client

    def download(self, bucket: str, path: str, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = self._client.storage.from_(bucket).download(path)
        dest.write_bytes(data)

    def upload(
        self,
        bucket: str,
        path: str,
        file_path: Path,
        content_type: str | None = None,
    ) -> None:
        guessed, _ = mimetypes.guess_type(str(file_path))
        ctype = content_type or guessed or "application/octet-stream"
        body = file_path.read_bytes()
        self._client.storage.from_(bucket).upload(
            path,
            body,
            file_options={"content-type": ctype, "upsert": "true"},
        )


def content_type_for(path: Path) -> str:
    suffix = path.suffix.lower()
    mapping = {
        ".stl": "model/stl",
        ".3mf": "model/3mf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".json": "application/json",
    }
    return mapping.get(suffix, "application/octet-stream")


def production_object_path(job_id: str, relative: str) -> str:
    """Private path convention: jobs/{job_id}/..."""
    safe = relative.replace("\\", "/").lstrip("/")
    return f"jobs/{job_id}/{safe}"
