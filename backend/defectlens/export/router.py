from __future__ import annotations

import json

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import ValidationError

from defectlens.export.service import CropOutOfBoundsError, ExportMeta, result_dict, save_export
from defectlens.security.files import InvalidFileError

router = APIRouter(prefix="/api/exports", tags=["export"])


async def _read_limited(upload: UploadFile, limit: int) -> bytes:
    data = await upload.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=413, detail="file too large")
    if not data:
        raise HTTPException(status_code=400, detail="empty file")
    return data


@router.post("", status_code=201)
async def create_export(
    request: Request,
    original: UploadFile = File(...),
    edited: UploadFile = File(...),
    meta: str = Form("{}"),
):
    settings = request.app.state.settings
    original_bytes = await _read_limited(original, settings.max_upload_bytes)
    edited_bytes = await _read_limited(edited, settings.max_upload_bytes)
    try:
        meta_obj = ExportMeta.model_validate(json.loads(meta))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail="invalid meta") from exc
    if meta_obj.source_name is None:
        meta_obj.source_name = original.filename
    try:
        result = save_export(settings, original_bytes, edited_bytes, meta_obj)
    except InvalidFileError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc
    except CropOutOfBoundsError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return result_dict(result)
