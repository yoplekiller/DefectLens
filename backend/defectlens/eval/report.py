"""평가 결과를 사람이 읽는 Markdown으로. 측정 안 된 값은 숫자 대신 '측정되지 않음'."""

from __future__ import annotations

from typing import Any


def _pct(v: float | None) -> str:
    return "—" if v is None else f"{v * 100:.1f}%"


def _num(v: float | None) -> str:
    return "—" if v is None else f"{v:.3f}"


def to_markdown(rep: dict[str, Any]) -> str:
    s = rep["summary"]
    ds = rep["dataset"]
    lines = [
        "# DefectLens AI 평가 결과",
        "",
        f"- 실행 일시: {rep['run_at']}",
        f"- 제공자: `{rep['provider']}` (외부 전송: {'예' if rep['external'] else '아니오'}, 허용 플래그: {'켜짐' if rep['allow_external'] else '꺼짐'})",
        f"- 데이터셋: 합성 {ds['cases']}건 · {ds.get('kind', 'ticket')} · seed {ds['seed']} · manifest `{ds['manifest_sha256'][:12]}` · {ds['generator']}",
        f"- 탐지 기준: IoU ≥ {rep['threshold']}",
    ]
    if rep.get("model"):
        lines.append(f"- 모델: `{rep['model']}` · effort `{rep.get('effort')}`")
    u = rep.get("usage") or {}
    if u.get("calls"):
        cost = "단가표에 없음" if u.get("cost_usd") is None else f"약 ${u['cost_usd']:.4f} (공개 단가로 계산한 추정, 청구액 아님)"
        lines.append(f"- 사용량: 응답 {u['calls']}건 · 입력 {u['input_tokens']:,} / 출력 {u['output_tokens']:,} 토큰 · {cost}")
    lines.append("")
    if s["measured"] == 0:
        top = max(s["error_messages"].items(), key=lambda kv: kv[1])[0] if s["error_messages"] else "-"
        lines += [f"**측정되지 않음** — {s['cases']}건 모두 채점하지 못했습니다. 주된 이유: {top}", ""]
        return "\n".join(lines)

    lines += [
        "| 지표 | 값 |",
        "|---|---|",
        f"| 탐지 성공률 (결함 화면) | {_pct(s['detection_rate'])} ({s['detected']}/{s['positives']}) |",
        f"| 평균 IoU (결함 화면) | {_num(s['mean_iou'])} |",
        f"| 정상 화면 정확도 (지어내지 않음) | {_pct(s['negative_accuracy'])} ({s['negative_correct']}/{s['negatives']}) |",
        f"| 오탐 박스 수 | {s['false_positives']} |",
        f"| 검증기가 버린 항목 | {s['rejected_findings']} |",
        f"| 채점 실패(오류) | {s['errors']} / {s['cases']} |",
        "",
        "## 결함 종류별",
        "",
        "| 종류 | 채점 | 탐지 성공률 | 평균 IoU | 정상 정확도 | 오탐 |",
        "|---|---|---|---|---|---|",
    ]
    for defect, a in rep["by_defect"].items():
        lines.append(
            f"| {defect} | {a['measured']}/{a['cases']} | {_pct(a['detection_rate'])} | {_num(a['mean_iou'])} | {_pct(a['negative_accuracy'])} | {a['false_positives']} |"
        )
    if s["error_messages"]:
        lines += ["", "## 오류", ""] + [f"- {msg} ({n}건)" for msg, n in s["error_messages"].items()]
    lines += ["", "합성 화면 기준 수치이며 실제 서비스 화면 성능을 뜻하지 않습니다."]
    return "\n".join(lines)
