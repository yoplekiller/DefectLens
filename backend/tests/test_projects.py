"""프로젝트 저장(피그마·기획서 URL 기억) + 피그마 화면 목록·미리보기. 네트워크는 httpx.MockTransport로만."""

import base64
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from defectlens.app import create_app
from defectlens.sources import figma
from tests.conftest import GUARD, make_image
from tests.test_sources import S3, no_network, use_transport

FILE_URL = "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/OMIP"
PAGE_URL = "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/OMIP?node-id=0-1"
SPEC = "https://example.atlassian.net/wiki/spaces/QATEST/pages/123456/SPEC"


def new(client, **kw):
    body = {"name": "오늘뭐입지", "figma_url": FILE_URL, "spec_url": SPEC, **kw}
    return client.post("/api/projects", json=body, headers=GUARD)


# ---------- 저장 ----------

def test_create_list_update_delete(client):
    r = new(client)
    assert r.status_code == 201
    p = r.json()
    assert p["skip_confirm"] is False and len(p["id"]) == 12
    assert [x["name"] for x in client.get("/api/projects", headers=GUARD).json()["projects"]] == ["오늘뭐입지"]

    r = client.put(f"/api/projects/{p['id']}", json={"name": "오늘뭐입지 v2", "figma_url": FILE_URL, "skip_confirm": True}, headers=GUARD)
    assert r.status_code == 200
    assert r.json()["spec_url"] == "" and r.json()["skip_confirm"] is True

    assert client.delete(f"/api/projects/{p['id']}", headers=GUARD).status_code == 204
    assert client.get("/api/projects", headers=GUARD).json()["projects"] == []


def test_projects_survive_restart(client, settings):
    new(client)
    again = TestClient(create_app(settings), base_url="http://127.0.0.1")
    assert [x["name"] for x in again.get("/api/projects", headers=GUARD).json()["projects"]] == ["오늘뭐입지"]
    # 토큰 같은 비밀값은 파일에 없다(저장 필드는 이름·링크·설정뿐)
    saved = json.loads((settings.data_dir / "projects.json").read_text(encoding="utf-8"))
    assert set(saved[0]) == {"id", "name", "figma_url", "spec_url", "skip_confirm", "created_at", "updated_at"}


@pytest.mark.parametrize(
    "body,msg",
    [
        ({"name": "", "figma_url": FILE_URL}, "이름"),
        ({"name": "x" * 41, "figma_url": FILE_URL}, "40자"),
        ({"name": "a", "figma_url": "https://evil.example/design/CoJwTyQKsFvy2s1atuWCFe/x"}, "피그마 링크"),
        ({"name": "a", "spec_url": "http://example.atlassian.net/wiki/x"}, "https://"),
        ({"name": "a", "figma_url": "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/x?node-id=abc"}, "node-id"),
    ],
)
def test_rejects_bad_input(client, body, msg):
    r = client.post("/api/projects", json=body, headers=GUARD)
    assert r.status_code == 400 and msg in r.json()["detail"]
    assert client.get("/api/projects", headers=GUARD).json()["projects"] == []


def test_duplicate_name_and_unknown_id(client):
    assert new(client).status_code == 201
    assert new(client).status_code == 409
    assert client.delete("/api/projects/0123456789ab", headers=GUARD).status_code == 404
    assert client.post("/api/projects/..%2F..%2Fetc/screens", headers=GUARD).status_code == 404


def test_requires_client_header(client):
    """상태를 바꾸거나 외부 호출을 일으키는 요청은 전용 헤더가 있어야 한다(다른 사이트의 폼·이미지 요청 차단)."""
    assert client.post("/api/projects", json={"name": "a", "figma_url": FILE_URL}).status_code == 403
    pid = new(client).json()["id"]
    assert client.post(f"/api/projects/{pid}/screens").status_code == 403
    assert client.get(f"/api/projects/{pid}/screens", headers=GUARD).status_code == 405


@pytest.mark.parametrize(
    "url,key,node",
    [
        (FILE_URL, "CoJwTyQKsFvy2s1atuWCFe", None),
        (PAGE_URL, "CoJwTyQKsFvy2s1atuWCFe", "0:1"),
        ("https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/branch/BrAnCh1234567/x", "BrAnCh1234567", None),
    ],
)
def test_parse_file_url(url, key, node):
    assert figma.parse_figma_file_url(url) == (key, node)


