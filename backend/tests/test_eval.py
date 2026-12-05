"""평가 도구 테스트: 합성 데이터셋 · IoU 지표 · 실행기 (실제 AI 호출 없음)."""

import hashlib
import json
import math

import pytest
from PIL import Image

from defectlens.ai.provider import NoneProvider
from defectlens.ai.schema import Box
from defectlens.eval.dataset import DEFECT_TYPES, Rect, _intersects, load_manifest, make_dataset, overlap_pair
from defectlens.eval.metrics import CaseScore, aggregate, iou, score_case
from defectlens.eval.report import to_markdown
from defectlens.eval.runner import run_eval


def B(x, y, w, h):
    return Box(x, y, w, h)


# ---------------------------------------------------------------- IoU / 채점

def test_iou_basic_values():
    assert iou(B(0, 0, 0.5, 0.5), B(0, 0, 0.5, 0.5)) == 1
    assert iou(B(0, 0, 0.2, 0.2), B(0.5, 0.5, 0.2, 0.2)) == 0
    # 가로로 절반 어긋남: 교집합 0.5, 합집합 1.5 → 1/3
    assert math.isclose(iou(B(0, 0, 0.2, 0.2), B(0.1, 0, 0.2, 0.2)), 1 / 3)
    # 포함 관계: 작은 박스 넓이 / 큰 박스 넓이
    assert math.isclose(iou(B(0, 0, 0.4, 0.4), B(0.1, 0.1, 0.2, 0.2)), 0.25)
    # 변만 맞닿음
    assert iou(B(0, 0, 0.2, 0.2), B(0.2, 0, 0.2, 0.2)) == 0


def test_score_positive_hit_and_miss():
    gt = [B(0.1, 0.1, 0.2, 0.2)]
    hit = score_case(gt, [("found", B(0.1, 0.1, 0.2, 0.2))], threshold=0.5)
    assert hit.detected and hit.best_ious == [1.0] and hit.false_positives == 0
    miss = score_case(gt, [("found", B(0.2, 0.1, 0.2, 0.2))], threshold=0.5)  # IoU 1/3
    assert not miss.detected and math.isclose(miss.best_ious[0], 1 / 3)
    assert miss.false_positives == 1  # 맞히지 못한 예측은 오탐


def test_score_counts_uncertain_boxes_but_ignores_not_visible():
    gt = [B(0.1, 0.1, 0.2, 0.2)]
    s = score_case(gt, [("uncertain", B(0.1, 0.1, 0.2, 0.2)), ("not_visible", None)], threshold=0.5)
    assert s.detected and s.false_positives == 0


def test_score_one_prediction_cannot_match_two_ground_truths():
    gt = [B(0, 0, 0.2, 0.2), B(0.02, 0, 0.2, 0.2)]
    s = score_case(gt, [("found", B(0, 0, 0.2, 0.2))], threshold=0.5)
    assert not s.detected and s.best_ious[0] == 1.0 and s.best_ious[1] == 0.0


def test_score_negative_case():
    ok = score_case([], [("not_visible", None)], threshold=0.5)
    assert ok.negative_correct is True and ok.false_positives == 0
    bad = score_case([], [("found", B(0.1, 0.1, 0.1, 0.1))], threshold=0.5)
    assert bad.negative_correct is False and bad.false_positives == 1


def test_aggregate_handles_errors_and_reports_none_when_unmeasured():
    errors = [CaseScore.failed("c1", "positive", "AI 꺼짐"), CaseScore.failed("c2", "negative", "AI 꺼짐")]
    agg = aggregate(errors)
    assert agg["cases"] == 2 and agg["errors"] == 2 and agg["measured"] == 0
    assert agg["detection_rate"] is None and agg["mean_iou"] is None and agg["negative_accuracy"] is None


def test_aggregate_values():
    gt = [B(0.1, 0.1, 0.2, 0.2)]
    scores = [
        score_case(gt, [("found", B(0.1, 0.1, 0.2, 0.2))], threshold=0.5, case_id="p1"),
        score_case(gt, [("found", B(0.2, 0.1, 0.2, 0.2))], threshold=0.5, case_id="p2"),
        score_case([], [], threshold=0.5, case_id="n1"),
        CaseScore.failed("p3", "positive", "x"),
    ]
    agg = aggregate(scores)
    assert agg["measured"] == 3 and agg["errors"] == 1
    assert agg["detection_rate"] == 0.5  # 측정된 양성 2건 중 1건
    assert math.isclose(agg["mean_iou"], (1 + 1 / 3) / 2)
    assert agg["negative_accuracy"] == 1.0
    assert agg["false_positives"] == 1


# ---------------------------------------------------------------- 합성 데이터셋

@pytest.fixture(scope="module")
def dataset(tmp_path_factory):
    out = tmp_path_factory.mktemp("eval-ds")
    make_dataset(out, seed=7)
    return out


