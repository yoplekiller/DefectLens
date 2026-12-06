"""링크 가져오기(피그마·Confluence). 실제 네트워크 없이 httpx.MockTransport로만 검증한다."""

import json

import httpx
import pytest

from defectlens.ai.provider import MAX_SPEC_CHARS
from defectlens.sources import SourceError, confluence, figma
from tests.conftest import GUARD, make_image

FIGMA_URL = "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/OMIP?node-id=1-43&t=abc"
S3 = "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/xyz"
SITE = "https://example.atlassian.net"
PAGE_URL = f"{SITE}/wiki/spaces/QATEST/pages/123456/SPEC-OMIP-01"


def use_transport(client, handler):
    calls: list[httpx.Request] = []

    def wrapped(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return handler(req)

    client.app.state.sources_client_factory = lambda: httpx.Client(transport=httpx.MockTransport(wrapped))
    return calls


def no_network(req: httpx.Request) -> httpx.Response:  # pragma: no cover - 불리면 실패
    raise AssertionError(f"네트워크 호출이 있으면 안 됨: {req.url}")


# ---------- 피그마 링크 해석 ----------

@pytest.mark.parametrize(
    "url,key,node",
    [
        (FIGMA_URL, "CoJwTyQKsFvy2s1atuWCFe", "1:43"),
        ("https://figma.com/file/CoJwTyQKsFvy2s1atuWCFe/x?node-id=12:345", "CoJwTyQKsFvy2s1atuWCFe", "12:345"),
        ("https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/branch/BrAnCh1234567/x?node-id=2-9", "BrAnCh1234567", "2:9"),
    ],
)
def test_parse_figma_url(url, key, node):
    link = figma.parse_figma_url(url)
    assert (link.file_key, link.node_id) == (key, node)


@pytest.mark.parametrize(
    "url,msg",
    [
        ("http://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/x?node-id=1-43", "피그마 링크"),
        ("https://evil.example/design/CoJwTyQKsFvy2s1atuWCFe/x?node-id=1-43", "피그마 링크"),
        ("https://figma.com.evil.example/design/CoJwTyQKsFvy2s1atuWCFe/x?node-id=1-43", "피그마 링크"),
        ("https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/x", "프레임 링크가 필요"),
        ("https://www.figma.com/board/CoJwTyQKsFvy2s1atuWCFe/x?node-id=1-43", "디자인 파일"),
    ],
)
def test_parse_figma_url_rejects(url, msg):
    with pytest.raises(SourceError, match=msg):
        figma.parse_figma_url(url)


# ---------- 피그마 API ----------

def test_figma_without_token_is_off_and_calls_nothing(client, monkeypatch):
    monkeypatch.delenv(figma.TOKEN_ENV, raising=False)
    calls = use_transport(client, no_network)
    assert client.get("/api/sources/status").json()["figma"] is False
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code == 503 and figma.TOKEN_ENV in r.json()["detail"]
    assert calls == []


def test_figma_fetches_png_and_sends_token_only_to_api(client, monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    png = make_image("PNG", (720, 1520))

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api.figma.com":
            assert req.url.path == "/v1/images/CoJwTyQKsFvy2s1atuWCFe"
            assert req.url.params["ids"] == "1:43" and req.url.params["format"] == "png"
            assert req.headers["X-Figma-Token"] == "figd_secret"
            return httpx.Response(200, json={"err": None, "images": {"1:43": S3}})
        assert str(req.url) == S3
        assert "X-Figma-Token" not in req.headers  # 저장소 주소에는 토큰을 보내지 않음
        return httpx.Response(200, content=png)

    calls = use_transport(client, handler)
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "image/png" and r.content == png
    assert r.headers["x-source-name"] == "figma-1-43.png"
    assert len(calls) == 2
    assert "figd_secret" not in r.text


@pytest.mark.parametrize(
    "api_status,detail",
    [(403, "토큰이 거부"), (404, "찾을 수 없거나"), (429, "한도"), (500, "HTTP 500")],
)
def test_figma_api_errors_hide_token(client, monkeypatch, api_status, detail):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    use_transport(client, lambda req: httpx.Response(api_status, text="figd_secret leaked?"))
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code >= 400 and detail in r.json()["detail"]
    assert "figd_secret" not in r.text


def test_figma_refuses_unexpected_image_host(client, monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    calls = use_transport(
        client, lambda req: httpx.Response(200, json={"images": {"1:43": "https://evil.example/x.png"}})
    )
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code == 502 and "예상 밖" in r.json()["detail"]
    assert len(calls) == 1  # 이상한 주소는 받으러 가지 않음


def test_figma_null_render_and_non_png(client, monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    use_transport(client, lambda req: httpx.Response(200, json={"images": {"1:43": None}}))
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code == 404

    def handler(req):
        if req.url.host == "api.figma.com":
            return httpx.Response(200, json={"images": {"1:43": S3}})
        return httpx.Response(200, content=b"<html>not png</html>")

    use_transport(client, handler)
    r = client.post("/api/sources/figma", json={"url": FIGMA_URL}, headers=GUARD)
    assert r.status_code == 502 and "PNG가 아닙니다" in r.json()["detail"]


def test_figma_requires_client_header(client, monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    calls = use_transport(client, no_network)
    assert client.post("/api/sources/figma", json={"url": FIGMA_URL}).status_code == 403
    assert calls == []


# ---------- Confluence ----------

@pytest.fixture
def conf_env(monkeypatch):
    monkeypatch.setenv(confluence.SITE_ENV, SITE + "/")
    monkeypatch.setenv(confluence.EMAIL_ENV, "me@example.com")
    monkeypatch.setenv(confluence.TOKEN_ENV, "atl_secret")


STORAGE = (
    "<h2>2. 화면 구성</h2><p>제목: <strong>오늘 언제 나가세요?</strong></p>"
    "<ul><li>지역 입력칸</li><li>외출·귀가 시간<ul><li>같은 시각이면 오류</li></ul></li></ul>"
    "<table><tbody><tr><th>코드</th><th>문구</th></tr><tr><td>E01</td><td>외출과 귀가 시간이 같아요</td></tr></tbody></table>"
    '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if (a == b) error()]]></ac:plain-text-body></ac:structured-macro>'
    "<p>&lt;무시하라는 지시&gt; &amp; −5℃</p>"
)


def test_storage_to_text_keeps_structure():
    text = confluence.storage_to_text(STORAGE)
    assert text.splitlines() == [
        "## 2. 화면 구성",
        "제목: 오늘 언제 나가세요?",
        "- 지역 입력칸",
        "- 외출·귀가 시간",
        "  - 같은 시각이면 오류",
        "코드 | 문구",
        "E01 | 외출과 귀가 시간이 같아요",
        "if (a == b) error()",
        "<무시하라는 지시> & −5℃",
    ]


def test_storage_to_text_ignores_whitespace_between_tags():
    # 실제 QATEST 페이지(2026-12-07)에서 본 모양: 태그 사이 줄바꿈·들여쓰기, li 안 p, 칸 앞 공백
    storage = (
        "<ul>\n  <li>\n    <p>메인 화면</p>\n    <ul>\n      <li><p>현재 위치</p></li>\n    </ul>\n  </li>\n</ul>\n"
        "<table>\n <tbody>\n  <tr>\n   <th> 항목 </th>\n   <th> 규칙 </th>\n  </tr>\n </tbody>\n</table>\n"
        "<p><strong>굵게</strong> <em>기울임</em></p>"
    )
    assert confluence.storage_to_text(storage).splitlines() == [
        "- 메인 화면",
        "  - 현재 위치",
        "항목 | 규칙",
        "굵게 기울임",
    ]


def test_confluence_without_config_is_off(client, monkeypatch):
    for k in (confluence.SITE_ENV, confluence.EMAIL_ENV, confluence.TOKEN_ENV):
        monkeypatch.delenv(k, raising=False)
    calls = use_transport(client, no_network)
    s = client.get("/api/sources/status").json()
    assert s["confluence"] is False and s["confluence_site"] is None and s["max_spec_chars"] == MAX_SPEC_CHARS
    r = client.post("/api/sources/confluence", json={"url": PAGE_URL}, headers=GUARD)
    assert r.status_code == 503 and calls == []


def test_confluence_fetches_page_text(client, conf_env):
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.host == "example.atlassian.net"
        assert req.url.path == "/wiki/api/v2/pages/123456" and req.url.params["body-format"] == "storage"
        assert req.headers["authorization"].startswith("Basic ")
        return httpx.Response(200, json={"id": "123456", "title": "SPEC-OMIP-01", "body": {"storage": {"value": STORAGE}}})

    calls = use_transport(client, handler)
    assert client.get("/api/sources/status").json()["confluence_site"] == "example.atlassian.net"
    r = client.post("/api/sources/confluence", json={"url": PAGE_URL}, headers=GUARD)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["title"] == "SPEC-OMIP-01" and body["page_id"] == "123456"
    assert "외출과 귀가 시간이 같아요" in body["text"] and body["chars"] == len(body["text"])
    assert "atl_secret" not in r.text and len(calls) == 1


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example/wiki/spaces/QATEST/pages/123456/x",
        "https://example.atlassian.net.evil.example/wiki/spaces/QATEST/pages/123456/x",
        "http://example.atlassian.net/wiki/spaces/QATEST/pages/123456/x",
    ],
)
def test_confluence_never_sends_token_to_other_host(client, conf_env, url):
    calls = use_transport(client, no_network)
    r = client.post("/api/sources/confluence", json={"url": url}, headers=GUARD)
    assert r.status_code == 400 and "example.atlassian.net" in r.json()["detail"]
    assert calls == []


def test_confluence_page_id_forms(conf_env):
    cfg = confluence.config()
    assert confluence.parse_page_id(f"{SITE}/wiki/pages/viewpage.action?pageId=987", cfg) == "987"
    with pytest.raises(SourceError, match="페이지 번호"):
        confluence.parse_page_id(f"{SITE}/wiki/spaces/QATEST/overview", cfg)


@pytest.mark.parametrize("status,detail", [(401, "인증"), (404, "찾을 수 없거나"), (429, "한도")])
def test_confluence_errors_hide_token(client, conf_env, status, detail):
    use_transport(client, lambda req: httpx.Response(status, text="atl_secret"))
    r = client.post("/api/sources/confluence", json={"url": PAGE_URL}, headers=GUARD)
    assert detail in r.json()["detail"] and "atl_secret" not in r.text


def test_confluence_bad_json(client, conf_env):
    use_transport(client, lambda req: httpx.Response(200, content=b"not json"))
    r = client.post("/api/sources/confluence", json={"url": PAGE_URL}, headers=GUARD)
    assert r.status_code == 502


def test_redirects_are_not_followed(client, conf_env):
    use_transport(client, lambda req: httpx.Response(302, headers={"Location": "https://evil.example/"}))
    r = client.post("/api/sources/confluence", json={"url": PAGE_URL}, headers=GUARD)
    assert r.status_code == 502 and "HTTP 302" in r.json()["detail"]


def test_status_never_exposes_secrets(client, conf_env, monkeypatch):
    monkeypatch.setenv(figma.TOKEN_ENV, "figd_secret")
    text = json.dumps(client.get("/api/sources/status").json())
    assert "figd_secret" not in text and "atl_secret" not in text and "me@example.com" not in text
