"""평가 CLI.

    python -m defectlens.eval make --out <폴더> [--kind ticket|design] [--seed N]
    python -m defectlens.eval run --dataset <폴더> --out <폴더> [--provider none] [--allow-external]

데이터셋·결과는 저장소 밖(예: %LOCALAPPDATA%\\DefectLens\\eval)에 두는 것을 권장한다.
외부 제공자는 --allow-external 없이는 호출하지 않는다.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

from defectlens.ai.provider import available_providers, get_provider
from defectlens.eval.dataset import make_dataset, make_design_dataset
from defectlens.eval.report import to_markdown
from defectlens.eval.runner import run_eval


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m defectlens.eval")
    sub = p.add_subparsers(dest="cmd", required=True)
    mk = sub.add_parser("make", help="합성 데이터셋 생성")
    mk.add_argument("--out", required=True, type=Path)
    mk.add_argument("--kind", choices=("ticket", "design"), default="ticket", help="ticket=캡쳐+티켓, design=시안+캡쳐 쌍")
    mk.add_argument("--seed", type=int, default=None, help="기본: ticket 7, design 11")
    rn = sub.add_parser("run", help="데이터셋으로 제공자 평가")
    rn.add_argument("--dataset", required=True, type=Path)
    rn.add_argument("--out", required=True, type=Path)
    rn.add_argument("--provider", default="none", choices=available_providers())
    rn.add_argument("--allow-external", action="store_true", help="외부 AI로 데이터셋 이미지를 보내는 데 동의")
    rn.add_argument("--threshold", type=float, default=0.5)
    args = p.parse_args(argv)
    # Windows 콘솔(cp949)에서 —, ≥ 등으로 죽지 않게: 표시 못 하는 문자만 대체 (파일은 항상 UTF-8)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")

    if args.cmd == "make":
        if args.kind == "design":
            m = make_design_dataset(args.out, seed=11 if args.seed is None else args.seed)
        else:
            m = make_dataset(args.out, seed=7 if args.seed is None else args.seed)
        print(f"[{args.kind}]합성 데이터셋 {len(m['cases'])}건 → {args.out}")
        return 0

    rep = run_eval(args.dataset, get_provider(args.provider), allow_external=args.allow_external, threshold=args.threshold)
    args.out.mkdir(parents=True, exist_ok=True)
    stem = f"eval_{rep['provider']}_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    (args.out / f"{stem}.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
    md = to_markdown(rep)
    (args.out / f"{stem}.md").write_text(md, encoding="utf-8")
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
