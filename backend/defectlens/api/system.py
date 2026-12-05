from __future__ import annotations

from fastapi import APIRouter, Request

from defectlens import __version__

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
def health(request: Request) -> dict:
    s = request.app.state.settings
    return {
        "status": "ok",
        "version": __version__,
        "external_ai_enabled": request.app.state.ai_gate.external_enabled,
        "ai_provider": s.ai_provider,
        "data_dir": str(s.data_dir),
        "max_upload_mb": s.max_upload_bytes // (1024 * 1024),
    }
