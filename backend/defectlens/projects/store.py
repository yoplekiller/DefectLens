"""프로젝트 저장소: 데이터 폴더의 projects.json 하나.

- 저장하는 건 이름·링크·설정뿐이다. 토큰은 여기에 두지 않는다(환경변수에서만 읽음).
- 쓰기는 임시 파일 → 교체라 쓰는 도중 꺼져도 기존 파일이 깨지지 않는다.
- 같은 프로세스 안의 동시 요청은 잠금 하나로 줄 세운다(로컬 1인용 앱).
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from defectlens.sources import SourceError
from defectlens.sources.figma import parse_figma_file_url

MAX_PROJECTS = 50
MAX_NAME = 40
MAX_SPEC_URLS = 10
_ID = re.compile(r"^[0-9a-f]{12}$")


class ProjectError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def clean(body: dict) -> dict:
    """사용자 입력 검사. 링크는 둘 다 선택(12-08: 시안은 PNG로 따로 넣을 수 있게 되어 '하나는 필수' 규칙 삭제)."""
    name = str(body.get("name") or "").strip()
    if not name:
        raise ProjectError("프로젝트 이름을 넣으세요")
    if len(name) > MAX_NAME:
        raise ProjectError(f"프로젝트 이름은 {MAX_NAME}자까지입니다")
    figma_url = str(body.get("figma_url") or "").strip()
    # 기획서 링크는 한 줄에 하나, 여러 개 가능(12-09: 화면마다 기획서가 나뉘어 있어 1개로는 결과 화면 규칙을 못 보냄).
    # 저장 형식은 기존과 같은 spec_url 문자열(줄바꿈으로 구분) → 기존 projects.json 그대로 읽힘.
    spec_urls = [s.strip() for s in str(body.get("spec_url") or "").splitlines() if s.strip()]
    if figma_url:
        try:
            parse_figma_file_url(figma_url)
        except SourceError as e:
            raise ProjectError(e.message) from e
    if len(spec_urls) > MAX_SPEC_URLS:
        raise ProjectError(f"기획서 링크는 {MAX_SPEC_URLS}개까지입니다")
    for s in spec_urls:
        u = urlparse(s)
        if u.scheme != "https" or not u.hostname:
            raise ProjectError("기획서 링크는 https:// 로 시작하는 Confluence 페이지 주소여야 합니다 (한 줄에 하나)")
    if len(set(spec_urls)) != len(spec_urls):
        raise ProjectError("같은 기획서 링크가 두 번 들어 있습니다")
    for v in (figma_url, *spec_urls):
        if len(v) > 2048:
            raise ProjectError("링크가 너무 깁니다")
    return {"name": name, "figma_url": figma_url, "spec_url": "\n".join(spec_urls), "skip_confirm": bool(body.get("skip_confirm"))}


class ProjectStore:
    def __init__(self, data_dir: Path):
        self.path = Path(data_dir) / "projects.json"
        self._lock = threading.Lock()

    def _read(self) -> list[dict]:
        if not self.path.is_file():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise ProjectError("프로젝트 파일을 읽을 수 없습니다 (projects.json 손상)", 500) from e
        return data if isinstance(data, list) else []

    def _write(self, items: list[dict]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def list(self) -> list[dict]:
        with self._lock:
            return self._read()

    def get(self, pid: str) -> dict:
        if not _ID.match(pid or ""):
            raise ProjectError("프로젝트를 찾을 수 없습니다", 404)
        for p in self.list():
            if p.get("id") == pid:
                return p
        raise ProjectError("프로젝트를 찾을 수 없습니다", 404)

    def create(self, body: dict) -> dict:
        fields = clean(body)
        with self._lock:
            items = self._read()
            if len(items) >= MAX_PROJECTS:
                raise ProjectError(f"프로젝트는 {MAX_PROJECTS}개까지 만들 수 있습니다")
            if any(p.get("name") == fields["name"] for p in items):
                raise ProjectError("같은 이름의 프로젝트가 있습니다", 409)
            now = _now()
            item = {"id": secrets.token_hex(6), **fields, "created_at": now, "updated_at": now}
            items.append(item)
            self._write(items)
            return item

    def update(self, pid: str, body: dict) -> dict:
        fields = clean(body)
        with self._lock:
            items = self._read()
            for p in items:
                if p.get("id") == pid:
                    if any(o.get("name") == fields["name"] and o.get("id") != pid for o in items):
                        raise ProjectError("같은 이름의 프로젝트가 있습니다", 409)
                    p.update(fields, updated_at=_now())
                    self._write(items)
                    return p
        raise ProjectError("프로젝트를 찾을 수 없습니다", 404)

    def delete(self, pid: str) -> None:
        with self._lock:
            items = self._read()
            kept = [p for p in items if p.get("id") != pid]
            if len(kept) == len(items):
                raise ProjectError("프로젝트를 찾을 수 없습니다", 404)
            self._write(kept)
