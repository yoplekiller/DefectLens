import hashlib
import json
from pathlib import Path

from fastapi.testclient import TestClient

from defectlens.app import create_app
from tests.conftest import GUARD, make_image


def _files(original: bytes, edited: bytes, name="screen.png"):
    return {
        "original": (name, original, "image/png"),
        "edited": ("edited.png", edited, "image/png"),
    }


def test_health_reports_ai_disabled(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["external_ai_enabled"] is False
    assert body["ai_provider"] == "none"


def test_foreign_host_header_is_rejected(settings):
    evil = TestClient(create_app(settings), base_url="http://evil.example")
    assert evil.get("/api/health").status_code == 400


def test_post_without_client_header_is_forbidden(client):
    res = client.post("/api/exports", files=_files(make_image(), make_image()))
    assert res.status_code == 403


def test_export_preserves_original_bytes(client, settings):
    original = make_image("PNG", (1080, 2340))
    edited = make_image("PNG", (1080, 2340), color=(255, 0, 0))
    meta = {
        "ticket": "PROJ-123",
        "note": "가격 정렬 오류",
        "annotations": [{"id": "a1", "kind": "rect", "x": 1, "y": 2, "width": 3, "height": 4}],
    }
    res = client.post(
        "/api/exports", files=_files(original, edited), data={"meta": json.dumps(meta)}, headers=GUARD
    )
    assert res.status_code == 201, res.text
    body = res.json()
    folder = Path(body["directory"])

    assert folder.is_relative_to(settings.data_dir.resolve())
    assert folder.name.endswith("_PROJ-123")
    saved = (folder / body["original_file"]).read_bytes()
    assert saved == original
    assert body["original_sha256"] == hashlib.sha256(original).hexdigest()
    assert body["integrity_verified"] is True
    assert (body["original_width"], body["original_height"]) == (1080, 2340)

    record = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    assert record["ticket"] == "PROJ-123"
    assert record["device"] == {"os": None, "model": None, "os_version": None, "app_version": None}
    annotations = json.loads((folder / "annotations.json").read_text(encoding="utf-8"))
    assert annotations[0]["kind"] == "rect"


def test_two_exports_never_overwrite(client):
    a = client.post("/api/exports", files=_files(make_image(), make_image()), headers=GUARD).json()
    b = client.post("/api/exports", files=_files(make_image(), make_image()), headers=GUARD).json()
    assert a["directory"] != b["directory"]


def test_jpeg_original_keeps_its_format(client):
    res = client.post(
        "/api/exports", files=_files(make_image("JPEG"), make_image(), "photo.jpg"), headers=GUARD
    )
    assert res.status_code == 201
    assert res.json()["original_file"] == "original.jpg"


def test_spoofed_image_is_rejected(client):
    res = client.post(
        "/api/exports", files=_files(b"not really a png", make_image()), headers=GUARD
    )
    assert res.status_code == 415


def test_edited_must_be_png_or_jpeg(client):
    res = client.post(
        "/api/exports", files=_files(make_image(), make_image("GIF")), headers=GUARD
    )
    assert res.status_code == 415


def test_oversized_upload_is_rejected(client):
    big = b"\x89PNG\r\n\x1a\n" + b"0" * (1024 * 1024 + 10)
    res = client.post("/api/exports", files=_files(big, make_image()), headers=GUARD)
    assert res.status_code == 413


def test_invalid_meta_is_rejected(client):
    res = client.post(
        "/api/exports", files=_files(make_image(), make_image()), data={"meta": "{not json"}, headers=GUARD
    )
    assert res.status_code == 422


def test_ticket_path_traversal_is_neutralised(client, settings):
    meta = {"ticket": "../../../outside"}
    res = client.post(
        "/api/exports", files=_files(make_image(), make_image()), data={"meta": json.dumps(meta)}, headers=GUARD
    )
    assert res.status_code == 201
    folder = Path(res.json()["directory"])
    assert folder.parent == (settings.data_dir / "exports").resolve()
    assert ".." not in folder.name


def test_malicious_source_filename_is_not_used_as_path(client, settings):
    res = client.post(
        "/api/exports", files=_files(make_image(), make_image(), "../../evil.png"), headers=GUARD
    )
    assert res.status_code == 201
    folder = Path(res.json()["directory"])
    record = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    assert record["source_name"] == "evil.png"
    assert not (settings.data_dir.parent / "evil.png").exists()
