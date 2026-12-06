"""Gemini 제공자 테스트 — 가짜 클라이언트만 쓴다(네트워크·API 키 없음, 과금 없음).

실제 모델 응답 품질(IoU)은 `python -m defectlens.eval run --provider gemini` 실측으로만 확인한다.
"""

import io
import json
from types import SimpleNamespace

import pytest
from PIL import Image

from defectlens.ai.gate import SendGate
from defectlens.ai.gemini_provider import (
    DEFAULT_MODEL,
    PRIVACY_NOTE,
    RATE_LIMIT_RETRIES,
    GeminiProvider,
    box2d_to_ratio,
)
from defectlens.ai.prompt import SYSTEM_PROMPT_BOX2D, SYSTEM_PROMPT_DESIGN_BOX2D
from defectlens.ai.provider import (
    AIUnavailableError,
    AnalysisImage,
    AnalysisRequest,
    IssueContext,
    get_provider,
    run_analysis,
)
from defectlens.core.config import Settings


def png(w, h):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (240, 240, 240)).save(buf, format="PNG")
    return buf.getvalue()


def req(w=800, h=600):
    return AnalysisRequest(
        images=(AnalysisImage("img-1", "image/png", png(w, h), w, h),),
        issue=IssueContext(title="결제 버튼 겹침", actual="결제 버튼이 배너에 가려짐"),
    )


def design_req():
    ref = AnalysisImage("ref-1", "image/png", png(400, 800), 400, 800)
    cap = AnalysisImage("img-1", "image/png", png(400, 800), 400, 800)
    return AnalysisRequest(images=(ref, cap), issue=IssueContext(), mode="design", reference_id="ref-1")


def reply(payload, finish="FinishReason.STOP", block=None):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(
        text=text,
        candidates=[SimpleNamespace(finish_reason=finish)],
        prompt_feedback=None if block is None else SimpleNamespace(block_reason=block),
        usage_metadata=SimpleNamespace(prompt_token_count=1300, candidates_token_count=120, thoughts_token_count=80),
    )


def finding(box_2d, image_id="img-1", status="found"):
    return {"schema_version": "1", "summary": "s", "findings": [
        {"image_id": image_id, "status": status, "label": "겹침", "reason": "r", "confidence": 0.9, "box_2d": box_2d}
    ]}


class FakeClient:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []
        self.models = self

    def generate_content(self, **params):
        self.calls.append(params)
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


class ApiError(Exception):
    def __init__(self, code, msg="secret-request-body AIzaFAKEKEY"):
        super().__init__(msg)
        self.code = code


def test_registered_and_default_model(monkeypatch):
    monkeypatch.delenv("DEFECTLENS_GEMINI_MODEL", raising=False)
    p = get_provider("gemini")
    assert isinstance(p, GeminiProvider) and p.external and p.model == DEFAULT_MODEL
    assert Settings.from_env.__func__  # 설정 경로는 아래에서 확인


def test_settings_accepts_gemini(monkeypatch):
    monkeypatch.setenv("DEFECTLENS_AI_PROVIDER", "Gemini")
    assert Settings.from_env().ai_provider == "gemini"


def test_bad_thinking_level_fails_fast():
    with pytest.raises(ValueError):
        GeminiProvider(FakeClient(), thinking="extreme")


def test_box2d_converted_to_ratio():
    out = json.loads(box2d_to_ratio(json.dumps(finding([100, 200, 300, 600]))))
    box = out["findings"][0]["box"]
    assert "box_2d" not in out["findings"][0]
    assert box == pytest.approx({"x": 0.2, "y": 0.1, "width": 0.4, "height": 0.2})


def test_null_box_kept_null_and_garbage_passed_to_validator():
    assert json.loads(box2d_to_ratio(json.dumps(finding(None))))["findings"][0]["box"] is None
    assert json.loads(box2d_to_ratio(json.dumps(finding([1, 2, 3]))))["findings"][0]["box"] == [1, 2, 3]
    assert box2d_to_ratio("not json") == "not json"


def test_end_to_end_found_box_passes_validation():
    p = GeminiProvider(FakeClient(reply(finding([100, 200, 300, 600]))))
    out = run_analysis(p, req(), allow_external=True)
    assert out.result.ok and len(out.result.findings) == 1
    f = out.result.findings[0]
    assert (f.box.x, f.box.y) == pytest.approx((0.2, 0.1))
    assert p.last_usage.input_tokens == 1300 and p.last_usage.output_tokens == 200  # 생각 토큰도 출력으로 셈
    assert p.last_usage.cost_usd() is None  # 단가 미확인 → 금액 안 만듦


