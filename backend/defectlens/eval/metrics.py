"""평가 지표. 좌표는 모두 0~1 정규화 박스.

- 예측으로 치는 것: box가 있는 found / uncertain (not_visible·box 없음은 '표시 안 함').
- 정답과 예측은 IoU가 큰 쌍부터 1:1로 짝짓는다(예측 하나로 정답 둘을 맞힐 수 없음).
- 양성(정답 있음): 모든 정답이 IoU ≥ threshold로 짝지어지면 탐지 성공.
- 음성(결함 없음 화면): 예측이 하나도 없으면 정답.
- 오탐: threshold 이상으로 짝지어지지 못한 예측.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import mean
from typing import Any, Iterable

from defectlens.ai.schema import Box


def iou(a: Box, b: Box) -> float:
    ix = max(0.0, min(a.x + a.width, b.x + b.width) - max(a.x, b.x))
    iy = max(0.0, min(a.y + a.height, b.y + b.height) - max(a.y, b.y))
    inter = ix * iy
    union = a.width * a.height + b.width * b.height - inter
    # 같은 박스도 부동소수 오차로 1을 살짝 넘을 수 있어 상한을 둔다
    return min(1.0, inter / union) if union > 0 else 0.0


@dataclass
class CaseScore:
    case_id: str
    kind: str  # positive | negative
    detected: bool | None = None
    best_ious: list[float] = field(default_factory=list)
    false_positives: int = 0
    negative_correct: bool | None = None
    rejected: int = 0
    error: str | None = None

    @classmethod
    def failed(cls, case_id: str, kind: str, message: str) -> "CaseScore":
        """제공자 오류·쓸 수 없는 응답 등으로 채점하지 못한 사례."""
        return cls(case_id=case_id, kind=kind, error=message)


def score_case(
    ground_truth: list[Box],
    predictions: Iterable[tuple[str, Box | None]],
    *,
    threshold: float = 0.5,
    case_id: str = "",
    rejected: int = 0,
) -> CaseScore:
    drawn = [b for status, b in predictions if b is not None and status in ("found", "uncertain")]
    if not ground_truth:
        return CaseScore(case_id, "negative", false_positives=len(drawn), negative_correct=not drawn, rejected=rejected)

    pairs = sorted(
        ((iou(g, p), gi, pi) for gi, g in enumerate(ground_truth) for pi, p in enumerate(drawn)),
        reverse=True,
    )
    best = [0.0] * len(ground_truth)
    used_g: set[int] = set()
    used_p: set[int] = set()
    for value, gi, pi in pairs:
        if value <= 0 or gi in used_g or pi in used_p:
            continue
        used_g.add(gi)
        used_p.add(pi)
        best[gi] = value
    hits = sum(1 for v in best if v >= threshold)
    detected = hits == len(ground_truth)
    return CaseScore(
        case_id,
        "positive",
        detected=detected,
        best_ious=best,
        false_positives=len(drawn) - hits,
        rejected=rejected,
    )


def _ratio(num: int, den: int) -> float | None:
    return num / den if den else None


def aggregate(scores: list[CaseScore]) -> dict[str, Any]:
    measured = [s for s in scores if s.error is None]
    pos = [s for s in measured if s.kind == "positive"]
    neg = [s for s in measured if s.kind == "negative"]
    ious = [v for s in pos for v in s.best_ious]
    errors: dict[str, int] = {}
    for s in scores:
        if s.error:
            errors[s.error] = errors.get(s.error, 0) + 1
    return {
        "cases": len(scores),
        "measured": len(measured),
        "errors": len(scores) - len(measured),
        "error_messages": errors,
        "positives": len(pos),
        "negatives": len(neg),
        "detected": sum(1 for s in pos if s.detected),
        "detection_rate": _ratio(sum(1 for s in pos if s.detected), len(pos)),
        "mean_iou": mean(ious) if ious else None,
        "negative_correct": sum(1 for s in neg if s.negative_correct),
        "negative_accuracy": _ratio(sum(1 for s in neg if s.negative_correct), len(neg)),
        "false_positives": sum(s.false_positives for s in measured),
        "rejected_findings": sum(s.rejected for s in measured),
    }
