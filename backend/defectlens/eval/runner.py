"""데이터셋 전체를 한 제공자로 돌려 채점한다.

외부 제공자는 allow_external=True(CLI의 --allow-external)일 때만 호출한다.
CLI로 데이터셋 전체를 보내는 것이므로 그 플래그가 사용자의 명시적 동의다.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any

from defectlens.ai.provider import (
    AIProvider,
    AIUnavailableError,
    AnalysisImage,
    AnalysisRequest,
    InvalidAnalysisRequest,
    IssueContext,
    run_analysis,
)
from defectlens.ai.schema import Box
from defectlens.eval.dataset import load_manifest, manifest_sha256
from defectlens.eval.metrics import CaseScore, aggregate, score_case

IMAGE_ID = "img-1"
REFERENCE_ID = "ref-1"


def _score_one(dataset: Path, case: dict[str, Any], provider: AIProvider, allow_external: bool, threshold: float) -> CaseScore:
    kind = "negative" if not case["ground_truth"] else "positive"
    data = (dataset / case["image"]).read_bytes()
    issue = case["issue"]
    target = AnalysisImage(IMAGE_ID, "image/png", data, case["width"], case["height"])
    context = IssueContext(issue.get("title", ""), tuple(issue.get("steps", [])), issue.get("expected", ""), issue.get("actual", ""))
    if case.get("mode") == "design":  # 기준 시안 + 캡쳐, 채점은 캡쳐(img-1) 표시만
        ref = AnalysisImage(REFERENCE_ID, "image/png", (dataset / case["reference"]).read_bytes(), case["width"], case["height"])
        req = AnalysisRequest(images=(ref, target), issue=context, mode="design", reference_id=REFERENCE_ID)
    else:
        req = AnalysisRequest(images=(target,), issue=context)
    try:
        outcome = run_analysis(provider, req, allow_external=allow_external)
    except (AIUnavailableError, InvalidAnalysisRequest) as e:
        return CaseScore.failed(case["case_id"], kind, str(e))
    except Exception as e:  # noqa: BLE001 - 제공자 내부 예외는 종류만 기록
        return CaseScore.failed(case["case_id"], kind, f"AI 호출 실패 ({type(e).__name__})")
    result = outcome.result
    if not result.ok:
        return CaseScore.failed(case["case_id"], kind, f"응답 사용 불가: {result.error}")
    preds = [(f.status, f.box) for f in result.findings if f.image_id == IMAGE_ID]
    gt = [Box(**g) for g in case["ground_truth"]]
    return score_case(gt, preds, threshold=threshold, case_id=case["case_id"], rejected=len(result.rejected))


def run_eval(dataset: Path, provider: AIProvider, *, allow_external: bool, threshold: float = 0.5) -> dict[str, Any]:
    dataset = Path(dataset)
    manifest = load_manifest(dataset)
    scores: list[CaseScore] = []
    rows: list[dict[str, Any]] = []
    usage = {"calls": 0, "input_tokens": 0, "output_tokens": 0, "cost_usd": None}
    for case in manifest["cases"]:
        if hasattr(provider, "last_usage"):
            provider.last_usage = None  # 실패한 호출의 사용량을 이전 값으로 잘못 세지 않게
        s = _score_one(dataset, case, provider, allow_external, threshold)
        u = getattr(provider, "last_usage", None)
        if u is not None:
            usage["calls"] += 1
            usage["input_tokens"] += u.input_tokens
            usage["output_tokens"] += u.output_tokens
            c = u.cost_usd()
            if c is not None:
                usage["cost_usd"] = (usage["cost_usd"] or 0.0) + c
        scores.append(s)
        rows.append({"defect": case["defect"], **s.__dict__})
    by_defect: dict[str, Any] = {}
    for defect in dict.fromkeys(c["defect"] for c in manifest["cases"]):
        by_defect[defect] = aggregate([s for s, c in zip(scores, manifest["cases"]) if c["defect"] == defect])
    return {
        "report_version": "1",
        "run_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "provider": provider.name,
        "model": getattr(provider, "model", None),
        "effort": getattr(provider, "effort", None),
        "usage": usage,
        "external": provider.external,
        "allow_external": allow_external,
        "threshold": threshold,
        "dataset": {
            "path": str(dataset),
            "kind": manifest.get("kind", "ticket"),
            "generator": manifest.get("generator"),
            "seed": manifest.get("seed"),
            "manifest_sha256": manifest_sha256(dataset),
            "cases": len(manifest["cases"]),
        },
        "summary": aggregate(scores),
        "by_defect": by_defect,
        "cases": rows,
    }
