"""Anthropic 제공자 테스트 — 가짜 클라이언트만 쓴다(네트워크·API 키 없음, 과금 없음).

실제 모델 응답 품질(IoU)은 여기서 검증하지 않는다. 그건 `python -m defectlens.eval run --provider anthropic`
실측으로만 확인한다(키·결제 필요).
"""

import base64
import io
import json
from types import SimpleNamespace

import pytest
from PIL import Image

from defectlens.ai.anthropic_provider import (
    DEFAULT_MODEL,
    AnthropicProvider,
    pixels_to_ratio,
    resized_size,
)
from defectlens.ai.gate import SendGate
from defectlens.ai.prompt import SYSTEM_PROMPT, SYSTEM_PROMPT_PIXEL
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


def req(w=800, h=600, image_id="img-1"):
    return AnalysisRequest(
        images=(AnalysisImage(image_id, "image/png", png(w, h), w, h),),
        issue=IssueContext(title="결제 버튼 겹침", actual="결제 버튼이 배너에 가려짐"),
    )


def reply(payload, stop="end_turn"):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(
        stop_reason=stop,
        content=[SimpleNamespace(type="text", text=text)],
        usage=SimpleNamespace(input_tokens=1200, output_tokens=150),
    )


def finding(box, image_id="img-1", status="found"):
    return {"schema_version": "1", "summary": "s", "findings": [
        {"image_id": image_id, "status": status, "label": "겹침", "reason": "r", "confidence": 0.9, "box": box}
    ]}


class FakeClient:
    def __init__(self, response=None, error=None):
        self.calls = []
        self.response, self.error = response, error
        self.messages = self

    def create(self, **params):
        self.calls.append(params)
        if self.error:
            raise self.error
        return self.response


# ---------------------------------------------------------------- 크기 계산


def test_resized_size_matches_guide_examples_on_standard_tier():
    # Anthropic 비전 좌표 가이드의 예시값 (표준 등급 1568/1568)
    assert resized_size(1920, 1080, 1568, 1568) == (1456, 819)
    assert resized_size(1075, 1520, 1568, 1568) == (924, 1307)


