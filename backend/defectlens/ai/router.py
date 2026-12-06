from __future__ import annotations

import json

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field, ValidationError

from defectlens.ai.gate import GateError, SendGate
from defectlens.ai.provider import AnalysisImage, AnalysisRequest, IssueContext
from defectlens.export.router import _read_limited
from defectlens.security.files import InvalidFileError, verify_image

router = APIRouter(prefix="/api/ai", tags=["ai"])

ALLOWED = frozenset({"png", "jpeg", "webp"})


class IssueIn(BaseModel):
    title: str = ""
    steps: list[str] = Field(default_factory=list)
    expected: str = ""
    actual: str = ""


class PrepareMeta(BaseModel):
    image_ids: list[str]
    issue: IssueIn = Field(default_factory=IssueIn)
    mode: str = "ticket"
    reference_id: str | None = None
    spec: str = ""


class ExternalBody(BaseModel):
    enabled: bool


class AnalyzeBody(BaseModel):
    request_hash: str
    confirmed: bool = False
    refresh: bool = False


def _gate(request: Request) -> SendGate:
    return request.app.state.ai_gate


def _raise(e: GateError):
    raise HTTPException(status_code=e.status, detail=e.message) from e


@router.get("/status")
def status(request: Request) -> dict:
    return _gate(request).status()


@router.put("/external")
def set_external(request: Request, body: ExternalBody) -> dict:
    try:
        _gate(request).set_external(body.enabled)
    except GateError as e:
        _raise(e)
    return _gate(request).status()


@router.post("/prepare")
async def prepare(request: Request, images: list[UploadFile] = File(...), meta: str = Form(...)) -> dict:
    try:
        m = PrepareMeta.model_validate(json.loads(meta))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail="invalid meta") from exc
    if len(m.image_ids) != len(images):
        raise HTTPException(status_code=422, detail="image_ids 개수가 이미지 개수와 다릅니다")
    limit = request.app.state.settings.max_upload_bytes
    items = []
    for image_id, upload in zip(m.image_ids, images):
        data = await _read_limited(upload, limit)
        try:
            info = verify_image(data, ALLOWED)
        except InvalidFileError as exc:
            raise HTTPException(status_code=415, detail=str(exc)) from exc
        items.append(AnalysisImage(image_id, f"image/{info.kind}", data, info.width, info.height))
    req = AnalysisRequest(
        images=tuple(items),
        issue=IssueContext(m.issue.title, tuple(m.issue.steps), m.issue.expected, m.issue.actual),
        mode=m.mode,
        reference_id=m.reference_id,
        spec=m.spec,
    )
    try:
        return _gate(request).prepare(req).summary
    except GateError as e:
        _raise(e)


@router.post("/analyze")
def analyze(request: Request, body: AnalyzeBody) -> dict:
    try:
        outcome, cached = _gate(request).analyze(body.request_hash, confirmed=body.confirmed, refresh=body.refresh)
    except GateError as e:
        _raise(e)
    return {"provider": outcome.provider, "cached": cached, "result": outcome.result.to_dict()}
