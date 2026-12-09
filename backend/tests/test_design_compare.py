"""시안 비교(design) 모드 테스트: 시안+캡쳐 데이터셋 · 요청 검사 · 프롬프트 · 실행기 (실제 AI 호출 없음)."""

import hashlib
import json
import math
from types import SimpleNamespace

import pytest
from PIL import Image

from defectlens.ai.prompt import SYSTEM_PROMPT, SYSTEM_PROMPT_DESIGN, SYSTEM_PROMPT_DESIGN_PIXEL, build_prompt
from defectlens.ai.provider import (
    AnalysisImage,
    AnalysisRequest,
    InvalidAnalysisRequest,
    IssueContext,
    check_request,
    run_analysis,
)
from defectlens.eval.__main__ import main as cli
from defectlens.eval.dataset import BUTTON_ALT, DESIGN_DEFECTS, HEADER_ALT, load_manifest, make_design_dataset
from defectlens.eval.runner import run_eval

BLUE = (37, 99, 235)


@pytest.fixture(scope="module")
def design(tmp_path_factory):
    out = tmp_path_factory.mktemp("design")
    make_design_dataset(out)
    return out


def _px(path, case, gx, gy):
    """0~1 좌표 → 그 이미지의 픽셀 색"""
    with Image.open(path) as im:
        return im.convert("RGB").getpixel((min(int(gx * case["width"]), case["width"] - 1), min(int(gy * case["height"]), case["height"] - 1)))


def _center(g):
    return g["x"] + g["width"] / 2, g["y"] + g["height"] / 2


# ---------------------------------------------------------------- 데이터셋

def test_design_dataset_shape(design):
    m = load_manifest(design)
    assert m["kind"] == "design" and len(m["cases"]) == 24
    pos = [c for c in m["cases"] if c["ground_truth"]]
    neg = [c for c in m["cases"] if not c["ground_truth"]]
    assert len(pos) == 16 and len(neg) == 8
    assert {c["defect"] for c in pos} == set(DESIGN_DEFECTS)
    # 모든 사례에 같은 일반 문장(결함별 단서 없음)
    assert len({json.dumps(c["issue"], ensure_ascii=False) for c in m["cases"]}) == 1


def test_design_dataset_files_hashes_and_benign_difference(design):
    for c in load_manifest(design)["cases"]:
        ref, cap = (design / c["reference"]).read_bytes(), (design / c["image"]).read_bytes()
        assert hashlib.sha256(ref).hexdigest() == c["reference_sha256"]
        assert hashlib.sha256(cap).hexdigest() == c["sha256"]
        # 결함 없는 쌍도 글자(데이터) 차이 때문에 같은 이미지가 아니다
        assert ref != cap, c["case_id"]
        for g in c["ground_truth"]:
            assert 0 <= g["x"] and g["x"] + g["width"] <= 1 and 0 <= g["y"] and g["y"] + g["height"] <= 1


def test_design_dataset_is_deterministic(design, tmp_path):
    a = load_manifest(design)
    b = make_design_dataset(tmp_path)
    assert [(c["sha256"], c["reference_sha256"]) for c in a["cases"]] == [(c["sha256"], c["reference_sha256"]) for c in b["cases"]]


def test_design_ground_truth_pixels_match_the_defect(design):
    """정답 박스 중심 픽셀이 '시안은 원래 색, 캡쳐는 결함 색'인지 — 라벨이 실제 그림과 맞는지 확인."""
    for c in load_manifest(design)["cases"]:
        if not c["ground_truth"]:
            continue
        cx, cy = _center(c["ground_truth"][0])
        d = c["defect"]
        if d == "button_color":
            g = c["ground_truth"][0]
            x = g["x"] + g["width"] * 0.1  # 가운데 흰 글자 막대를 피해서
            assert _px(design / c["reference"], c, x, cy) == BLUE and _px(design / c["image"], c, x, cy) == BUTTON_ALT, c["case_id"]
        elif d == "header_color":
            # 중심에 글자 막대가 걸릴 수 있어 아래쪽 1/4 지점을 본다
            g = c["ground_truth"][0]
            y = g["y"] + g["height"] * 0.85
            assert _px(design / c["reference"], c, cx, y) == BLUE and _px(design / c["image"], c, cx, y) == HEADER_ALT, c["case_id"]
        elif d == "missing_button":
            g = c["ground_truth"][0]
            x = g["x"] + g["width"] * 0.1  # 버튼 글자(가운데 흰 막대)를 피해서
            assert _px(design / c["reference"], c, x, cy) == BLUE and _px(design / c["image"], c, x, cy) != BLUE, c["case_id"]
        elif d == "button_shift":
            g = c["ground_truth"][0]
            x = g["x"] + g["width"] * 0.1
            # 캡쳐는 올라간 자리에 버튼, 시안의 같은 자리는 버튼이 아님(0.6배 이상 이동)
            assert _px(design / c["image"], c, x, cy) == BLUE and _px(design / c["reference"], c, x, cy) != BLUE, c["case_id"]


