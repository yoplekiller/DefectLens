from __future__ import annotations

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from defectlens import __version__
from defectlens.api.system import router as system_router
from defectlens.core.config import Settings
from defectlens.export.router import router as export_router
from defectlens.security.request_guard import ClientHeaderGuard


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    app = FastAPI(title="DefectLens", version=__version__, docs_url=None, redoc_url=None)
    app.state.settings = settings

    # Order: outermost added last. Host check runs first.
    app.add_middleware(ClientHeaderGuard)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    app.include_router(system_router)
    app.include_router(export_router)

    dist = settings.frontend_dist
    if dist is not None and (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app
