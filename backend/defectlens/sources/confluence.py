"""Confluence 페이지 링크 → 제목 + 본문 텍스트.

Confluence Cloud REST v2 `GET /wiki/api/v2/pages/{id}?body-format=storage` (기본 인증: 이메일 + API 토큰).
환경변수:
- DEFECTLENS_CONFLUENCE_SITE  예) https://example.atlassian.net  — 이 호스트의 링크만 받는다
- DEFECTLENS_CONFLUENCE_EMAIL
- DEFECTLENS_CONFLUENCE_TOKEN (Atlassian 계정 → 보안 → API 토큰)
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlparse

import httpx

from defectlens.sources import SourceError

SITE_ENV = "DEFECTLENS_CONFLUENCE_SITE"
EMAIL_ENV = "DEFECTLENS_CONFLUENCE_EMAIL"
TOKEN_ENV = "DEFECTLENS_CONFLUENCE_TOKEN"
MAX_RESPONSE_BYTES = 5 * 1024 * 1024
_PAGE_PATH = re.compile(r"/pages/(\d+)(?:/|$)")


@dataclass(frozen=True)
class ConfluenceConfig:
    site: str  # https://host (끝 슬래시 없음)
    host: str
    email: str
    token: str


@dataclass(frozen=True)
class ConfluencePage:
    page_id: str
    title: str
    text: str


def config() -> ConfluenceConfig | None:
    site = (os.environ.get(SITE_ENV) or "").strip().rstrip("/")
    email = os.environ.get(EMAIL_ENV) or ""
    tok = os.environ.get(TOKEN_ENV) or ""
    u = urlparse(site)
    if not (site and email and tok) or u.scheme != "https" or not u.hostname:
        return None
    return ConfluenceConfig(f"https://{u.hostname}", u.hostname, email, tok)


def parse_page_id(url: str, cfg: ConfluenceConfig) -> str:
    u = urlparse((url or "").strip())
    if u.scheme != "https" or u.hostname != cfg.host:
        # 다른 호스트로는 토큰을 보내지 않는다
        raise SourceError(f"설정한 Confluence 사이트({cfg.host})의 링크만 가져올 수 있습니다")
    m = _PAGE_PATH.search(u.path)
    if m:
        return m.group(1)
    page_id = (parse_qs(u.query).get("pageId") or [""])[0]
    if page_id.isdigit():
        return page_id
    raise SourceError("Confluence 페이지 링크에서 페이지 번호를 찾을 수 없습니다 (/pages/숫자/ 형식)")


def fetch_page(url: str, *, client: httpx.Client) -> ConfluencePage:
    cfg = config()
    if cfg is None:
        raise SourceError(f"Confluence 설정이 없습니다: {SITE_ENV}·{EMAIL_ENV}·{TOKEN_ENV} 환경변수를 설정하세요", 503)
    page_id = parse_page_id(url, cfg)
    try:
        r = client.get(
            f"{cfg.site}/wiki/api/v2/pages/{page_id}",
            params={"body-format": "storage"},
            auth=(cfg.email, cfg.token),
            headers={"Accept": "application/json"},
        )
    except httpx.HTTPError as e:
        raise SourceError(f"Confluence에 연결하지 못했습니다 ({type(e).__name__})", 502) from e
    if r.status_code in (401, 403):
        raise SourceError("Confluence 인증이 거부되었습니다 (이메일·토큰·권한 확인)", 502)
    if r.status_code == 404:
        raise SourceError("Confluence 페이지를 찾을 수 없거나 볼 권한이 없습니다", 404)
    if r.status_code == 429:
        raise SourceError("Confluence 요청 한도에 걸렸습니다. 잠시 후 다시 시도하세요", 429)
    if r.status_code != 200:
        raise SourceError(f"Confluence 응답 오류 (HTTP {r.status_code})", 502)
    if len(r.content) > MAX_RESPONSE_BYTES:
        raise SourceError("Confluence 페이지가 너무 큽니다", 413)
    try:
        body = r.json()
        title = str(body.get("title") or "")
        storage = str(((body.get("body") or {}).get("storage") or {}).get("value") or "")
    except (ValueError, AttributeError) as e:
        raise SourceError("Confluence 응답을 해석할 수 없습니다", 502) from e
    return ConfluencePage(page_id, title, storage_to_text(storage))


_BLOCK = {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "blockquote", "pre", "ul", "ol"}
_SKIP = {"style", "script"}


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.list_depth = 0
        self.skip = 0
        self.cell_index: list[int] = []

    def _trim(self) -> None:
        """줄·칸 끝 공백 제거 (목록·제목 머리 "- ", "# "는 그대로)"""
        while self.out and self.out[-1].strip(" ") == "" and not self.out[-1].endswith("\n"):
            self.out.pop()
        if self.out and not self.out[-1].endswith(("\n", "- ", "# ")):
            self.out[-1] = self.out[-1].rstrip(" ")

    def _nl(self) -> None:
        self._trim()
        # 목록 항목 머리("- ") 바로 뒤의 블록(<li><p>…)은 같은 줄에 이어 쓴다
        if self.out and not self.out[-1].endswith(("\n", "- ")):
            self.out.append("\n")

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in _SKIP:
            self.skip += 1
        elif tag in ("ul", "ol"):
            self.list_depth += 1
            self._nl()
        elif tag == "li":
            self._nl()
            self.out.append("  " * max(self.list_depth - 1, 0) + "- ")
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._nl()
            self.out.append("#" * int(tag[1]) + " ")
        elif tag == "tr":
            self._nl()
            self.cell_index.append(0)
        elif tag in ("td", "th"):
            if self.cell_index:
                if self.cell_index[-1] > 0:
                    self._trim()
                    self.out.append(" | ")
                self.cell_index[-1] += 1
        elif tag == "br":
            self.out.append("\n")
        elif tag in _BLOCK:
            self._nl()

    def handle_endtag(self, tag: str) -> None:
        if tag in _SKIP:
            self.skip = max(self.skip - 1, 0)
        elif tag in ("ul", "ol"):
            self.list_depth = max(self.list_depth - 1, 0)
            self._nl()
        elif tag == "tr":
            if self.cell_index:
                self.cell_index.pop()
            self._nl()
        elif tag in _BLOCK or tag == "li":
            self._nl()

    def handle_data(self, data: str) -> None:
        if self.skip:
            return
        text = re.sub(r"\s+", " ", data)
        # 태그 사이 줄바꿈·들여쓰기(공백뿐인 조각)는 줄 시작·칸 시작에서는 버린다 → 빈 줄·앞 공백 방지
        if not text.strip() and (not self.out or self.out[-1].endswith(("\n", "- ", " | ", "# "))):
            return
        if self.out and self.out[-1].endswith(("\n", "- ", " | ", "# ")):
            text = text.lstrip()
        self.out.append(text)

    def unknown_decl(self, data: str) -> None:
        # 코드 블록 매크로의 <![CDATA[...]]> 내용
        if data.startswith("CDATA["):
            self._nl()
            self.out.append(data[len("CDATA[") :])
            self._nl()


def storage_to_text(storage: str) -> str:
    """Confluence storage(XHTML) → 줄 구조를 살린 평문. 매크로 태그(ac:*)는 이름 없이 내용만 남긴다."""
    p = _TextExtractor()
    p.feed(storage)
    p.close()
    lines = [ln.rstrip() for ln in "".join(p.out).splitlines()]
    text = "\n".join(ln if ln.strip() else "" for ln in lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip()