@pytest.mark.parametrize("bad", [[0, 0, 500, 1200], [600, 100, 300, 400]])
def test_out_of_range_or_flipped_box_rejected_not_corrected(bad):
    p = GeminiProvider(FakeClient(reply(finding(bad))))
    out = run_analysis(p, req(), allow_external=True)
    assert not out.result.findings and out.result.rejected


def test_request_shape_ticket():
    client = FakeClient(reply(finding(None, status="not_visible")))
    p = GeminiProvider(client, model="gemini-test", thinking="low")
    run_analysis(p, req(), allow_external=True)
    params = client.calls[0]
    assert params["model"] == "gemini-test"
    cfg = params["config"]
    assert cfg["system_instruction"] == SYSTEM_PROMPT_BOX2D
    assert cfg["response_mime_type"] == "application/json" and "box_2d" in json.dumps(cfg["response_json_schema"])
    assert cfg["thinking_config"] == {"thinking_level": "low"}
    parts = params["contents"][0]["parts"]
    assert parts[0] == {"text": "이미지 img-1:"} and parts[1]["inline_data"]["mime_type"] == "image/png"
    assert "800×600px" in parts[-1]["text"]  # 원본 크기 그대로(리사이즈 없음)


def test_request_shape_design_and_reference_marks_rejected():
    client = FakeClient(reply(finding([0, 0, 100, 100], image_id="ref-1")))
    p = GeminiProvider(client)
    out = run_analysis(p, design_req(), allow_external=True)
    cfg = client.calls[0]["config"]
    assert cfg["system_instruction"] == SYSTEM_PROMPT_DESIGN_BOX2D and "thinking_config" not in cfg
    texts = [x["text"] for x in client.calls[0]["contents"][0]["parts"] if "text" in x]
    assert texts[0] == "기준 시안 ref-1:" and texts[1] == "확인할 캡쳐 img-1:"
    assert not out.result.findings and out.result.rejected  # 시안 위 표시는 거부


def test_external_disabled_makes_no_call():
    client = FakeClient()
    with pytest.raises(AIUnavailableError):
        run_analysis(GeminiProvider(client), req(), allow_external=False)
    assert client.calls == []


def test_rate_limit_retried_then_succeeds():
    waits = []
    client = FakeClient(ApiError(429), reply(finding(None, status="not_visible")))
    p = GeminiProvider(client, sleep=waits.append)
    assert run_analysis(p, req(), allow_external=True).result.ok
    assert len(client.calls) == 2 and len(waits) == 1


def test_rate_limit_gives_up_after_retries():
    waits = []
    client = FakeClient(*[ApiError(429) for _ in range(RATE_LIMIT_RETRIES + 1)])
    with pytest.raises(AIUnavailableError, match="한도"):
        run_analysis(GeminiProvider(client, sleep=waits.append), req(), allow_external=True)
    assert len(waits) == RATE_LIMIT_RETRIES


@pytest.mark.parametrize("code,expect", [(403, "인증"), (404, "모델"), (500, "HTTP 500")])
def test_errors_do_not_leak_exception_body(code, expect):
    with pytest.raises(AIUnavailableError) as e:
        run_analysis(GeminiProvider(FakeClient(ApiError(code))), req(), allow_external=True)
    assert expect in str(e.value) and "AIza" not in str(e.value) and "secret" not in str(e.value)


@pytest.mark.parametrize(
    "resp,expect",
    [
        (reply("{}", block="SAFETY"), "차단"),
        (reply("{}", finish="FinishReason.MAX_TOKENS"), "잘렸"),
        (reply("{}", finish="FinishReason.SAFETY"), "정상 종료"),
        (reply(""), "텍스트"),
    ],
)
def test_abnormal_responses_are_errors_not_empty_results(resp, expect):
    with pytest.raises(AIUnavailableError, match=expect):
        run_analysis(GeminiProvider(FakeClient(resp)), req(), allow_external=True)


def test_gate_prepare_shows_privacy_note_without_calling():
    client = FakeClient()
    gate = SendGate(GeminiProvider(client), external_enabled=True)
    prepared = gate.prepare(req())
    assert client.calls == []
    assert PRIVACY_NOTE in prepared.summary["estimate"]["note"]
