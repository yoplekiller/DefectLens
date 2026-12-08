from __future__ import annotations

import base64

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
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
    spec_url: str = Field(default="", max_length=4096)
    skip_confirm: bool = False


class ThumbsBody(BaseModel):
    node_ids: list[str] = Field(default_factory=list, max_length=figma.MAX_THUMBS)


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
        return {"designs": [{k: v for k, v in d.__dict__.items() if k != "file"} for d in designs.list_designs(_data(request), pid)]}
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
        saved = designs.replace_designs(_data(request), pid, got)
    except ProjectError as e:
        _fail(e)
    return {"designs": [{k: v for k, v in d.__dict__.items() if k != "file"} for d in saved]}


@router.get("/{pid}/designs/{design_id}")
def get_design(request: Request, pid: str, design_id: str) -> FileResponse:
    try:
        _store(request).get(pid)
        path, media = designs.design_file(_data(request), pid, design_id)
    except ProjectError as e:
        _fail(e)
    return FileResponse(path, media_type=media, headers={"Cache-Control": "no-store"})


@router.post("/{pid}/screens")
def screens(request: Request, pid: str) -> dict:
    """프로젝트 피그마 링크 아래의 화면 목록 (외부 호출: 피그마 토큰이 있을 때만).
    외부 호출을 하므로 POST: 다른 사이트가 <img src>로 GET을 일으켜 피그마 호출을 시키지 못하게(헤더 검사는 POST에만 걸림)."""
    try:
        p = _store(request).get(pid)
        if not p.get("figma_url"):
            return {"screens": []}
        key, node = figma.parse_figma_file_url(p["figma_url"])
        with _client(request) as client:
            found = figma.list_screens(key, node, client=client)
    except (ProjectError, SourceError) as e:
        _fail(e)
    return {"screens": [s.__dict__ for s in found], "truncated": len(found) >= figma.MAX_SCREENS}


@router.post("/{pid}/thumbnails")
def thumbnails(request: Request, pid: str, body: ThumbsBody) -> dict:
    """화면 미리보기(작은 PNG, base64). 화면 추천과 목록 표시에 쓴다."""
    try:
        p = _store(request).get(pid)
        if not p.get("figma_url"):
            return {"thumbnails": {}}
        key, _ = figma.parse_figma_file_url(p["figma_url"])
        with _client(request) as client:
            got = figma.fetch_thumbnails(key, body.node_ids, client=client, max_bytes=request.app.state.settings.max_upload_bytes)
    except (ProjectError, SourceError) as e:
        _fail(e)
    return {"thumbnails": {k: base64.b64encode(v).decode() for k, v in got.items()}}


@router.post("/{pid}/screens/{node_id}/image")
def screen_image(request: Request, pid: str, node_id: str) -> Response:
    """분석에 쓸 원본 크기 시안 PNG."""
    try:
        p = _store(request).get(pid)
        if not p.get("figma_url"):
            raise ProjectError("이 프로젝트에는 피그마 링크가 없습니다", 400)
        key, _ = figma.parse_figma_file_url(p["figma_url"])
        if not figma._NODE.match(node_id):
            raise ProjectError("화면 id 형식이 아닙니다", 400)
        with _client(request) as client:
            img = figma.fetch_frame_png(figma.FigmaLink(key, node_id.replace("-", ":")), client=client,
                                        max_bytes=request.app.state.settings.max_upload_bytes)
    except (ProjectError, SourceError) as e:
        _fail(e)
    return Response(content=img.data, media_type="image/png", headers={"X-Source-Name": img.name, "Cache-Control": "no-store"})