# ---------------------------------------------------------------- 요청 검사

def _img(image_id, w=100, h=200):
    return AnalysisImage(image_id, "image/png", b"x", w, h)


def test_check_request_design_rules():
    issue = IssueContext()
    check_request(AnalysisRequest((_img("ref-1"), _img("img-1")), issue, mode="design", reference_id="ref-1"))
    with pytest.raises(InvalidAnalysisRequest, match="기준 시안 1장"):
        check_request(AnalysisRequest((_img("img-1"),), issue, mode="design", reference_id="ref-1"))
    with pytest.raises(InvalidAnalysisRequest, match="기준 시안 1장"):
        check_request(AnalysisRequest((_img("ref-1"), _img("img-1")), issue, mode="design", reference_id="nope"))
    with pytest.raises(InvalidAnalysisRequest, match="design"):
        check_request(AnalysisRequest((_img("img-1"),), issue, reference_id="img-1"))
    with pytest.raises(InvalidAnalysisRequest, match="분석 방식"):
        check_request(AnalysisRequest((_img("img-1"),), issue, mode="figma"))


class _Fixed:
    name = "fixed"
    external = False

    def __init__(self, findings):
        self.findings = findings

    def analyze(self, req):
        return json.dumps({"findings": self.findings})


def test_marks_on_reference_are_rejected_and_capture_marks_kept():
    box = {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}
    req = AnalysisRequest((_img("ref-1"), _img("img-1")), IssueContext(), mode="design", reference_id="ref-1")
    out = run_analysis(_Fixed([
        {"image_id": "ref-1", "status": "found", "label": "시안 위 표시", "box": box},
        {"image_id": "img-1", "status": "found", "label": "버튼 색", "box": box},
    ]), req, allow_external=False)
    assert [f.image_id for f in out.result.findings] == ["img-1"]
    assert len(out.result.rejected) == 1


# ---------------------------------------------------------------- 프롬프트

def test_design_prompt_lists_reference_and_capture_and_keeps_ticket_mode_unchanged():
    issue = IssueContext(title="시안 대비 확인", expected="결제 버튼은 파란색")
    req = AnalysisRequest((_img("ref-1", 390, 844), _img("img-1", 1080, 2340)), issue, mode="design", reference_id="ref-1")
    p = build_prompt(req)
    assert p.system == SYSTEM_PROMPT_DESIGN
    assert "기준 시안: ref-1 (390×844px) — 표시하지 않음" in p.user and "확인할 캡쳐: img-1 (1080×2340px)" in p.user
    assert "기대 결과(기획): 결제 버튼은 파란색" in p.user
    px = build_prompt(req, sizes={"ref-1": (390, 844), "img-1": (540, 1170)})
    assert px.system == SYSTEM_PROMPT_DESIGN_PIXEL and "img-1 (540×1170px)" in px.user
    # 결함이 아닌 차이(데이터) 지시와 '시안: / 실제:' 설명 형식이 들어 있어야 함
    for must in ("실제 데이터", "시안: … / 실제: …", "빈 배열"):
        assert must in SYSTEM_PROMPT_DESIGN
    # 12-09: 기획서가 있으면 숫자·문구도 '기획서 규칙'으로는 확인(데이터 제외 규칙의 예외), 시안과 다르다는 것만으로는 결함 아님
    for must in ("기획서 규칙 확인", "시안 값과 다르다는 것만으로는 결함이 아닙니다", "시안 비교 기준(요소 누락·추가, 색, 위치)은 그대로", "기획서: … / 실제: …", "규칙을 적용할 수 없으면 결함으로 보지 않습니다"):
        assert must in SYSTEM_PROMPT_DESIGN and must in SYSTEM_PROMPT_DESIGN_PIXEL
    # 기존 티켓 모드는 그대로
    t = build_prompt(AnalysisRequest((_img("img-1"),), issue))
    assert t.system == SYSTEM_PROMPT and "기준 시안" not in t.user


