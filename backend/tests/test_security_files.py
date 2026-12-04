from pathlib import Path

import pytest

from defectlens.security.files import (
    InvalidFileError,
    safe_component,
    safe_join,
    sha256_hex,
    sniff_image_type,
    verify_image,
)
from tests.conftest import make_image


@pytest.mark.parametrize(
    "fmt,expected", [("PNG", "png"), ("JPEG", "jpeg"), ("WEBP", "webp"), ("GIF", "gif")]
)
def test_sniff_real_formats(fmt, expected):
    assert sniff_image_type(make_image(fmt)) == expected


def test_sniff_rejects_text_and_empty():
    assert sniff_image_type(b"hello world") is None
    assert sniff_image_type(b"") is None


def test_verify_returns_dimensions():
    info = verify_image(make_image("PNG", (1080, 2340)), {"png"})
    assert (info.kind, info.width, info.height, info.extension) == ("png", 1080, 2340, "png")


def test_verify_rejects_extension_spoof():
    # A text file renamed to .png has no PNG signature.
    with pytest.raises(InvalidFileError):
        verify_image(b"<script>alert(1)</script>", {"png"})


def test_verify_rejects_truncated_png():
    data = make_image("PNG", (300, 300))
    with pytest.raises(InvalidFileError):
        verify_image(data[:40], {"png"})


def test_verify_rejects_disallowed_format():
    with pytest.raises(InvalidFileError):
        verify_image(make_image("GIF"), {"png", "jpeg"})


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("../../etc/passwd", "passwd"),
        ("..\\..\\Windows\\win.ini", "win.ini"),
        ("PROJ-123", "PROJ-123"),
        ("결함 화면 1.png", "결함_화면_1.png"),
        ("....", "untitled"),
        ("", "untitled"),
        (None, "untitled"),
        ("a" * 200, "a" * 60),
    ],
)
def test_safe_component(raw, expected):
    assert safe_component(raw) == expected


def test_safe_join_blocks_traversal(tmp_path: Path):
    assert safe_join(tmp_path, "ok").parent == tmp_path.resolve()
    with pytest.raises(InvalidFileError):
        safe_join(tmp_path, "..", "escape")


def test_sha256_known_value():
    assert sha256_hex(b"abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
