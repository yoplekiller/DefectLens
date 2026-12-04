import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "check_repo_hygiene.py"
spec = importlib.util.spec_from_file_location("check_repo_hygiene", SCRIPT)
hygiene = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hygiene)


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)

    def write(rel: str, data: bytes = b"ok") -> str:
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return rel

    return write


def test_clean_files_pass(repo):
    files = [repo("src/app.ts", b"export const x = 1;"), repo("frontend/e2e/fixtures/a.png"), repo("docs/images/b.png"), repo(".env.example")]
    assert hygiene.check(files) == []


@pytest.mark.parametrize("path", ["evidence/PROJ-1.png", "screenshot.jpg", "frontend/src/rec.mp4"])
def test_media_outside_fixture_dirs_is_blocked(repo, path):
    assert len(hygiene.check([repo(path)])) == 1


@pytest.mark.parametrize("path", [".env", "backend/.env.local", "certs/server.pem", "credentials.json", "secrets.yaml"])
def test_secret_files_are_blocked(repo, path):
    assert any("secrets file" in p for p in hygiene.check([repo(path)]))


@pytest.mark.parametrize(
    "content",
    [
        b'KEY = "sk-ant-api03-' + b"a" * 40 + b'"',
        b"OPENAI=sk-proj-" + b"A1" * 20,
        b"AIza" + b"b" * 35,
        b"-----BEGIN RSA " + b"PRIVATE KEY-----",  # split so this file itself passes the check
    ],
)
def test_api_keys_in_content_are_blocked(repo, content):
    assert any("looks like" in p for p in hygiene.check([repo("backend/config_local.py", content)]))
