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


def fetch_frame_png(link: FigmaLink, *, client: httpx.Client, max_bytes: int) -> FigmaImage:
    tok = token()
    if not tok:
        raise SourceError(f"피그마 토큰이 없습니다: {TOKEN_ENV} 환경변수를 설정하세요", 503)
    try:
        r = client.get(
            f"{API}/v1/images/{link.file_key}",
            params={"ids": link.node_id, "format": "png", "scale": SCALE},
            headers={"X-Figma-Token": tok},
        )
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
        image_url = (r.json().get("images") or {}).get(link.node_id)
    except ValueError as e:
        raise SourceError("피그마 응답을 해석할 수 없습니다", 502) from e
    if not image_url:
        raise SourceError("이 프레임을 이미지로 만들 수 없습니다 (빈 프레임이거나 노드가 없음)", 404)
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
    return FigmaImage(data, f"figma-{link.node_id.replace(':', '-')}.png", info.width, info.height)