def test_dataset_covers_every_defect_type_and_negatives(dataset):
    m = load_manifest(dataset)
    kinds = [c["defect"] for c in m["cases"]]
    for t in DEFECT_TYPES:
        assert kinds.count(t) >= 4, t
    assert kinds.count("none") >= 4
    sizes = {(c["width"], c["height"]) for c in m["cases"]}
    assert (1080, 2340) in sizes and (1920, 1080) in sizes


def test_dataset_is_deterministic(dataset, tmp_path):
    make_dataset(tmp_path, seed=7)
    a, b = load_manifest(dataset), load_manifest(tmp_path)
    assert [c["sha256"] for c in a["cases"]] == [c["sha256"] for c in b["cases"]]
    make_dataset(tmp_path / "other", seed=8)
    assert [c["sha256"] for c in load_manifest(tmp_path / "other")["cases"]] != [c["sha256"] for c in a["cases"]]


def test_manifest_hashes_match_files_and_boxes_are_valid(dataset):
    m = load_manifest(dataset)
    for c in m["cases"]:
        data = (dataset / c["image"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == c["sha256"]
        with Image.open(dataset / c["image"]) as img:
            assert img.size == (c["width"], c["height"])
        assert c["issue"]["actual"]
        if c["defect"] == "none":
            assert c["ground_truth"] == [] and c["expected"] == "not_visible"
        else:
            assert c["ground_truth"] and c["expected"] == "found"
        for g in c["ground_truth"]:
            assert 0 <= g["x"] and 0 <= g["y"] and g["width"] > 0 and g["height"] > 0
            assert g["x"] + g["width"] <= 1 and g["y"] + g["height"] <= 1


def test_error_toast_pixels_are_inside_ground_truth(dataset):
    # 정답 박스가 실제로 그려진 결함 위치와 맞는지(라벨 오류 방지): 토스트 중심 픽셀은 빨강 계열
    m = load_manifest(dataset)
    for c in [c for c in m["cases"] if c["defect"] == "error_toast"]:
        g = c["ground_truth"][0]
        with Image.open(dataset / c["image"]) as img:
            cx = int((g["x"] + g["width"] * 0.05) * c["width"])
            cy = int((g["y"] + g["height"] / 2) * c["height"])
            r, gg, b = img.convert("RGB").getpixel((cx, cy))
        assert r > 180 and gg < 90 and b < 90, (c["case_id"], (r, gg, b))


def test_dataset_does_not_overwrite_existing(dataset):
    with pytest.raises(FileExistsError):
        make_dataset(dataset, seed=7)


# ---------------------------------------------------------------- 실행기 (가짜 제공자)

class OracleProvider:
    """테스트 전용: 이미지 해시로 정답을 찾아, 정답 박스를 found로 돌려준다(가로 shift 비율만큼 밀 수 있음)."""

    external = True

    def __init__(self, manifest, shift=0.0, name="oracle"):
        self.name = name
        self.by_hash = {c["sha256"]: c for c in manifest["cases"]}
        self.shift = shift
        self.calls = 0

    def analyze(self, req):
        self.calls += 1
        case = self.by_hash[hashlib.sha256(req.images[0].data).hexdigest()]
        findings = [
            {"image_id": "img-1", "status": "found", "label": case["defect"],
             "box": {**g, "x": g["x"] + g["width"] * self.shift}}
            for g in case["ground_truth"]
        ] or [{"image_id": "img-1", "status": "not_visible", "label": "없음"}]
        return json.dumps({"findings": findings})


class GarbageProvider:
    name = "garbage"
    external = True

    def analyze(self, req):
        return json.dumps({"findings": [{"image_id": "img-1", "status": "found", "label": "x", "box": {"x": 300, "y": 10, "width": 50, "height": 50}}]})


def test_runner_oracle_scores_perfect(dataset):
    m = load_manifest(dataset)
    rep = run_eval(dataset, OracleProvider(m), allow_external=True)
    s = rep["summary"]
    assert s["errors"] == 0 and s["detection_rate"] == 1.0 and math.isclose(s["mean_iou"], 1.0)
    assert s["negative_accuracy"] == 1.0 and s["false_positives"] == 0


def test_runner_half_shift_gives_iou_one_third(dataset):
    m = load_manifest(dataset)
    rep = run_eval(dataset, OracleProvider(m, shift=0.5), allow_external=True)
    s = rep["summary"]
    assert s["detection_rate"] == 0.0
    # 오른쪽 경계를 넘는 박스는 검증기가 버리므로 그 경우 IoU 0 — 1/3 이하여야 하고, 남은 건 정확히 1/3
    ious = [i for c in rep["cases"] if c["kind"] == "positive" for i in c["best_ious"]]
    assert all(math.isclose(i, 1 / 3, abs_tol=1e-6) or i == 0 for i in ious)
    assert any(math.isclose(i, 1 / 3, abs_tol=1e-6) for i in ious)


def test_runner_counts_rejected_findings(dataset):
    rep = run_eval(dataset, GarbageProvider(), allow_external=True)
    s = rep["summary"]
    assert s["rejected_findings"] == s["cases"] and s["detection_rate"] == 0.0


def test_runner_refuses_external_without_flag(dataset):
    m = load_manifest(dataset)
    oracle = OracleProvider(m)
    rep = run_eval(dataset, oracle, allow_external=False)
    assert oracle.calls == 0 and rep["summary"]["measured"] == 0
    assert "외부" in rep["cases"][0]["error"]


def test_runner_with_none_provider_is_unmeasured(dataset):
    rep = run_eval(dataset, NoneProvider(), allow_external=False)
    assert rep["summary"]["measured"] == 0 and rep["summary"]["detection_rate"] is None
    md = to_markdown(rep)
    assert "측정되지 않음" in md and "none" in md


def test_report_markdown_has_date_provider_dataset_and_numbers(dataset):
    m = load_manifest(dataset)
    rep = run_eval(dataset, OracleProvider(m), allow_external=True)
    md = to_markdown(rep)
    for must in ("oracle", rep["dataset"]["manifest_sha256"][:12], "탐지 성공률", "100.0%", "평균 IoU", "1.000", "실행 일시"):
        assert must in md, must
    json.dumps(rep, ensure_ascii=False)


def test_cli_survives_cp949_console(dataset, tmp_path):
    # 회귀: Windows 기본 콘솔 인코딩에서 보고서 출력 중 UnicodeEncodeError로 죽던 문제
    import os
    import subprocess
    import sys
    from pathlib import Path

    env = {**os.environ, "PYTHONIOENCODING": "cp949"}
    backend = Path(__file__).resolve().parents[1]
    r = subprocess.run(
        [sys.executable, "-m", "defectlens.eval", "run", "--dataset", str(dataset), "--out", str(tmp_path / "out")],
        cwd=backend, env=env, capture_output=True, timeout=120,
    )
    assert r.returncode == 0, r.stderr.decode("cp949", "replace")
    files = sorted((tmp_path / "out").iterdir())
    assert [f.suffix for f in files] == [".json", ".md"]
    assert "측정되지 않음" in files[1].read_text(encoding="utf-8")


@pytest.mark.parametrize("cols,rows", [(1, 4), (2, 2), (2, 3)])
def test_overlap_moves_card_onto_its_pair_only(cols, rows):
    # 회귀: 2열 배치에서 겹친 짝을 같은 열의 위 카드가 아니라 앞 순번 카드로 기록해 정답 박스가 틀렸던 문제
    w, h, gap = 400, 300, 20
    cards = [Rect(c * (w + gap), r * (h + gap), c * (w + gap) + w, r * (h + gap) + h) for r in range(rows) for c in range(cols)]
    for idx in range(1, len(cards)):
        for frac in (0.35, 0.55):
            prev_idx, moved = overlap_pair(cards, idx, cols, frac)
            others = [i for i, c in enumerate(cards) if i not in (idx,) and _intersects(c, moved)]
            assert others == [prev_idx], (cols, idx, frac, others)


def test_runner_with_anthropic_provider_pixel_round_trip_and_usage(dataset):
    """실제 제공자 코드 경로(이미지 리사이즈 → 픽셀 응답 → 0~1 변환 → 채점)를 가짜 클라이언트로 끝까지 통과시킨다.
    가짜 클라이언트는 정답 박스를 '보낸 이미지 기준 정수 픽셀'로 돌려준다. 네트워크 없음."""
    from types import SimpleNamespace

    from defectlens.ai.anthropic_provider import AnthropicProvider, resized_size

    cases = iter(load_manifest(dataset)["cases"])

    class Client:
        def __init__(self):
            self.messages = self

        def create(self, **params):
            case = next(cases)
            sw, sh = resized_size(case["width"], case["height"])
            assert f"img-1 ({sw}×{sh}px)" in params["messages"][0]["content"][-1]["text"]
            findings = [
                {"image_id": "img-1", "status": "found", "label": case["defect"], "reason": "", "confidence": 1.0,
                 "box": {"x": round(g["x"] * sw), "y": round(g["y"] * sh), "width": round(g["width"] * sw), "height": round(g["height"] * sh)}}
                for g in case["ground_truth"]
            ] or [{"image_id": "img-1", "status": "not_visible", "label": "없음", "reason": "", "confidence": 1.0, "box": None}]
            text = json.dumps({"schema_version": "1", "summary": "", "findings": findings})
            return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=text)],
                                   usage=SimpleNamespace(input_tokens=1000, output_tokens=100))

    rep = run_eval(dataset, AnthropicProvider(Client(), model="claude-haiku-5-5", effort="low"), allow_external=True)
    s = rep["summary"]
    assert s["errors"] == 0 and s["detection_rate"] == 1.0 and s["mean_iou"] > 0.95
    assert s["negative_accuracy"] == 1.0
    n = s["cases"]
    assert rep["model"] == "claude-haiku-5-5" and rep["usage"]["calls"] == n
    assert rep["usage"]["input_tokens"] == 1000 * n
    md = to_markdown(rep)
    assert "claude-haiku-5-5" in md and "청구액 아님" in md
