"""Store an evidence export without ever modifying the original.

Layout (one folder per export)::

    <data_dir>/exports/<YYYYMMDD_HHMMSS>_<id8>/
        original.<ext>      # byte-identical copy of the uploaded original, read-only
        edited.png|jpg      # rendered result from the editor
        annotations.json    # editable annotation objects (separate from pixels)
        meta.json           # hashes, sizes, timestamps, user-supplied ticket/note
"""

from __future__ import annotations

import json
import os
import stat
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from defectlens import __version__
from defectlens.core.config import Settings
from defectlens.security.files import (
    ImageInfo,
    safe_component,
    safe_join,
    sha256_file,
    sha256_hex,
    verify_image,
)

ORIGINAL_FORMATS = frozenset({"png", "jpeg", "webp", "gif"})
EDITED_FORMATS = frozenset({"png", "jpeg"})


class CropBox(BaseModel):
    """편집 결과의 자르기 영역(원본 픽셀). 원본 파일은 자르지 않고 기록만 한다."""

    x: int = Field(ge=0, le=100_000)
    y: int = Field(ge=0, le=100_000)
    width: int = Field(ge=1, le=100_000)
    height: int = Field(ge=1, le=100_000)


class CropOutOfBoundsError(ValueError):
    pass


class ExportMeta(BaseModel):
    ticket: str | None = Field(default=None, max_length=64)
    note: str | None = Field(default=None, max_length=2000)
    source_name: str | None = Field(default=None, max_length=255)
    annotations: list[dict[str, Any]] = Field(default_factory=list, max_length=500)
    crop: CropBox | None = None


@dataclass(frozen=True)
class ExportResult:
    id: str
    directory: str
    original_file: str
    edited_file: str
    original_sha256: str
    edited_sha256: str
    original_width: int
    original_height: int
    integrity_verified: bool


def _write_new(path: Path, data: bytes) -> None:
    with path.open("xb") as fh:  # never overwrite
        fh.write(data)


def save_export(
    settings: Settings,
    original: bytes,
    edited: bytes,
    meta: ExportMeta,
    now: datetime | None = None,
) -> ExportResult:
    original_info: ImageInfo = verify_image(original, ORIGINAL_FORMATS)
    edited_info: ImageInfo = verify_image(edited, EDITED_FORMATS)
    c = meta.crop
    if c is not None and (c.x + c.width > original_info.width or c.y + c.height > original_info.height):
        # 아무것도 쓰기 전에 거부
        raise CropOutOfBoundsError(
            f"crop {c.x},{c.y} {c.width}x{c.height} exceeds original {original_info.width}x{original_info.height}"
        )

    now = now or datetime.now()
    export_id = uuid.uuid4().hex[:8]
    folder = f"{now:%Y%m%d_%H%M%S}_{export_id}"
    if meta.ticket:
        folder += "_" + safe_component(meta.ticket, max_len=32)

    exports_root = settings.data_dir / "exports"
    exports_root.mkdir(parents=True, exist_ok=True)
    target = safe_join(exports_root, folder)
    target.mkdir()

    original_path = target / f"original.{original_info.extension}"
    edited_path = target / f"edited.{edited_info.extension}"
    _write_new(original_path, original)
    _write_new(edited_path, edited)
    os.chmod(original_path, stat.S_IREAD)  # discourage accidental overwrite

    original_hash = sha256_hex(original)
    edited_hash = sha256_hex(edited)
    integrity = sha256_file(original_path) == original_hash

    _write_new(
        target / "annotations.json",
        json.dumps(meta.annotations, ensure_ascii=False, indent=2).encode("utf-8"),
    )
    record = {
        "app_version": __version__,
        "created_at": now.isoformat(timespec="seconds"),
        "ticket": meta.ticket,
        "note": meta.note,
        "source_name": safe_component(meta.source_name, max_len=120) if meta.source_name else None,
        "edited": True,
        "crop": meta.crop.model_dump() if meta.crop else None,
        "original": {
            "file": original_path.name,
            "format": original_info.kind,
            "width": original_info.width,
            "height": original_info.height,
            "size_bytes": len(original),
            "sha256": original_hash,
        },
        "edited_image": {
            "file": edited_path.name,
            "format": edited_info.kind,
            "width": edited_info.width,
            "height": edited_info.height,
            "size_bytes": len(edited),
            "sha256": edited_hash,
        },
        # Things Phase 1 cannot know are recorded as unknown, never guessed.
        "device": {"os": None, "model": None, "os_version": None, "app_version": None},
    }
    _write_new(
        target / "meta.json",
        json.dumps(record, ensure_ascii=False, indent=2).encode("utf-8"),
    )

    return ExportResult(
        id=export_id,
        directory=str(target),
        original_file=original_path.name,
        edited_file=edited_path.name,
        original_sha256=original_hash,
        edited_sha256=edited_hash,
        original_width=original_info.width,
        original_height=original_info.height,
        integrity_verified=integrity,
    )


def result_dict(result: ExportResult) -> dict:
    return asdict(result)
