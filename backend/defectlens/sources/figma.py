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


def _retry_text(value: str | None) -> str:
    """Retry-After(초) → '약 N시간 뒤 다시 시도하세요'. 무료 요금제는 며칠 단위가 올 수 있다(2026-12 포럼 사례)."""
    try:
        sec = int(value or "")
    except ValueError:
        return " 잠시 후 다시 시도하세요"
    if sec >= 86400:
        return f" 약 {round(sec / 86400, 1)}일 뒤 다시 시도할 수 있습니다 (요금제 한도)"
    if sec >= 3600:
        return f" 약 {round(sec / 3600, 1)}시간 뒤 다시 시도할 수 있습니다"
    return f" 약 {max(1, round(sec / 60))}분 뒤 다시 시도하세요"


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
        raise SourceError(f"피그마 요청 한도에 걸렸습니다.{_retry_text(r.headers.get('Retry-After'))}", 429)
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


# ---- 프로젝트: 파일 안의 화면(프레임) 찾기 + 한 번에 받아 오기 ----
# 호출 수를 최소로: 불러오기 1번 = 파일 구조 1번 + 이미지 렌더 ceil(화면 수/RENDER_BATCH)번.
# 받은 이미지는 프로젝트 폴더에 저장하고(분석은 저장본으로, 피그마 호출 0), 시안이 바뀌었을 때만 다시 불러온다.

MAX_SCREENS = 60
RENDER_BATCH = 30
TREE_DEPTH = 6  # 문서 → 페이지 → 보드 → 묶음 → 화면 → (화면 안 첫 층) : 화면이 보드 안에 묶인 파일도 찾기 위해
SCREEN_TYPES = {"FRAME", "COMPONENT", "COMPONENT_SET"}
CONTAINER_TYPES = {"FRAME", "SECTION", "GROUP"}
MIN_SIDE = 200  # 이보다 낮은(또는 좁은) 프레임은 화면이 아니라 제목·메모 띠로 본다


@dataclass(frozen=True)
class Screen:
    node_id: str
    name: str
    page: str
    width: int | None
    height: int | None


def _box(node: dict) -> tuple[float, float, float]:
    """(x, 폭, 높이). 값이 없으면 0"""
    b = node.get("absoluteBoundingBox") or {}
    num = lambda v: float(v) if isinstance(v, (int, float)) else 0.0  # noqa: E731
    return num(b.get("x")), num(b.get("width")), num(b.get("height"))


def _screen_sized(node: dict) -> bool:
    _, w, h = _box(node)
    return w >= MIN_SIDE and h >= MIN_SIDE


def _is_board(node: dict, depth: int = 0) -> bool:
    """화면 여러 개를 담은 보드(묶음 프레임)인가.
    - 화면 크기 자식이 2개 이상 **옆으로** 늘어서 있으면(가로 범위 > 가장 넓은 자식 × 1.5) 보드
    - 또는 자식 중에 그런 보드가 있으면(제목 띠 + 화면 묶음 + 메모를 세로로 쌓은 정의서 보드) 보드
    화면 하나는 상단바·본문처럼 세로로 쌓이거나 작은 조각(타임라인 칸 등)이 옆으로 놓여 보드가 아니다.
    2026-12-08: 처음엔 '자식 폭 합'으로 봤다가 상단바+본문(둘 다 전체 폭)을 보드로 오판 → 위치·크기 기준으로 바꿈."""
    kids = [c for c in node.get("children") or [] if isinstance(c, dict) and c.get("type") in CONTAINER_TYPES]
    big = [c for c in kids if _screen_sized(c)]
    if len(big) >= 2:
        xs = [_box(c) for c in big]
        span = max(x + w for x, w, _ in xs) - min(x for x, _, _ in xs)
        if span > 1.5 * max(w for _, w, _ in xs):
            return True
    return depth < 2 and any(_is_board(c, depth + 1) for c in big)


