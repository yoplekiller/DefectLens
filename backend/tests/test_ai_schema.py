"""AI 응답 스키마 검증기 테스트 (AI 호출 없음, 잘못된 응답 픽스처 기반)."""

import json
import math

import pytest

from defectlens.ai.schema import (
    MAX_FINDINGS,
    MAX_LABEL,
    MAX_RAW_CHARS,
    MAX_REASON,
    ImageRef,
    validate_ai_response,
)

IMAGES = {"img-1": ImageRef(1080, 2340), "img-2": ImageRef(1920, 1080)}


def finding(**over):
    base = {
        "image_id": "img-1",
        "status": "found",
        "label": "로그인 버튼 미노출",
        "box": {"x": 0.1, "y": 0.2, "width": 0.3, "height": 0.1},
    }
    base.update(over)
    return {k: v for k, v in base.items() if v is not ...}


def run(findings=None, **top):
    body = {"findings": findings if findings is not None else [finding()], **top}
    return validate_ai_response(json.dumps(body, ensure_ascii=False), IMAGES)


def rejected_reasons(result):
    return [r for rej in result.rejected for r in rej.reasons]


# ---- 정상 ----

def test_valid_response_passes_through():
    r = run([finding(reason="버튼 영역이 비어 있음", confidence=0.8)], summary="1건")
    assert r.ok and r.error is None
    assert r.rejected == [] and r.warnings == []
    f = r.findings[0]
    assert (f.image_id, f.status, f.label, f.reason, f.confidence) == ("img-1", "found", "로그인 버튼 미노출", "버튼 영역이 비어 있음", 0.8)
    assert (f.box.x, f.box.y, f.box.width, f.box.height) == (0.1, 0.2, 0.3, 0.1)
    assert r.summary == "1건"


def test_uncertain_with_box_keeps_box_and_without_box_is_allowed():
    r = run([finding(status="uncertain"), finding(status="uncertain", box=...)])
    assert [f.status for f in r.findings] == ["uncertain", "uncertain"]
    assert r.findings[0].box is not None and r.findings[1].box is None


def test_not_visible_without_box():
    r = run([finding(status="not_visible", box=..., label="에러 토스트")])
    assert r.findings[0].status == "not_visible" and r.findings[0].box is None
    assert r.warnings == []


def test_empty_findings_is_valid():
    r = run([])
    assert r.ok and r.findings == []


def test_status_case_and_spaces_normalized():
    r = run([finding(status=" Found ")])
    assert r.findings[0].status == "found"


# ---- 상태와 영역의 모순 ----

def test_found_without_box_is_rejected():
    r = run([finding(box=...)])
    assert r.findings == []
    assert r.rejected[0].index == 0
    assert any("found" in m and "box" in m for m in r.rejected[0].reasons)


def test_found_with_null_box_is_rejected():
    assert run([finding(box=None)]).findings == []


def test_not_visible_with_box_drops_box_with_warning():
    r = run([finding(status="not_visible")])
    assert r.findings[0].box is None
    assert any("not_visible" in w for w in r.warnings)


def test_unknown_status_rejected():
    r = run([finding(status="maybe")])
    assert r.findings == [] and any("status" in m for m in rejected_reasons(r))


# ---- 좌표 ----

@pytest.mark.parametrize(
    "box,why",
    [
        ({"x": -0.1, "y": 0.2, "width": 0.3, "height": 0.1}, "x"),
        ({"x": 0.1, "y": 1.2, "width": 0.3, "height": 0.1}, "y"),
        ({"x": 0.9, "y": 0.2, "width": 0.3, "height": 0.1}, "x+width"),
        ({"x": 0.1, "y": 0.95, "width": 0.3, "height": 0.1}, "y+height"),
        ({"x": 0.1, "y": 0.2, "width": 0, "height": 0.1}, "width"),
        ({"x": 0.1, "y": 0.2, "width": 0.3, "height": -0.1}, "height"),
        ({"x": 120, "y": 300, "width": 200, "height": 100}, "x"),  # 픽셀 좌표를 보낸 경우
        ({"x": "0.1", "y": 0.2, "width": 0.3, "height": 0.1}, "x"),
        ({"x": True, "y": 0.2, "width": 0.3, "height": 0.1}, "x"),
        ({"x": 0.1, "y": 0.2, "width": 0.3}, "height"),
        ([0.1, 0.2, 0.3, 0.1], "box"),
    ],
)
def test_bad_boxes_are_rejected_not_clamped(box, why):
    r = run([finding(box=box)])
    assert r.findings == [], box
    assert any(why in m for m in rejected_reasons(r)), (box, rejected_reasons(r))


def test_non_finite_numbers_rejected():
    raw = '{"findings":[{"image_id":"img-1","status":"found","label":"a","box":{"x":NaN,"y":0.1,"width":0.1,"height":Infinity}}]}'
    r = validate_ai_response(raw, IMAGES)
    assert r.findings == [] and r.rejected


def test_float_rounding_overshoot_is_snapped_to_edge():
    # 0.7 + 0.30000001 = 1.00000001 같은 부동소수 오차는 거부하지 않고 경계로 맞춘다
    r = run([finding(box={"x": 0.7, "y": 0.0, "width": 0.305, "height": 1.004})])
    b = r.findings[0].box
    assert math.isclose(b.x + b.width, 1.0) and math.isclose(b.y + b.height, 1.0)
    assert any("경계" in w for w in r.warnings)


