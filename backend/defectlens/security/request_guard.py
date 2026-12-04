"""Protect the local API from other web pages open in the same browser.

A page on any site can send a "simple" cross-origin POST (multipart form) to
http://127.0.0.1:8765 without a CORS preflight. Requiring a custom header turns
every state-changing request into a preflighted one, and since we never enable
CORS the browser blocks it. TrustedHostMiddleware (configured in app.py) blocks
DNS-rebinding requests that arrive with a foreign Host header.
"""

from __future__ import annotations

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

CLIENT_HEADER = "X-DefectLens-Client"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


class ClientHeaderGuard(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if request.url.path.startswith("/api/") and request.method not in SAFE_METHODS:
            if request.headers.get(CLIENT_HEADER) != "web":
                return JSONResponse(
                    {"detail": "missing client header"}, status_code=403
                )
        return await call_next(request)
