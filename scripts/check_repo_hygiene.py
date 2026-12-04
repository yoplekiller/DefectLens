"""Block commits of test evidence and secrets.

Checks every tracked file (default) or only staged files (--staged, used by the
pre-commit hook):

* image / video / archive files are allowed only in SYNTHETIC fixture/doc folders
* files that look like secret stores (.env, *.pem, credentials*.json, ...)
* content that looks like an API key (OpenAI / Anthropic / Google / AWS / generic)

Exit code 1 and a list of findings if anything is found. Stdlib only.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import PurePosixPath

MEDIA = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".heic", ".mp4", ".mov", ".avi", ".mkv", ".webm", ".zip", ".7z"}
MEDIA_ALLOWED_DIRS = ("frontend/e2e/fixtures/", "docs/images/")

SECRET_NAMES = [
    re.compile(p)
    for p in (
        r"(^|/)\.env($|\.)(?!example$)",
        r"\.pem$",
        r"\.key$",
        r"(^|/)credentials[^/]*\.json$",
        r"(^|/)secrets?[^/]*\.(json|ya?ml|txt)$",
        r"(^|/)service[-_]?account[^/]*\.json$",
    )
]

SECRET_CONTENT = [
    ("Anthropic API key", re.compile(rb"sk-ant-[A-Za-z0-9_\-]{20,}")),
    ("OpenAI API key", re.compile(rb"sk-(proj-)?[A-Za-z0-9]{32,}")),
    ("Google API key", re.compile(rb"AIza[0-9A-Za-z_\-]{35}")),
    ("AWS access key", re.compile(rb"AKIA[0-9A-Z]{16}")),
    ("Private key block", re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
]

SELF = "scripts/check_repo_hygiene.py"


def list_files(staged: bool) -> list[str]:
    cmd = ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR"] if staged else ["git", "ls-files"]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    return [line.strip() for line in out.splitlines() if line.strip()]


def check(paths: list[str]) -> list[str]:
    problems: list[str] = []
    for p in paths:
        posix = p.replace("\\", "/")
        suffix = PurePosixPath(posix).suffix.lower()
        if suffix in MEDIA and not posix.startswith(MEDIA_ALLOWED_DIRS):
            problems.append(f"{posix}: media file outside {MEDIA_ALLOWED_DIRS} (possible real test evidence)")
        if any(r.search(posix) for r in SECRET_NAMES):
            problems.append(f"{posix}: looks like a secrets file")
        if posix == SELF or suffix in MEDIA:
            continue
        try:
            with open(p, "rb") as fh:
                data = fh.read(2_000_000)
        except OSError:
            continue
        for label, rx in SECRET_CONTENT:
            if rx.search(data):
                problems.append(f"{posix}: contains something that looks like a {label}")
    return problems


def main() -> int:
    staged = "--staged" in sys.argv
    problems = check(list_files(staged))
    if problems:
        print("Repository hygiene check FAILED:")
        for p in problems:
            print("  -", p)
        return 1
    print("Repository hygiene check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
