"""프로젝트 저장(피그마·기획서 URL 기억) + 피그마 화면 목록·미리보기. 네트워크는 httpx.MockTransport로만."""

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


def test_several_spec_links_one_per_line(client):
    """12-09: 기획서 링크 여러 개(줄바꿈 구분). 빈 줄·앞뒤 공백은 정리해서 저장"""
    spec2 = SPEC.replace("123456", "654321")
    r = new(client, spec_url=f"  {SPEC}\r\n\n{spec2}  \n")
    assert r.status_code == 201 and r.json()["spec_url"] == f"{SPEC}\n{spec2}"


@pytest.mark.parametrize(
    "spec,msg",
    [
        (f"{SPEC}\nhttp://example.atlassian.net/wiki/x", "https://"),
        (f"{SPEC}\n{SPEC}", "두 번"),
        ("\n".join(f"{SPEC}{i}" for i in range(11)), "10개"),
    ],
)
def test_rejects_bad_spec_lists(client, spec, msg):
    r = new(client, spec_url=spec)
    assert r.status_code == 400 and msg in r.json()["detail"]


def test_duplicate_name_and_unknown_id(client):
    assert new(client).status_code == 201
    assert new(client).status_code == 409
    assert client.delete("/api/projects/0123456789ab", headers=GUARD).status_code == 404
    assert client.post("/api/projects/..%2F..%2Fetc/figma-sync", headers=GUARD).status_code == 404


def test_requires_client_header(client):
    """상태를 바꾸거나 외부 호출을 일으키는 요청은 전용 헤더가 있어야 한다(다른 사이트의 폼·이미지 요청 차단)."""
    assert client.post("/api/projects", json={"name": "a", "figma_url": FILE_URL}).status_code == 403
    pid = new(client).json()["id"]
    assert client.post(f"/api/projects/{pid}/figma-sync").status_code == 403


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


# ---------- 피그마: 화면 찾기 ----------

def box(w, h, x=0):
    return {"absoluteBoundingBox": {"x": x, "y": 0, "width": w, "height": h}}


FILE_JSON = {
    "document": {
        "type": "DOCUMENT",
        "children": [
            {
                "type": "CANVAS", "name": "화면", "children": [
                    {"type": "FRAME", "id": "1:43", "name": "① 메인", **box(360, 808), "children": [
                        {"type": "FRAME", "id": "1:44", "name": "TopBar", **box(360, 56)},
                        {"type": "FRAME", "id": "1:45", "name": "Body", **box(360, 600)},
                    ]},
                    {"type": "SECTION", "id": "5:1", "name": "결과", "children": [
                        {"type": "FRAME", "id": "1:80", "name": "② 추천 결과", **box(360, 1200)},
                    ]},
                    {"type": "TEXT", "id": "9:9", "name": "메모"},  # 화면 아님
                ],
            },
            {"type": "CANVAS", "name": "컴포넌트", "children": [{"type": "COMPONENT", "id": "3:3", "name": "버튼", **box(320, 240)}]},
        ],
    }
}

# 2026-12-08 실제 파일(오늘뭐입지 화면정의서) 구조: 보드 → 제목 띠 + 화면 묶음(옆으로 7개) + 메모
NESTED_JSON = {
    "document": {"type": "DOCUMENT", "children": [{"type": "CANVAS", "name": "화면", "children": [
        {"type": "FRAME", "id": "1:35", "name": "화면 정의", **box(2936, 1788), "children": [
            {"type": "FRAME", "id": "1:36", "name": "Header", **box(727, 76)},
            {"type": "FRAME", "id": "1:39", "name": "Screens", **box(2808, 1073), "children": [
                {"type": "FRAME", "id": f"1:{40 + i}", "name": f"화면{i}", **box(360, 898, x=64 + 408 * i), "children": [
                    {"type": "TEXT", "id": f"2:{i}", "name": "제목"},
                    {"type": "FRAME", "id": f"3:{i}", "name": "입력/기본", **box(360, 760, x=64 + 408 * i)},
                ]} for i in range(7)
            ]},
            {"type": "FRAME", "id": "1:311", "name": "QA 메모", **box(1448, 431)},
        ]},
    ]}]}
}


def test_list_screens_top_level_and_sections(token):
    got = figma.list_screens("CoJwTyQKsFvy2s1atuWCFe", None, client=fake_client(figma_api()))
    assert [(s.node_id, s.name, s.page) for s in got] == [("1:43", "① 메인", "화면"), ("1:80", "② 추천 결과", "화면"), ("3:3", "버튼", "컴포넌트")]


def test_screen_with_side_by_side_small_parts_is_one_screen(token):
    doc = {"document": {"type": "DOCUMENT", "children": [{"type": "CANVAS", "name": "p", "children": [
        {"type": "FRAME", "id": "1:1", "name": "결과", **box(360, 900), "children": [
            {"type": "FRAME", "id": "1:2", "name": "Body", **box(358, 840), "children": [
                {"type": "FRAME", "id": f"1:{10 + i}", "name": "T", **box(88, 65, x=96 * i)} for i in range(3)
            ]},
        ]},
    ]}]}}
    got = figma.list_screens("CoJwTyQKsFvy2s1atuWCFe", None, client=fake_client(figma_api(doc)))
    assert [s.name for s in got] == ["결과"]


