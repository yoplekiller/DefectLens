"""프로젝트 시안 이미지(피그마에서 내보낸 PNG 등): 토큰 없이 쓰는 기본 방식 (2026-12-08).

- 저장 위치: data_dir/projects/<프로젝트 id>/designs/ 아래 001.png … + designs.json(이름·크기 목록).
  파일 이름은 순번만 쓰고, 사용자 파일 이름은 json 안의 표시용 이름으로만 둔다(경로에 사용자 문자열 없음).
- 넣을 때마다 통째로 교체한다("다시 넣기"). 새 폴더에 다 쓴 뒤 바꿔 끼워, 중간에 실패하면 기존 것이 남는다.
- 모든 파일은 verify_image를 통과해야 한다.
"""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from dataclasses import asdict, dataclass
from pathlib import Path, PurePath

from defectlens.projects.store import ProjectError
from defectlens.security.files import InvalidFileError, verify_image

ALLOWED = frozenset({"png", "jpeg", "webp"})
EXT = {"png": "png", "jpeg": "jpg", "webp": "webp"}
MEDIA = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}
MAX_DESIGNS = 100
_DESIGN_ID = re.compile(r"^\d{3}$")


@dataclass(frozen=True)
class Design:
    id: str
    name: str
    file: str
    width: int
    height: int


def display_name(filename: str | None, index: int) -> str:
    """'① 메인 화면@2x.png' → '① 메인 화면'. 폴더 경로·확장자·배율 표시는 뺀다."""
    stem = PurePath((filename or "").replace("\\", "/")).stem
    stem = re.sub(r"@\d+(\.\d+)?x$", "", stem).strip()
    stem = "".join(ch for ch in stem if ch.isprintable())[:120]
    return stem or f"화면 {index + 1}"


def _dir(data_dir: Path, pid: str) -> Path:
    return Path(data_dir) / "projects" / pid


def list_designs(data_dir: Path, pid: str) -> list[Design]:
    f = _dir(data_dir, pid) / "designs" / "designs.json"
    if not f.is_file():
        return []
    try:
        return [Design(**d) for d in json.loads(f.read_text(encoding="utf-8"))]
    except (OSError, ValueError, TypeError) as e:
        raise ProjectError("시안 목록 파일을 읽을 수 없습니다", 500) from e


def design_file(data_dir: Path, pid: str, design_id: str) -> tuple[Path, str]:
    if not _DESIGN_ID.match(design_id or ""):
        raise ProjectError("시안을 찾을 수 없습니다", 404)
    for d in list_designs(data_dir, pid):
        if d.id == design_id:
            return _dir(data_dir, pid) / "designs" / d.file, MEDIA[d.file.rsplit(".", 1)[1]]
    raise ProjectError("시안을 찾을 수 없습니다", 404)


def load_meta(data_dir: Path, pid: str) -> dict:
    """어디서 넣었나(figma/upload)·언제. 없으면 빈 dict"""
    f = _dir(data_dir, pid) / "designs" / "source.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    except (OSError, ValueError):
        return {}


def replace_designs(
    data_dir: Path,
    pid: str,
    files: list[tuple[str | None, bytes]],
    *,
    source: str = "upload",
    names: list[str] | None = None,
) -> list[Design]:
    """files = (파일 이름, 바이트). names를 주면(피그마에서 받은 화면 이름) 그 이름·순서를 그대로 쓴다."""
    if not files:
        raise ProjectError("시안 이미지를 하나 이상 넣으세요")
    if len(files) > MAX_DESIGNS:
        raise ProjectError(f"시안은 {MAX_DESIGNS}장까지 넣을 수 있습니다")
    checked = []
    for i, (name, data) in enumerate(files):
        try:
            info = verify_image(data, ALLOWED)
        except InvalidFileError as e:
            raise ProjectError(f"{display_name(name, i)}: 이미지가 아닙니다 (PNG·JPG·WebP만)", 415) from e
        label = names[i][:120] if names else display_name(name, i)
        checked.append((label, data, info))
    if names is None:
        # 내보낸 파일은 이름순이 화면 순서인 경우가 많다(피그마에서 받은 건 파일 안 순서 그대로)
        checked.sort(key=lambda c: c[0])

    base = _dir(data_dir, pid)
    base.mkdir(parents=True, exist_ok=True)
    tmp = base / "designs.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    out: list[Design] = []
    for i, (name, data, info) in enumerate(checked):
        file = f"{i + 1:03d}.{EXT[info.kind]}"
        (tmp / file).write_bytes(data)
        out.append(Design(f"{i + 1:03d}", name, file, info.width, info.height))
    (tmp / "designs.json").write_text(json.dumps([asdict(d) for d in out], ensure_ascii=False, indent=2), encoding="utf-8")
    meta = {"source": source, "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (tmp / "source.json").write_text(json.dumps(meta), encoding="utf-8")
    final = base / "designs"
    old = base / "designs.old"
    shutil.rmtree(old, ignore_errors=True)
    if final.exists():
        final.rename(old)
    tmp.rename(final)
    shutil.rmtree(old, ignore_errors=True)
    return out


def delete_all(data_dir: Path, pid: str) -> None:
    shutil.rmtree(_dir(data_dir, pid), ignore_errors=True)