def test_resized_size_keeps_small_images_and_shrinks_tall_phone_screenshots():
    assert resized_size(800, 600) == (800, 600)
    assert resized_size(1080, 2340) == (1080, 2340)  # FHD+ 폰 화면은 한도 안(39×84=3276 토큰)
    w, h = resized_size(1440, 3120)
    assert (w, h) != (1440, 3120)
    assert abs(w / h - 1440 / 3120) < 0.01
    assert -(-w // 28) * -(-h // 28) <= 4784 and max(w, h) <= 2576


# ---------------------------------------------------------------- 요청 형태


def test_request_uses_pixel_prompt_structured_output_and_sent_image_size():
    client = FakeClient(reply(finding(None, status="not_visible")))
    p = AnthropicProvider(client, model="claude-haiku-5-5", effort="low")
    r = req(1440, 3120)
    params, sizes = p.build_params(r)
    sw, sh = sizes["img-1"]
    assert (sw, sh) == resized_size(1440, 3120)

    assert params["model"] == "claude-haiku-5-5"
    assert params["system"] == SYSTEM_PROMPT_PIXEL != SYSTEM_PROMPT
    assert "픽셀 정수" in params["system"] and "0~1 비율" not in params["system"]
    assert params["output_config"]["effort"] == "low"
    assert params["output_config"]["format"]["type"] == "json_schema"
    assert "thinking" not in params and "temperature" not in params

    blocks = params["messages"][0]["content"]
    img = next(b for b in blocks if b["type"] == "image")
    sent = Image.open(io.BytesIO(base64.b64decode(img["source"]["data"])))
    assert sent.size == (sw, sh)  # 모델이 보는 크기 그대로 보냄 → 좌표를 그 크기로 나누면 됨
    assert f"img-1 ({sw}×{sh}px)" in blocks[-1]["text"]


def test_small_image_is_sent_byte_for_byte():
    r = req(800, 600)
    params, _ = AnthropicProvider(FakeClient()).build_params(r)
    img = next(b for b in params["messages"][0]["content"] if b["type"] == "image")
    assert base64.b64decode(img["source"]["data"]) == r.images[0].data


def test_defaults_and_env_overrides(monkeypatch):
    monkeypatch.delenv("DEFECTLENS_ANTHROPIC_MODEL", raising=False)
    monkeypatch.delenv("DEFECTLENS_ANTHROPIC_EFFORT", raising=False)
    p = AnthropicProvider(FakeClient())
    assert (p.model, p.effort) == (DEFAULT_MODEL, "medium")
    monkeypatch.setenv("DEFECTLENS_ANTHROPIC_MODEL", "claude-sonnet-5-5")
    monkeypatch.setenv("DEFECTLENS_ANTHROPIC_EFFORT", "HIGH")
    p = AnthropicProvider(FakeClient())
    assert (p.model, p.effort) == ("claude-sonnet-5-5", "high")
    monkeypatch.setenv("DEFECTLENS_ANTHROPIC_EFFORT", "turbo")
    with pytest.raises(ValueError, match="turbo"):
        AnthropicProvider(FakeClient())


def test_constructing_provider_does_not_create_client_or_touch_network(monkeypatch):
    monkeypatch.setenv("DEFECTLENS_AI_PROVIDER", "anthropic")
    p = get_provider(Settings.from_env().ai_provider)
    assert p.name == "anthropic" and p.external is True
    assert p._client is None


# ---------------------------------------------------------------- 응답 처리


def test_pixel_box_becomes_ratio_and_maps_back_to_original_pixels():
    r = req(1440, 3120)
    sw, sh = resized_size(1440, 3120)
    # 보낸 이미지 기준 픽셀 상자 → 원본 기준으로 되돌렸을 때 1px 이내여야 한다
    client = FakeClient(reply(finding({"x": sw // 4, "y": sh // 2, "width": sw // 2, "height": sh // 10})))
    out = run_analysis(AnthropicProvider(client), r, allow_external=True)
    assert out.result.ok, out.result.to_dict()
    box = out.result.findings[0].box
    assert abs(box.x * 1440 - 1440 * (sw // 4) / sw) < 1
    assert abs(box.y * 3120 - 3120 * (sh // 2) / sh) < 1
    assert 0 < box.width <= 1 and 0 < box.height <= 1


def test_box_outside_image_is_rejected_not_clamped():
    client = FakeClient(reply(finding({"x": 700, "y": 100, "width": 300, "height": 50})))  # 700+300 > 800
    out = run_analysis(AnthropicProvider(client), req(800, 600), allow_external=True)
    assert out.result.findings == []
    assert out.result.rejected


def test_non_json_text_is_left_to_validator():
    assert pixels_to_ratio("not json", {"img-1": (10, 10)}) == "not json"
    out = run_analysis(AnthropicProvider(FakeClient(reply("not json"))), req(), allow_external=True)
    assert not out.result.ok


def test_unknown_image_id_box_is_not_converted_and_gets_rejected():
    client = FakeClient(reply(finding({"x": 10, "y": 10, "width": 20, "height": 20}, image_id="img-9")))
    out = run_analysis(AnthropicProvider(client), req(), allow_external=True)
    assert out.result.findings == []


def test_usage_is_recorded_for_cost_measurement():
    p = AnthropicProvider(FakeClient(reply(finding(None, status="not_visible"))), model="claude-haiku-5-5")
    run_analysis(p, req(), allow_external=True)
    assert (p.last_usage.input_tokens, p.last_usage.output_tokens) == (1200, 150)
    assert p.last_usage.cost_usd() == pytest.approx((1200 * 0.10 + 150 * 0.50) / 1e6)


@pytest.mark.parametrize("stop,match", [("refusal", "거절"), ("max_tokens", "잘렸")])
def test_refusal_and_truncation_are_errors_not_empty_results(stop, match):
    client = FakeClient(reply(finding(None, status="not_visible"), stop=stop))
    with pytest.raises(AIUnavailableError, match=match):
        run_analysis(AnthropicProvider(client), req(), allow_external=True)


def test_sdk_errors_become_messages_without_request_details():
    class AuthenticationError(Exception):
        status_code = 401

    secret = "sk-ant-should-not-leak"
    client = FakeClient(error=AuthenticationError(f"bad key {secret}"))
    with pytest.raises(AIUnavailableError) as ei:
        run_analysis(AnthropicProvider(client), req(), allow_external=True)
    assert "인증" in str(ei.value) and secret not in str(ei.value)

    class OverloadedError(Exception):
        status_code = 529

    with pytest.raises(AIUnavailableError, match="OverloadedError, HTTP 529") as ei:
        run_analysis(AnthropicProvider(FakeClient(error=OverloadedError(secret))), req(), allow_external=True)
    assert secret not in str(ei.value)


# ---------------------------------------------------------------- 외부 전송 관문


def test_not_called_when_external_not_allowed():
    client = FakeClient(reply(finding(None, status="not_visible")))
    with pytest.raises(AIUnavailableError, match="외부 AI 전송이 꺼져"):
        run_analysis(AnthropicProvider(client), req(), allow_external=False)
    assert client.calls == []


def test_gate_starts_disabled_and_shows_estimate_before_sending():
    client = FakeClient(reply(finding(None, status="not_visible")))
    g = SendGate(AnthropicProvider(client, model="claude-haiku-5-5"))
    assert g.external_enabled is False
    prepared = g.prepare(req(1440, 3120))
    est = prepared.summary["estimate"]
    assert est["model"] == "claude-haiku-5-5" and est["image_input_tokens"] > 0
    assert client.calls == []  # 준비 단계에서는 보내지 않는다