def _unwrap(node: dict) -> dict:
    """제목·설명 글 + 휴대폰 화면 하나를 감싼 '설명 프레임'이면 안쪽 화면을 쓴다(이름은 바깥 것 유지).
    2026-12-09 실제 파일(오늘뭐입지 정의서)에서 바깥 프레임을 저장해 제목·메모 글까지 비교되는 바람에 추천이 틀림 → 추가.
    조건: 자식이 '화면 크기 프레임 1개 + 글(TEXT) 1개 이상'뿐이고, 그 프레임 폭이 바깥의 90% 이상·높이가 60% 이상.
    (상단바·본문 프레임으로 이뤄진 보통 화면은 글 말고 다른 자식이 있어 해당 안 됨)"""
    children = [c for c in node.get("children") or [] if isinstance(c, dict)]
    kids = [c for c in children if c.get("type") in SCREEN_TYPES and _screen_sized(c)]
    others = [c for c in children if c not in kids]
    if len(kids) != 1 or not others or any(c.get("type") != "TEXT" for c in others):
        return node
    _, w, h = _box(node)
    _, cw, ch = _box(kids[0])
    if w and h and cw >= 0.9 * w and ch >= 0.6 * h and isinstance(kids[0].get("id"), str):
        return {**kids[0], "name": node.get("name") or kids[0].get("name")}
    return node


def _collect(node: dict, page: str, out: list[Screen]) -> None:
    if len(out) >= MAX_SCREENS or not isinstance(node, dict):
        return
    t = node.get("type")
    if t in ("DOCUMENT", "CANVAS", "SECTION") or (t in CONTAINER_TYPES and _is_board(node)):
        child_page = str(node.get("name") or "")[:120] if t == "CANVAS" else page
        for c in node.get("children") or []:
            _collect(c, child_page, out)
        return
    if t in SCREEN_TYPES and isinstance(node.get("id"), str):
        node = _unwrap(node)
        _, w, h = _box(node)
        if w and h and (w < MIN_SIDE or h < MIN_SIDE):
            return  # 제목 띠·메모 같은 작은 프레임
        out.append(Screen(node["id"], str(node.get("name") or node["id"])[:120], page,
                          round(w) if w else None, round(h) if h else None))


def list_screens(file_key: str, node_id: str | None, *, client: httpx.Client) -> list[Screen]:
    """node-id가 있으면 그 노드 아래만, 없으면 파일 전체의 화면. 피그마 호출 1번."""
    out: list[Screen] = []
    if node_id:
        data = _api_get(client, f"/v1/files/{file_key}/nodes", {"ids": node_id, "depth": TREE_DEPTH - 1})
        doc = ((data.get("nodes") or {}).get(node_id) or {}).get("document")
        if not isinstance(doc, dict):
            raise SourceError("링크의 노드를 찾을 수 없습니다", 404)
        if doc.get("type") in SCREEN_TYPES and not _is_board(doc):
            _, w, h = _box(doc)
            out.append(Screen(doc["id"], str(doc.get("name") or doc["id"])[:120], "", round(w) or None, round(h) or None))
        else:
            _collect(doc, str(doc.get("name") or "") if doc.get("type") == "CANVAS" else "", out)
    else:
        data = _api_get(client, f"/v1/files/{file_key}", {"depth": TREE_DEPTH})
        _collect(data.get("document") or {}, "", out)
    if not out:
        raise SourceError("이 링크 아래에 화면(프레임)이 없습니다. 화면들이 있는 페이지 링크를 넣으세요", 404)
    return out


def fetch_screen_pngs(file_key: str, screens: list[Screen], *, client: httpx.Client, max_bytes: int) -> list[tuple[Screen, bytes]]:
    """화면들을 RENDER_BATCH개씩 렌더 요청해 PNG로 받는다. 렌더에 실패한(빈) 화면만 빠진다."""
    out: list[tuple[Screen, bytes]] = []
    for i in range(0, len(screens), RENDER_BATCH):
        batch = screens[i:i + RENDER_BATCH]
        data = _api_get(client, f"/v1/images/{file_key}",
                        {"ids": ",".join(s.node_id for s in batch), "format": "png", "scale": SCALE})
        images = data.get("images") or {}
        for s in batch:
            url = images.get(s.node_id)
            if url:
                png, _ = _download_png(client, url, max_bytes)
                out.append((s, png))
    if not out:
        raise SourceError("피그마가 화면 이미지를 하나도 만들지 못했습니다 (빈 프레임?)", 502)
    return out
