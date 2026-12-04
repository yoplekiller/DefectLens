"""Run with: python -m defectlens  (serves API + built frontend on 127.0.0.1)."""

import uvicorn

from defectlens.app import create_app
from defectlens.core.config import Settings


def main() -> None:
    settings = Settings.from_env()
    print(f"DefectLens -> http://{settings.host}:{settings.port}")
    print(f"evidence data dir: {settings.data_dir}")
    uvicorn.run(create_app(settings), host=settings.host, port=settings.port, log_level="warning")


if __name__ == "__main__":
    main()
