from __future__ import annotations

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from defectlens import __version__
from defectlens.ai.gate import SendGate
from defectlens.ai.provider import AIProvider, get_provider
from defectlens.ai.router import router as ai_router
from defectlens.api.system import router as system_router
from defectlens.core.config import Settings
from defectlens.export.router import router as export_router
from defectlens.projects.router import router as projects_router
from defectlens.projects.store import ProjectStore
from defectlens.security.request_guard import ClientHeaderGuard
from defectlens.sources.router import router as sources_router


def create_app(settings: Settings | None = None, ai_provider: AIProvider | None = None) -> FastAPI:
    """ai_provider는 테스트에서 가짜 제공자를 넣을 때만 쓴다. 기본은 설정의 제공자(none)."""
    settings = settings or Settings.from_env()
    app = FastAPI(title="DefectLens", version=__version__, docs_url=None, redoc_url=None)
    app.state.settings = settings
    provider = ai_provider or get_provider(settings.ai_provider)
    app.state.projects = ProjectStore(settings.data_dir)
    app.state.ai_gate = SendGate(provider, external_enabled=settings.external_ai_enabled)

    # Order: outermost added last. Host check runs first.
    app.add_middleware(ClientHeaderGuard)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    app.include_router(system_router)
    app.include_router(export_router)
    app.include_router(ai_router)
    app.include_router(sources_router)
    app.include_router(projects_router)

    dist = settings.frontend_dist
    if dist is not None and (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app
