"""Runtime settings.

All values come from environment variables so that nothing secret or
machine-specific is hard-coded. Defaults are chosen to be safe:

* bind only to 127.0.0.1 (LAN access is a later, explicitly enabled feature)
* external AI disabled
* evidence data stored under %LOCALAPPDATA% (NOT the OneDrive-synced desktop)
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

LOCAL_HOSTS = ("127.0.0.1", "localhost")


def default_data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "DefectLens" / "data"
    return Path.home() / ".defectlens" / "data"


def _default_frontend_dist() -> Path:
    # backend/defectlens/core/config.py -> repo root
    return Path(__file__).resolve().parents[3] / "frontend" / "dist"


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=default_data_dir)
    max_upload_bytes: int = 50 * 1024 * 1024
    host: str = "127.0.0.1"
    port: int = 8765
    external_ai_enabled: bool = False
    ai_provider: str = "none"
    allowed_hosts: tuple[str, ...] = LOCAL_HOSTS
    frontend_dist: Path | None = field(default_factory=_default_frontend_dist)

    @classmethod
    def from_env(cls) -> "Settings":
        data_dir = os.environ.get("DEFECTLENS_DATA_DIR")
        max_mb = os.environ.get("DEFECTLENS_MAX_UPLOAD_MB")
        port = os.environ.get("DEFECTLENS_PORT")
        provider = os.environ.get("DEFECTLENS_AI_PROVIDER")
        kwargs: dict = {}
        if data_dir:
            kwargs["data_dir"] = Path(data_dir)
        if max_mb:
            kwargs["max_upload_bytes"] = int(max_mb) * 1024 * 1024
        if port:
            kwargs["port"] = int(port)
        if provider:
            # 오타는 조용히 'none'으로 넘기지 않고 시작 시점에 실패시킨다
            from defectlens.ai.provider import normalize_provider_name

            kwargs["ai_provider"] = normalize_provider_name(provider)
        return cls(**kwargs)