# ---------- 피그마 화면 목록 ----------

FILE_JSON = {
    "document": {
        "type": "DOCUMENT",
        "children": [
            {
                "type": "CANVAS", "name": "화면", "children": [
                    {"type": "FRAME", "id": "1:43", "name": "① 메인", "absoluteBoundingBox": {"width": 360, "height": 808}},
                    {"type": "SECTION", "id": "5:1", "name": "결과", "children": [
                        {"type": "FRAME", "id": "1:80", "name": "② 추천 결과", "absoluteBoundingBox": {"width": 360, "height": 1200}},
                    ]},
                    {"type": "TEXT", "id": "9:9", "name": "메모"},  # 화면 아님
                ],
            },
            {"type": "CANVAS", "name": "컴포넌트", "children": [{"type": "COMPONENT", "id": "3:3", "name": "버튼"}]},
        ],
    }
}


def figma_api(file_json=FILE_JSON, images=None):
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api.figma.com":
            assert req.headers["X-Figma-Token"] == "figd_test"
            if req.url.path.endswith("/nodes"):
                node = req.url.params["ids"]
                page = file_json["document"]["children"][0]
                return httpx.Response(200, json={"nodes": {node: {"document": page}}})
            if req.url.path.startswith("/v1/images/"):
                ids = req.url.params["ids"].split(",")
                return httpx.Response(200, json={"images": images if images is not None else {i: f"{S3}/{i}.png" for i in ids}})
            assert req.url.params["depth"] == "3"
            return httpx.Response(200, json=file_json)
        assert "X-Figma-Token" not in req.headers  # 저장소 주소에는 토큰을 안 보냄
        return httpx.Response(200, content=make_image(size=(90, 202)))
    return handler


