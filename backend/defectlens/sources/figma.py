"""피그마 프레임 링크 → PNG 바이트.

피그마 REST API `GET /v1/images/:file_key?ids=:node_id` 로 렌더 URL을 받고, 그 URL에서 PNG를 내려받는다.
토큰: 환경변수 DEFECTLENS_FIGMA_TOKEN (피그마 설정 → Security → Personal access tokens, 'File content: read' 권한).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

import httpx

from defectlens.security.files import InvalidFileError, verify_image
from defectlens.sources import SourceError

API = "https://api.figma.com"
TOKEN_ENV = "DEFECTLENS_FIGMA_TOKEN"
SCALE = 2  # 모바일 프레임(360pt) → 720px. 실제 캡쳐(보통 1080px 안팎)와 비슷한 해상도
_KEY = re.compile(r"^[0-9A-Za-z]{10,128}$")
_NODE = re.compile(r"^\d+[:-]\d+$")
# 렌더 결과는 피그마가 S3 주소로 준다. 그 외 호스트에서는 받지 않는다.
_IMAGE_HOST_SUFFIXES = (".amazonaws.com", ".figma.com")


@dataclass(frozen=True)
class FigmaLink:
    file_key: str
    node_id: str  # "1:43" 형식


@dataclass(frozen=True)
class FigmaImage:
    data: bytes
    name: str
    width: int
    height: int


def token() -> str | None:
    return os.environ.get(TOKEN_ENV) or None


def parse_figma_url(url: str) -> FigmaLink:
    u = urlparse((url or "").strip())
    if u.scheme != "https" or u.hostname not in ("figma.com", "www.figma.com"):
        raise SourceError("피그마 링크(https://www.figma.com/...)가 아닙니다")
    parts = [p for p in u.path.split("/") if p]
    if len(parts) < 2 or parts[0] not in ("design", "file", "proto"):
        raise SourceError("피그마 디자인 파일 링크가 아닙니다 (/design/... 형식)")
    key = parts[1]
    if len(parts) >= 4 and parts[2] == "branch":
        key = parts[3]
    if not _KEY.match(key):
        raise SourceError("피그마 파일 키를 읽을 수 없습니다")
    node = (parse_qs(u.query).get("node-id") or [""])[0]
    if not _NODE.match(node):
        raise SourceError("프레임 링크가 필요합니다: 피그마에서 화면(프레임)을 우클릭 → 'Copy link to selection'으로 복사하세요")
    return FigmaLink(key, node.replace("-", ":"))


def parse_figma_file_url(url: str) -> tuple[str, str | None]:
    """프로젝트용 링크: 파일·페이지·섹션·프레임 어느 링크든 받는다. (파일 키, node-id 또는 None)"""
    u = urlparse((url or "").strip())
    if u.scheme != "https" or u.hostname not in ("figma.com", "www.figma.com"):
        raise SourceError("피그마 링크(https://www.figma.com/...)가 아닙니다")
    parts = [p for p in u.path.split("/") if p]
    if len(parts) < 2 or parts[0] not in ("design", "file", "proto"):
        raise SourceError("피그마 디자인 파일 링크가 아닙니다 (/design/... 형식)")
    key = parts[3] if len(parts) >= 4 and parts[2] == "branch" else parts[1]
    if not _KEY.match(key):
        raise SourceError("피그마 파일 키를 읽을 수 없습니다")
    node = (parse_qs(u.query).get("node-id") or [""])[0]
    if node and not _NODE.match(node):
        raise SourceError("피그마 링크의 node-id를 읽을 수 없습니다")
    return key, (node.replace("-", ":") if node else None)


def _require_token() -> str:
    tok = token()
    if not tok:
        raise SourceError(f"피그마 토큰이 없습니다: {TOKEN_ENV} 환경변수를 설정하세요", 503)
    return tok


def _api_get(client: httpx.Client, path: str, params: dict) -> dict:
    try:
        r = client.get(f"{API}{path}", params=params, headers={"X-Figma-Token": _require_token()})
    except httpx.HTTPError as e:
        raise SourceError(f"피그마에 연결하지 못했습니다 ({type(e).__name__})", 502) from e
    if r.status_code in (401, 403):
        raise SourceError("피그마 토큰이 거부되었습니다 (만료·권한 확인)", 502)
    if r.status_code == 404:
        raise SourceError("피그마 파일을 찾을 수 없거나 이 토큰으로 볼 수 없습니다", 404)
    if r.status_code == 429:
        raise SourceError("피그마 요청 한도에 걸렸습니다. 잠시 후 다시 시도하세요", 429)
    if r.status_code != 200:
        raise SourceError(f"피그마 응답 오류 (HTTP {r.status_code})", 502)
    try:
        data = r.json()
    except ValueError as e:
        raise SourceError("피그마 응답을 해석할 수 없습니다", 502) from e
    if not isinstance(data, dict):
        raise SourceError("피그마 응답을 해석할 수 없습니다", 502)
    return data


def _download_png(client: httpx.Client, image_url: str, max_bytes: int):
    iu = urlparse(image_url)
    if iu.scheme != "https" or not (iu.hostname or "").endswith(_IMAGE_HOST_SUFFIXES):
        raise SourceError("피그마가 예상 밖의 주소를 돌려주어 받지 않았습니다", 502)
    try:
        img = client.get(image_url)  # 토큰 헤더 없이(저장소 주소에는 토큰을 보내지 않음)
    except httpx.HTTPError as e:
        raise SourceError(f"피그마 이미지를 받지 못했습니다 ({type(e).__name__})", 502) from e
    if img.status_code != 200:
        raise SourceError(f"피그마 이미지 다운로드 오류 (HTTP {img.status_code})", 502)
    data = img.content
    if len(data) > max_bytes:
        raise SourceError("피그마 이미지가 너무 큽니다", 413)
    try:
        info = verify_image(data, frozenset({"png"}))
    except InvalidFileError as e:
        raise SourceError("피그마에서 받은 파일이 PNG가 아닙니다", 502) from e
    return data, info


def fetch_frame_png(link: FigmaLink, *, client: httpx.Client, max_bytes: int) -> FigmaImage:
    data_json = _api_get(client, f"/v1/images/{link.file_key}", {"ids": link.node_id, "format": "png", "scale": SCALE})
    image_url = (data_json.get("images") or {}).get(link.node_id)
    if not image_url:
        raise SourceError("이 프레임을 이미지로 만들 수 없습니다 (빈 프레임이거나 노드가 없음)", 404)
    data, info = _download_png(client, image_url, max_bytes)
    return FigmaImage(data, f"figma-{link.node_id.replace(':', '-')}.png", info.width, info.height)


# ---- 프로젝트: 파일 안의 화면(프레임) 목록과 작은 미리보기 ----

MAX_SCREENS = 200
MAX_THUMBS = 60
THUMB_SCALE = 0.25  # 360pt 폭 → 90px. 화면 추천(모양 비교)과 목록 표시에 충분
SCREEN_TYPES = {"FRAME", "COMPONENT", "COMPONENT_SET"}


@dataclass(frozen=True)
class Screen:
    node_id: str
    name: str
    page: str
    width: int | None
    height: int | None


def _collect(node: dict, page: str, out: list[Screen]) -> None:
    """페이지(CANVAS)·섹션(SECTION) 아래의 최상위 프레임만 화면으로 본다. 프레임 안의 자식(버튼 등)은 화면이 아니다."""
    if len(out) >= MAX_SCREENS or not isinstance(node, dict):
        return
    t = node.get("type")
    if t in SCREEN_TYPES and isinstance(node.get("id"), str):
        box = node.get("absoluteBoundingBox") or {}
        w, h = box.get("width"), box.get("height")
        out.append(Screen(node["id"], str(node.get("name") or node["id"])[:120], page,
                          round(w) if isinstance(w, (int, float)) else None,
                          round(h) if isinstance(h, (int, float)) else None))
        return
    if t in ("DOCUMENT", "CANVAS", "SECTION"):
        child_page = str(node.get("name") or "")[:120] if t == "CANVAS" else page
        for c in node.get("children") or []:
            _collect(c, child_page, out)


def list_screens(file_key: str, node_id: str | None, *, client: httpx.Client) -> list[Screen]:
    """node-id가 있으면 그 페이지·섹션·프레임 아래만, 없으면 파일 전체의 화면.
    depth=3: 문서 → 페이지 → (섹션 →) 프레임까지만 받는다(프레임 내부 레이어는 받지 않아 응답이 작다)."""
    out: list[Screen] = []
    if node_id:
        data = _api_get(client, f"/v1/files/{file_key}/nodes", {"ids": node_id, "depth": 2})
        doc = ((data.get("nodes") or {}).get(node_id) or {}).get("document")
        if not isinstance(doc, dict):
            raise SourceError("링크의 노드를 찾을 수 없습니다", 404)
        _collect(doc, str(doc.get("name") or "") if doc.get("type") == "CANVAS" else "", out)
    else:
        data = _api_get(client, f"/v1/files/{file_key}", {"depth": 3})
        _collect(data.get("document") or {}, "", out)
    if not out:
        raise SourceError("이 링크 아래에 화면(프레임)이 없습니다. 화면들이 있는 페이지 링크를 넣으세요", 404)
    return out


def fetch_thumbnails(file_key: str, node_ids: list[str], *, client: httpx.Client, max_bytes: int) -> dict[str, bytes]:
    """화면 미리보기를 한 번의 렌더 요청으로 받는다. 렌더에 실패한 화면은 빠진다(전체 실패로 만들지 않음)."""
    ids = [n for n in node_ids if _NODE.match(n)][:MAX_THUMBS]
    if not ids:
        return {}
    data = _api_get(client, f"/v1/images/{file_key}", {"ids": ",".join(ids), "format": "png", "scale": THUMB_SCALE})
    images = data.get("images") or {}
    out: dict[str, bytes] = {}
    for n in ids:
        url = images.get(n)
        if not url:
            continue
        try:
            out[n], _ = _download_png(client, url, max_bytes)
        except SourceError as e:
            if e.status == 502 and "예상 밖의 주소" in e.message:
                raise  # 이상한 주소는 한 장이라도 전체를 멈춘다
            continue
    return out