def test_box_smaller_than_two_pixels_rejected():
    # img-1 폭 1080px → 0.001 = 1.08px
    r = run([finding(box={"x": 0.5, "y": 0.5, "width": 0.001, "height": 0.1})])
    assert r.findings == [] and any("px" in m for m in rejected_reasons(r))


def test_full_image_box_is_allowed():
    r = run([finding(box={"x": 0, "y": 0, "width": 1, "height": 1})])
    assert r.findings[0].box.width == 1


# ---- image_id ----

def test_unknown_image_id_rejected():
    r = run([finding(image_id="img-9")])
    assert r.findings == [] and any("image_id" in m for m in rejected_reasons(r))


def test_missing_image_id_with_single_image_still_rejected():
    r = validate_ai_response(json.dumps({"findings": [finding(image_id=...)]}), {"img-1": ImageRef(100, 100)})
    assert r.findings == [] and any("image_id" in m for m in rejected_reasons(r))


def test_second_image_uses_its_own_size_for_pixel_check():
    # img-2 폭 1920px → 0.001 = 1.92px → 거부, 0.002 = 3.84px → 통과
    r = run([finding(image_id="img-2", box={"x": 0.1, "y": 0.1, "width": 0.002, "height": 0.1})])
    assert len(r.findings) == 1


# ---- 문자열 ----

def test_label_required_and_non_empty():
    for bad in (..., "", "   ", 123, None):
        r = run([finding(label=bad)])
        assert r.findings == [], bad
        assert any("label" in m for m in rejected_reasons(r))


def test_long_label_and_reason_truncated_with_warning():
    r = run([finding(label="가" * (MAX_LABEL + 50), reason="나" * (MAX_REASON + 50))])
    f = r.findings[0]
    assert len(f.label) == MAX_LABEL and f.label.endswith("…")
    assert len(f.reason) == MAX_REASON
    assert len([w for w in r.warnings if "잘랐" in w]) == 2


def test_control_characters_removed_but_newline_kept():
    r = run([finding(label="버튼\x00\x1b[31m 오류", reason="줄1\n줄2\x07")])
    assert r.findings[0].label == "버튼[31m 오류"
    assert r.findings[0].reason == "줄1\n줄2"


def test_invalid_optional_fields_are_dropped_not_fatal():
    r = run([finding(confidence=1.5, reason=42)])
    f = r.findings[0]
    assert f.confidence is None and f.reason is None
    assert any("confidence" in w for w in r.warnings) and any("reason" in w for w in r.warnings)


# ---- 응답 전체 ----

def test_partial_acceptance_keeps_good_findings():
    r = run([finding(), finding(status="maybe"), finding(image_id="img-2", label="두 번째")])
    assert [f.label for f in r.findings] == ["로그인 버튼 미노출", "두 번째"]
    assert [rej.index for rej in r.rejected] == [1]


def test_too_many_findings_keeps_first_n_with_warning():
    r = run([finding(label=f"항목{i}") for i in range(MAX_FINDINGS + 5)])
    assert len(r.findings) == MAX_FINDINGS
    assert any(str(MAX_FINDINGS) in w for w in r.warnings)


def test_finding_must_be_object():
    r = run(["문자열", None, finding()])
    assert len(r.findings) == 1 and [x.index for x in r.rejected] == [0, 1]


@pytest.mark.parametrize(
    "raw,why",
    [
        ("", "비어"),
        ("   ", "비어"),
        ("죄송합니다. 이미지를 분석할 수 없습니다.", "JSON"),
        ('{"findings": [', "JSON"),
        ("[]", "객체"),
        ('{"result": []}', "findings"),
        ('{"findings": {"image_id": "img-1"}}', "findings"),
        ('{"schema_version": "2", "findings": []}', "schema_version"),
    ],
)
def test_unusable_responses_fail_whole(raw, why):
    r = validate_ai_response(raw, IMAGES)
    assert not r.ok and r.findings == []
    assert why in r.error, r.error


def test_too_large_response_rejected_before_parsing():
    r = validate_ai_response('{"findings": []}' + " " * (MAX_RAW_CHARS + 1), IMAGES)
    assert not r.ok and "너무 큽니다" in r.error


def test_json_in_markdown_fence_is_accepted():
    body = json.dumps({"findings": [finding()]}, ensure_ascii=False)
    r = validate_ai_response(f"분석 결과입니다.\n```json\n{body}\n```\n참고하세요.", IMAGES)
    assert r.ok and len(r.findings) == 1


def test_json_surrounded_by_prose_is_accepted():
    body = json.dumps({"findings": [finding()]}, ensure_ascii=False)
    r = validate_ai_response(f"결과: {body} 이상입니다.", IMAGES)
    assert r.ok and len(r.findings) == 1


def test_schema_version_1_accepted():
    assert run(schema_version="1").ok


def test_no_images_means_every_finding_rejected():
    r = validate_ai_response(json.dumps({"findings": [finding()]}), {})
    assert r.ok and r.findings == [] and r.rejected


def test_result_is_json_serializable_for_api():
    r = run([finding(), finding(status="maybe")])
    data = r.to_dict()
    json.dumps(data)
    assert data["findings"][0]["box"] == {"x": 0.1, "y": 0.2, "width": 0.3, "height": 0.1}
    assert data["rejected"][0]["index"] == 1