def test_anthropic_params_tag_each_image_in_design_mode():
    from defectlens.ai.anthropic_provider import AnthropicProvider

    png = Image.new("RGB", (100, 200), BLUE)
    import io

    buf = io.BytesIO()
    png.save(buf, format="PNG")
    data = buf.getvalue()
    req = AnalysisRequest(
        (AnalysisImage("ref-1", "image/png", data, 100, 200), AnalysisImage("img-1", "image/png", data, 100, 200)),
        IssueContext(), mode="design", reference_id="ref-1",
    )
    params, sizes = AnthropicProvider(object(), model="claude-haiku-5-5").build_params(req)
    content = params["messages"][0]["content"]
    texts = [c["text"] for c in content if c["type"] == "text"]
    assert texts[0] == "기준 시안 ref-1:" and texts[1] == "확인할 캡쳐 img-1:"
    assert [c["type"] for c in content[:4]] == ["text", "image", "text", "image"]
    assert params["system"] == SYSTEM_PROMPT_DESIGN_PIXEL and set(sizes) == {"ref-1", "img-1"}


# ---------------------------------------------------------------- 실행기

class DesignOracle:
    """테스트 전용: 캡쳐 해시로 정답을 찾아 정답 박스를 found로. on_reference=True면 시안 위에 그린다(전부 거부돼야 함)."""

    external = True

    def __init__(self, manifest, on_reference=False):
        self.name = "design-oracle"
        self.by_hash = {c["sha256"]: c for c in manifest["cases"]}
        self.on_reference = on_reference
        self.seen = []

    def analyze(self, req):
        assert req.mode == "design" and [i.image_id for i in req.images] == ["ref-1", "img-1"]
        case = self.by_hash[hashlib.sha256(req.images[1].data).hexdigest()]
        self.seen.append(case["case_id"])
        target = "ref-1" if self.on_reference else "img-1"
        return json.dumps({"findings": [{"image_id": target, "status": "found", "label": case["defect"], "box": g} for g in case["ground_truth"]]})


def test_runner_design_oracle_is_perfect(design):
    m = load_manifest(design)
    oracle = DesignOracle(m)
    rep = run_eval(design, oracle, allow_external=True)
    s = rep["summary"]
    assert s["errors"] == 0 and s["detection_rate"] == 1.0 and math.isclose(s["mean_iou"], 1.0)
    assert s["negative_accuracy"] == 1.0 and s["false_positives"] == 0
    assert rep["dataset"]["kind"] == "design" and len(oracle.seen) == 24
    assert set(rep["by_defect"]) == set(DESIGN_DEFECTS) | {"none"}


def test_runner_design_marks_on_reference_score_nothing(design):
    rep = run_eval(design, DesignOracle(load_manifest(design), on_reference=True), allow_external=True)
    s = rep["summary"]
    assert s["detection_rate"] == 0.0 and s["rejected_findings"] == 16


def test_runner_design_refuses_external_without_flag(design):
    oracle = DesignOracle(load_manifest(design))
    rep = run_eval(design, oracle, allow_external=False)
    assert rep["summary"]["errors"] == 24 and oracle.seen == []


def test_cli_make_design(tmp_path, capsys):
    assert cli(["make", "--kind", "design", "--out", str(tmp_path / "d")]) == 0
    assert load_manifest(tmp_path / "d")["kind"] == "design"
    assert "[design]" in capsys.readouterr().out
    assert cli(["make", "--out", str(tmp_path / "t")]) == 0
    assert load_manifest(tmp_path / "t")["seed"] == 7 and "kind" not in load_manifest(tmp_path / "t")