def test_list_screens_finds_screens_inside_boards(token):
    got = figma.list_screens("CoJwTyQKsFvy2s1atuWCFe", None, client=fake_client(figma_api(NESTED_JSON)))
    names = [s.name for s in got]
    assert names[:7] == [f"화면{i}" for i in range(7)]  # 보드 안 묶음까지 내려가 화면 7개
    # 제목·설명 + 휴대폰 화면을 감싼 프레임 → 안쪽 휴대폰 화면(3:i)을 저장, 이름은 바깥 것 (12-09 실제 파일에서 발견)
    assert [(s.node_id, s.height) for s in got[:2]] == [("3:0", 760), ("3:1", 760)]
    assert "Header" not in names  # 낮은 제목 띠는 화면 아님
    assert "입력/기본" not in names  # 화면 안의 프레임까지는 내려가지 않음
    assert names[7:] == ["QA 메모"]  # 알려진 한계: 큰 메모 프레임은 화면으로 잡힘


def fake_client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def figma_api(file_json=FILE_JSON, images=None, status=200, headers=None):
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api.figma.com":
            assert req.headers["X-Figma-Token"] == "figd_test"
            if status != 200:
                return httpx.Response(status, headers=headers or {})
            if req.url.path.endswith("/nodes"):
                node = req.url.params["ids"]
                page = file_json["document"]["children"][0]
                return httpx.Response(200, json={"nodes": {node: {"document": page}}})
            if req.url.path.startswith("/v1/images/"):
                ids = req.url.params["ids"].split(",")
                return httpx.Response(200, json={"images": images if images is not None else {i: f"{S3}/{i}.png" for i in ids}})
            assert req.url.params["depth"] == str(figma.TREE_DEPTH)
            return httpx.Response(200, json=file_json)
        assert "X-Figma-Token" not in req.headers  # 저장소 주소에는 토큰을 안 보냄
        return httpx.Response(200, content=make_image(size=(90, 202)))
    return handler


@pytest.fixture
def token(monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_test")


# ---------- 피그마 불러오기 → 프로젝트 시안으로 저장 ----------

def test_sync_saves_all_screens_with_two_calls(client, token):
    calls = use_transport(client, figma_api())
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD)
    assert r.status_code == 200
    body = r.json()
    assert [d["name"] for d in body["designs"]] == ["① 메인", "② 추천 결과", "버튼"]  # 파일 안 순서 그대로
    assert body["meta"]["source"] == "figma" and body["skipped"] == 0
    api = [c for c in calls if c.url.host == "api.figma.com"]
    assert len(api) == 2  # 파일 구조 1 + 렌더 1 (화면 30개까지)
    assert api[1].url.params["ids"] == "1:43,1:80,3:3"
    # 저장됐으므로 이후 읽기는 피그마를 부르지 않는다
    n = len(calls)
    listed = client.get(f"/api/projects/{pid}/designs", headers=GUARD).json()
    assert len(listed["designs"]) == 3 and listed["meta"]["source"] == "figma"
    assert client.get(f"/api/projects/{pid}/designs/001", headers=GUARD).status_code == 200
    assert len(calls) == n


def test_sync_from_page_link(client, token):
    use_transport(client, figma_api())
    pid = new(client, figma_url=PAGE_URL).json()["id"]
    names = [d["name"] for d in client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD).json()["designs"]]
    assert names == ["① 메인", "② 추천 결과"]


def test_sync_skips_unrenderable_screen(client, token):
    use_transport(client, figma_api(images={"1:43": f"{S3}/a.png", "1:80": None, "3:3": None}))
    pid = new(client).json()["id"]
    body = client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD).json()
    assert [d["name"] for d in body["designs"]] == ["① 메인"] and body["skipped"] == 2


def test_sync_refuses_unexpected_image_host_and_keeps_old(client, token):
    pid = new(client).json()["id"]
    client.put(f"/api/projects/{pid}/designs", files=[("files", ("old.png", make_image(), "image/png"))], headers=GUARD)
    use_transport(client, figma_api(images={"1:43": "https://evil.example/x.png"}))
    r = client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD)
    assert r.status_code == 502 and "예상 밖의 주소" in r.json()["detail"]
    assert [d["name"] for d in client.get(f"/api/projects/{pid}/designs", headers=GUARD).json()["designs"]] == ["old"]


@pytest.mark.parametrize("retry,text", [("172800", "2.0일 뒤"), ("90", "2분 뒤"), (None, "잠시 후")])
def test_sync_rate_limit_message(client, token, retry, text):
    use_transport(client, figma_api(status=429, headers={"Retry-After": retry} if retry else {}))
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD)
    assert r.status_code == 429 and text in r.json()["detail"]


def test_sync_without_token_calls_nothing(client, monkeypatch):
    monkeypatch.delenv(figma.TOKEN_ENV, raising=False)
    use_transport(client, no_network)
    pid = new(client).json()["id"]
    r = client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD)
    assert r.status_code == 503 and figma.TOKEN_ENV in r.json()["detail"]


def test_sync_needs_figma_link_and_header(client, token):
    use_transport(client, no_network)
    pid = new(client, figma_url="").json()["id"]
    assert client.post(f"/api/projects/{pid}/figma-sync", headers=GUARD).status_code == 400
    assert client.post(f"/api/projects/{pid}/figma-sync").status_code == 403


# ---------- 시안 이미지(토큰 없이 쓰는 기본 방식) ----------

def put_designs(client, pid, files):
    return client.put(f"/api/projects/{pid}/designs", files=[("files", f) for f in files], headers=GUARD)


def test_project_without_links_is_allowed(client):
    r = client.post("/api/projects", json={"name": "PNG만"}, headers=GUARD)
    assert r.status_code == 201


def test_designs_upload_list_get_replace(client, settings, monkeypatch):
    use_transport(client, no_network)  # 외부 호출 없음
    pid = new(client, figma_url="", spec_url="").json()["id"]
    assert client.get(f"/api/projects/{pid}/designs", headers=GUARD).json() == {"designs": [], "meta": {}}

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
    assert files == ["001.jpg", "002.png", "designs.json", "source.json"]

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
