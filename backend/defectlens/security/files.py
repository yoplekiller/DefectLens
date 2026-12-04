"""File-level safety helpers: real-format check, safe names, safe paths, hashing."""

from __future__ import annotations

import hashlib
import io
import re
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

# Hard pixel cap (about 12k x 5k). Mobile screenshots are far below this.
MAX_PIXELS = 60_000_000

EXTENSIONS = {"png": "png", "jpeg": "jpg", "webp": "webp", "gif": "gif"}


class InvalidFileError(ValueError):
    """The uploaded bytes are not an allowed, decodable image."""


@dataclass(frozen=True)
class ImageInfo:
    kind: str
    width: int
    height: int

    @property
    def extension(self) -> str:
        return EXTENSIONS[self.kind]


def sniff_image_type(data: bytes) -> str | None:
    """Detect the format from magic bytes. The file name / extension is never trusted."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    return None


def verify_image(data: bytes, allowed: frozenset[str] | set[str]) -> ImageInfo:
    kind = sniff_image_type(data)
    if kind is None or kind not in allowed:
        raise InvalidFileError(f"unsupported image format: {kind or 'unknown'}")
    try:
        with Image.open(io.BytesIO(data)) as img:
            width, height = img.size
            if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
                raise InvalidFileError("image dimensions out of range")
            img.verify()
    except InvalidFileError:
        raise
    except Exception as exc:  # Pillow raises many types (incl. DecompressionBombError)
        raise InvalidFileError("image could not be decoded") from exc
    return ImageInfo(kind=kind, width=width, height=height)


_UNSAFE = re.compile(r"[^0-9A-Za-z가-힣._-]+")


def safe_component(name: str | None, max_len: int = 60, fallback: str = "untitled") -> str:
    """Reduce arbitrary user text to a single safe path component."""
    if not name:
        return fallback
    name = name.replace("\\", "/").split("/")[-1]
    name = _UNSAFE.sub("_", name)
    name = re.sub(r"\.{2,}", ".", name).strip("._ ")
    name = name[:max_len].strip("._ ")
    return name or fallback


def safe_join(base: Path, *parts: str) -> Path:
    """Join and make sure the result stays inside ``base`` (path traversal guard)."""
    base_resolved = base.resolve()
    target = base_resolved.joinpath(*parts).resolve()
    if not target.is_relative_to(base_resolved):
        raise InvalidFileError("path escapes data directory")
    return target


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()