@pytest.fixture
def token(monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_test")


def test_screens_whole_file(client, token):
    calls = use_transport(client, figma_api())
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/screens", headers=GUARD)
    assert r.status_code == 200
    got = [(s["node_id"], s["name"], s["page"], s["width"]) for s in r.json()["screens"]]
    assert got == [("1:43", "① 메인", "화면", 360), ("1:80", "② 추천 결과", "화면", 360), ("3:3", "버튼", "컴포넌트", None)]
    assert len(calls) == 1


def test_screens_from_page_link(client, token):
    use_transport(client, figma_api())
    pid = new(client, figma_url=PAGE_URL).json()["id"]
    names = [s["name"] for s in client.post(f"/api/projects/{pid}/screens", headers=GUARD).json()["screens"]]
    assert names == ["① 메인", "② 추천 결과"]


def test_screens_empty_file_is_clear_error(client, token):
    use_transport(client, figma_api(file_json={"document": {"type": "DOCUMENT", "children": [{"type": "CANVAS", "children": []}]}}))
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/screens", headers=GUARD)
    assert r.status_code == 404 and "화면(프레임)이 없습니다" in r.json()["detail"]


def test_screens_without_token_calls_nothing(client, monkeypatch):
    monkeypatch.delenv(figma.TOKEN_ENV, raising=False)
    use_transport(client, no_network)
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/screens", headers=GUARD)
    assert r.status_code == 503 and figma.TOKEN_ENV in r.json()["detail"]


def test_spec_only_project_has_no_screens(client, monkeypatch):
    use_transport(client, no_network)
    pid = new(client, figma_url="").json()["id"]
    assert client.post(f"/api/projects/{pid}/screens", headers=GUARD).json() == {"screens": []}


# ---------- 미리보기·원본 크기 시안 ----------

def test_thumbnails_batch_and_skip_failed(client, token):
    calls = use_transport(client, figma_api(images={"1:43": f"{S3}/a.png", "1:80": None}))
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/thumbnails", json={"node_ids": ["1:43", "1:80", "bad id"]}, headers=GUARD)
    assert r.status_code == 200
    thumbs = r.json()["thumbnails"]
    assert list(thumbs) == ["1:43"]  # 렌더 실패한 1:80은 빠지고, 형식이 틀린 id는 요청하지 않음
    assert base64.b64decode(thumbs["1:43"])[:8] == b"\x89PNG\r\n\x1a\n"
    render = [c for c in calls if c.url.host == "api.figma.com"]
    assert len(render) == 1 and render[0].url.params["ids"] == "1:43,1:80" and render[0].url.params["scale"] == "0.25"


def test_thumbnails_refuse_unexpected_host(client, token):
    use_transport(client, figma_api(images={"1:43": "https://evil.example/x.png"}))
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/thumbnails", json={"node_ids": ["1:43"]}, headers=GUARD)
    assert r.status_code == 502 and "예상 밖의 주소" in r.json()["detail"]


def test_screen_image_full_size(client, token):
    calls = use_transport(client, figma_api())
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/screens/1-43/image", headers=GUARD)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["X-Source-Name"] == "figma-1-43.png"
    assert calls[0].url.params["ids"] == "1:43" and calls[0].url.params["scale"] == str(figma.SCALE)
    assert client.post(f"/api/projects/{pid}/screens/xx/image", headers=GUARD).status_code == 400


# ---------- 시안 이미지(토큰 없이 쓰는 기본 방식) ----------

def put_designs(client, pid, files):
    return client.put(f"/api/projects/{pid}/designs", files=[("files", f) for f in files], headers=GUARD)


def test_project_without_links_is_allowed(client):
    r = client.post("/api/projects", json={"name": "PNG만"}, headers=GUARD)
    assert r.status_code == 201


def test_designs_upload_list_get_replace(client, settings, monkeypatch):
    use_transport(client, no_network)  # 외부 호출 없음
    pid = new(client, figma_url="", spec_url="").json()["id"]
    assert client.get(f"/api/projects/{pid}/designs", headers=GUARD).json() == {"designs": []}

    r = put_designs(client, pid, [
        ("② 추천 결과@2x.png", make_image(size=(72, 160)), "image/png"),
        ("화면/① 메인 화면.jpg", make_image("JPEG", size=(36, 80)), "image/jpeg"),
    ])
    assert r.status_code == 200
    got = r.json()["designs"]
    assert [(d["id"], d["name"], d["width"]) for d in got] == [("001", "① 메인 화면", 36), ("002", "② 추천 결과", 72)]

    img = client.get(f"/api/projects/{pid}/designs/001", headers=GUARD)
    assert img.status_code == 200 and img.headers["content-type"] == "image/jpeg"
    # 저장 경로에는 사용자 파일 이름이 쓰이지 않는다
    files = sorted(p.name for p in (settings.data_dir / "projects" / pid / "designs").iterdir())
    assert files == ["001.jpg", "002.png", "designs.json"]

    # 다시 넣기 = 통째로 교체
    put_designs(client, pid, [("새 화면.png", make_image(), "image/png")])
    assert [d["name"] for d in client.get(f"/api/projects/{pid}/designs", headers=GUARD).json()["designs"]] == ["새 화면"]
    assert client.get(f"/api/projects/{pid}/designs/002", headers=GUARD).status_code == 404


def test_designs_reject_non_image_and_keep_old(client):
    pid = new(client).json()["id"]
    put_designs(client, pid, [("a.png", make_image(), "image/png")])
    r = put_designs(client, pid, [("ok.png", make_image(), "image/png"), ("evil.png", b"<script>", "image/png")])
    assert r.status_code == 415 and "evil" in r.json()["detail"]
    assert [d["name"] for d in client.get(f"/api/projects/{pid}/designs", headers=GUARD).json()["designs"]] == ["a"]


def test_designs_limits_and_paths(client):
    pid = new(client).json()["id"]
    assert put_designs(client, pid, [("big.png", b"0" * (1024 * 1024 + 10), "image/png")]).status_code == 413
    assert client.get(f"/api/projects/{pid}/designs/..%2F..%2Fprojects.json", headers=GUARD).status_code == 404
    assert client.get(f"/api/projects/{pid}/designs/abc", headers=GUARD).status_code == 404
    assert client.put(f"/api/projects/{pid}/designs", files=[("files", ("a.png", make_image(), "image/png"))]).status_code == 403


def test_delete_project_removes_designs(client, settings):
    pid = new(client).json()["id"]
    put_designs(client, pid, [("a.png", make_image(), "image/png")])
    assert (settings.data_dir / "projects" / pid).is_dir()
    client.delete(f"/api/projects/{pid}", headers=GUARD)
    assert not (settings.data_dir / "projects" / pid).exists()
    assert client.get(f"/api/projects/{pid}/designs", headers=GUARD).status_code == 404
