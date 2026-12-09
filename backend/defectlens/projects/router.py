from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from defectlens.projects import designs
from defectlens.projects.store import ProjectError, ProjectStore
from defectlens.sources import SourceError, figma
from defectlens.sources.router import _client

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectBody(BaseModel):
    name: str = Field(default="", max_length=200)
    figma_url: str = Field(default="", max_length=4096)
    spec_url: str = Field(default="", max_length=24000)  # 기획서 링크 여러 개(줄바꿈 구분, 최대 10개)
    skip_confirm: bool = False


def _store(request: Request) -> ProjectStore:
    return request.app.state.projects


def _fail(e: ProjectError | SourceError):
    raise HTTPException(status_code=e.status, detail=e.message) from e


@router.get("")
def list_projects(request: Request) -> dict:
    try:
        return {"projects": _store(request).list()}
    except ProjectError as e:
        _fail(e)


@router.post("", status_code=201)
def create_project(request: Request, body: ProjectBody) -> dict:
    try:
        return _store(request).create(body.model_dump())
    except ProjectError as e:
        _fail(e)


@router.put("/{pid}")
def update_project(request: Request, pid: str, body: ProjectBody) -> dict:
    try:
        return _store(request).update(pid, body.model_dump())
    except ProjectError as e:
        _fail(e)


@router.delete("/{pid}", status_code=204)
def delete_project(request: Request, pid: str) -> None:
    try:
        _store(request).delete(pid)
    except ProjectError as e:
        _fail(e)
    designs.delete_all(_data(request), pid)


def _data(request: Request):
    return request.app.state.settings.data_dir


# ---- 시안 이미지(토큰 없이 쓰는 기본 방식). 로컬 파일만 다루고 외부 호출 없음 ----


@router.get("/{pid}/designs")
def list_designs(request: Request, pid: str) -> dict:
    try:
        _store(request).get(pid)
        return {
            "designs": [{k: v for k, v in d.__dict__.items() if k != "file"} for d in designs.list_designs(_data(request), pid)],
            "meta": designs.load_meta(_data(request), pid),
        }
    except ProjectError as e:
        _fail(e)


@router.put("/{pid}/designs")
async def put_designs(request: Request, pid: str, files: list[UploadFile] = File(...)) -> dict:
    """시안 통째로 교체(다시 넣기)."""
    limit = request.app.state.settings.max_upload_bytes
    try:
        _store(request).get(pid)
        if len(files) > designs.MAX_DESIGNS:
            raise ProjectError(f"시안은 {designs.MAX_DESIGNS}장까지 넣을 수 있습니다")
        got = []
        for f in files:
            data = await f.read(limit + 1)
            if len(data) > limit:
                raise ProjectError(f"{designs.display_name(f.filename, 0)}: 파일이 너무 큽니다", 413)
            got.append((f.filename, data))
        saved = designs.replace_designs(_data(request), pid, got, source="upload")
    except ProjectError as e:
        _fail(e)
    return {"designs": [{k: v for k, v in d.__dict__.items() if k != "file"} for d in saved], "meta": designs.load_meta(_data(request), pid)}


@router.get("/{pid}/designs/{design_id}")
def get_design(request: Request, pid: str, design_id: str) -> FileResponse:
    try:
        _store(request).get(pid)
        path, media = designs.design_file(_data(request), pid, design_id)
    except ProjectError as e:
        _fail(e)
    return FileResponse(path, media_type=media, headers={"Cache-Control": "no-store"})


@router.post("/{pid}/figma-sync")
def figma_sync(request: Request, pid: str) -> dict:
    """피그마 링크 아래 화면들을 한 번에 받아 프로젝트 시안으로 저장(기존 시안 교체).
    피그마 호출 = 파일 구조 1번 + 렌더 ceil(화면 수/30)번. 이후 분석은 저장본만 쓴다(호출 0)."""
    try:
        p = _store(request).get(pid)
        if not p.get("figma_url"):
            raise ProjectError("이 프로젝트에는 피그마 링크가 없습니다")
        key, node = figma.parse_figma_file_url(p["figma_url"])
        with _client(request) as client:
            found = figma.list_screens(key, node, client=client)
            got = figma.fetch_screen_pngs(key, found, client=client, max_bytes=request.app.state.settings.max_upload_bytes)
        saved = designs.replace_designs(
            _data(request), pid, [(None, png) for _, png in got], source="figma", names=[s.name for s, _ in got]
        )
    except (ProjectError, SourceError) as e:
        _fail(e)
    return {
        "designs": [{k: v for k, v in d.__dict__.items() if k != "file"} for d in saved],
        "meta": designs.load_meta(_data(request), pid),
        "truncated": len(found) >= figma.MAX_SCREENS,
        "skipped": len(found) - len(got),
    }
