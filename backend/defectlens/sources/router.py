from __future__ import annotations

from collections.abc import Callable

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from defectlens.ai.provider import MAX_SPEC_CHARS
from defectlens.sources import SourceError, confluence, figma

router = APIRouter(prefix="/api/sources", tags=["sources"])

TIMEOUT = httpx.Timeout(20.0, connect=10.0)


class LinkBody(BaseModel):
    url: str = Field(max_length=2048)


def _client(request: Request) -> httpx.Client:
    """테스트는 app.state.sources_client_factory(httpx.MockTransport 쓰는 Client)를 넣는다. 리다이렉트는 따라가지 않는다."""
    factory: Callable[[], httpx.Client] | None = getattr(request.app.state, "sources_client_factory", None)
    if factory is not None:
        return factory()
    return httpx.Client(timeout=TIMEOUT, follow_redirects=False)


def _raise(e: SourceError):
    raise HTTPException(status_code=e.status, detail=e.message) from e


@router.get("/status")
def status() -> dict:
    cfg = confluence.config()
    return {
        "figma": figma.token() is not None,
        "confluence": cfg is not None,
        "confluence_site": cfg.host if cfg else None,
        "max_spec_chars": MAX_SPEC_CHARS,
    }


@router.post("/figma")
def from_figma(request: Request, body: LinkBody) -> Response:
    try:
        link = figma.parse_figma_url(body.url)
        with _client(request) as client:
            img = figma.fetch_frame_png(link, client=client, max_bytes=request.app.state.settings.max_upload_bytes)
    except SourceError as e:
        _raise(e)
    return Response(
        content=img.data,
        media_type="image/png",
        headers={"X-Source-Name": img.name, "Cache-Control": "no-store"},
    )


@router.post("/confluence")
def from_confluence(request: Request, body: LinkBody) -> dict:
    try:
        with _client(request) as client:
            page = confluence.fetch_page(body.url, client=client)
    except SourceError as e:
        _raise(e)
    return {"page_id": page.page_id, "title": page.title, "text": page.text, "chars": len(page.text)}
