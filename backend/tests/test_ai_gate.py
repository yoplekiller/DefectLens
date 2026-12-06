"""외부 전송 관문 테스트 (실제 AI 호출 없음, 테스트 전용 가짜 제공자 사용)."""

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from defectlens.ai.gate import GateError, SendGate
from defectlens.ai.provider import AnalysisImage, AnalysisRequest, IssueContext, NoneProvider
from defectlens.app import create_app
from tests.conftest import GUARD, make_image

GOOD = json.dumps({"findings": [{"image_id": "img-1", "status": "found", "label": "흰 화면", "box": {"x": 0, "y": 0, "width": 1, "height": 0.5}}]})


class FakeProvider:
    """테스트 전용. 제품 코드에는 없다."""

    name = "fake"
    external = True

    def __init__(self, raw=GOOD, delay=0.0, fail=None):
        self.raw, self.delay, self.fail = raw, delay, fail
        self.calls = 0
        self._lock = threading.Lock()

    def analyze(self, req):
        with self._lock:
            self.calls += 1
        if self.delay:
            time.sleep(self.delay)
        if self.fail:
            raise self.fail
        return self.raw


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def req(actual="흰 화면", data=b"png-bytes-1"):
    img = AnalysisImage(image_id="img-1", media_type="image/png", data=data, width=1080, height=2340)
    return AnalysisRequest(images=(img,), issue=IssueContext(actual=actual))


def gate(provider=None, **kw):
    return SendGate(provider or FakeProvider(), **({"external_enabled": True} | kw))


# ---------------------------------------------------------------- 단위: SendGate

def test_external_is_off_by_default():
    g = SendGate(FakeProvider())
    assert g.external_enabled is False
    p = g.prepare(req())
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash, confirmed=True)
    assert e.value.status == 403 and "외부" in e.value.message


def test_prepare_does_not_call_provider_and_summarizes_what_will_be_sent():
    fake = FakeProvider()
    p = gate(fake).prepare(req())
    assert fake.calls == 0
    s = p.summary
    assert s["provider"] == "fake" and s["external"] is True
    assert s["images"] == [{"image_id": "img-1", "media_type": "image/png", "width": 1080, "height": 2340, "bytes": 11, "sha256": s["images"][0]["sha256"]}]
    assert len(s["images"][0]["sha256"]) == 64
    assert s["prompt_chars"] > 0 and s["cached"] is False
    # 비용은 제공자가 알려줄 때만, 지어내지 않는다
    assert s["estimate"] is None


def test_analyze_requires_explicit_confirmation():
    fake = FakeProvider()
    g = gate(fake)
    p = g.prepare(req())
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash, confirmed=False)
    assert e.value.status == 400 and fake.calls == 0


def test_unknown_or_tampered_hash_rejected():
    fake = FakeProvider()
    g = gate(fake)
    p = g.prepare(req())
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash[:-1] + ("0" if p.request_hash[-1] != "0" else "1"), confirmed=True)
    assert e.value.status == 404 and fake.calls == 0


def test_hash_changes_when_any_sent_content_changes():
    g = gate()
    base = g.prepare(req()).request_hash
    assert g.prepare(req()).request_hash == base  # 결정적
    assert g.prepare(req(actual="다른 현상")).request_hash != base
    assert g.prepare(req(data=b"png-bytes-2")).request_hash != base


def test_confirmed_request_runs_once_and_is_validated():
    fake = FakeProvider()
    g = gate(fake)
    p = g.prepare(req())
    out, cached = g.analyze(p.request_hash, confirmed=True)
    assert fake.calls == 1 and cached is False
    assert out.result.ok and out.result.findings[0].label == "흰 화면"


def test_confirmation_is_single_use():
    g = gate()
    p = g.prepare(req())
    g.analyze(p.request_hash, confirmed=True)
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash, confirmed=True)
    assert e.value.status == 404


def test_same_content_reuses_cached_result_without_calling_again():
    fake = FakeProvider()
    g = gate(fake)
    g.analyze(g.prepare(req()).request_hash, confirmed=True)
    p2 = g.prepare(req())
    assert p2.summary["cached"] is True
    out, cached = g.analyze(p2.request_hash, confirmed=True)
    assert cached is True and fake.calls == 1 and out.result.ok


def test_refresh_bypasses_cache_but_still_needs_confirmation():
    fake = FakeProvider()
    g = gate(fake)
    g.analyze(g.prepare(req()).request_hash, confirmed=True)
    p2 = g.prepare(req())
    with pytest.raises(GateError):
        g.analyze(p2.request_hash, confirmed=False, refresh=True)
    _, cached = g.analyze(p2.request_hash, confirmed=True, refresh=True)
    assert cached is False and fake.calls == 2


def test_unusable_response_is_not_cached():
    fake = FakeProvider(raw="죄송합니다, 분석할 수 없습니다")
    g = gate(fake)
    out, _ = g.analyze(g.prepare(req()).request_hash, confirmed=True)
    assert out.result.ok is False
    assert g.prepare(req()).summary["cached"] is False  # 실패는 재시도할 수 있어야 한다


def test_concurrent_duplicate_clicks_call_provider_once():
    fake = FakeProvider(delay=0.2)
    g = gate(fake)
    hashes = [g.prepare(req()).request_hash for _ in range(2)]  # 같은 내용 → 같은 해시
    assert hashes[0] == hashes[1]
    # 확인 1회분만 남아 있으므로 두 번째는 대기 후 캐시를 받거나 404여야 하고, 호출은 1회
    results = []

    def click():
        try:
            results.append(g.analyze(hashes[0], confirmed=True)[1])
        except GateError as e:
            results.append(e.status)

    ts = [threading.Thread(target=click) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert fake.calls == 1
    assert results.count(False) == 1  # 실제 호출 1번


def test_re_prepare_while_first_call_in_flight_does_not_call_twice():
    # 첫 호출이 응답을 기다리는 사이 같은 내용을 다시 준비·확인해도 호출은 1번, 두 번째는 캐시를 받는다
    fake = FakeProvider(delay=0.3)
    g = gate(fake)
    h = g.prepare(req()).request_hash
    first = {}
    t = threading.Thread(target=lambda: first.update(cached=g.analyze(h, confirmed=True)[1]))
    t.start()
    for _ in range(100):  # 첫 호출이 제공자 안에 들어갈 때까지 대기
        if fake.calls == 1:
            break
        time.sleep(0.005)
    h2 = g.prepare(req()).request_hash
    assert h2 == h
    _, cached = g.analyze(h2, confirmed=True)
    t.join()
    assert fake.calls == 1
    assert first["cached"] is False and cached is True


def test_pending_confirmation_expires():
    clock = Clock()
    fake = FakeProvider()
    g = gate(fake, ttl_seconds=600, clock=clock)
    p = g.prepare(req())
    clock.now += 601
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash, confirmed=True)
    assert e.value.status == 404 and "만료" in e.value.message and fake.calls == 0


def test_pending_and_cache_are_bounded():
    g = gate(max_pending=3, max_cache=2)
    for i in range(10):
        g.prepare(req(actual=f"현상 {i}"))
    assert g.pending_count() == 3
    for i in range(5):
        g.analyze(g.prepare(req(actual=f"캐시 {i}")).request_hash, confirmed=True)
    assert g.cache_count() == 2


def test_none_provider_cannot_enable_external_and_analyze_explains():
    g = SendGate(NoneProvider())
    with pytest.raises(GateError) as e:
        g.set_external(True)
    assert e.value.status == 409
    p = g.prepare(req())
    with pytest.raises(GateError) as e:
        g.analyze(p.request_hash, confirmed=True)
    assert e.value.status == 503 and "꺼져" in e.value.message


def test_provider_exception_is_reported_without_details():
    fake = FakeProvider(fail=RuntimeError("secret-key-sk-123 leaked in message"))
    g = gate(fake)
    with pytest.raises(GateError) as e:
        g.analyze(g.prepare(req()).request_hash, confirmed=True)
    assert e.value.status == 502
    assert "sk-123" not in e.value.message and "RuntimeError" in e.value.message


def test_status_reports_state():
    g = SendGate(FakeProvider())
    assert g.status() == {"provider": "fake", "external": True, "external_enabled": False, "available": False, "reason": "외부 AI 전송이 꺼져 있습니다"}
    g.set_external(True)
    assert g.status()["available"] is True and g.status()["reason"] is None


# ---------------------------------------------------------------- API

@pytest.fixture
def fake():
    return FakeProvider()


@pytest.fixture
def api(settings, fake):
    return TestClient(create_app(settings, ai_provider=fake), base_url="http://127.0.0.1")


def prepare_call(client, files=None, meta=None):
    files = files if files is not None else [("images", ("a.png", make_image("PNG", (540, 1170)), "image/png"))]
    meta = meta if meta is not None else {"image_ids": ["img-1"], "issue": {"steps": ["앱 실행"], "actual": "흰 화면"}}
    return client.post("/api/ai/prepare", headers=GUARD, files=files, data={"meta": json.dumps(meta, ensure_ascii=False)})


def test_api_default_app_uses_none_provider(client):
    s = client.get("/api/ai/status").json()
    assert s["provider"] == "none" and s["available"] is False
    assert client.get("/api/health").json()["external_ai_enabled"] is False


def test_api_full_flow_with_confirmation(api, fake):
    assert api.put("/api/ai/external", headers=GUARD, json={"enabled": True}).status_code == 200
    assert api.get("/api/health").json()["external_ai_enabled"] is True
    res = prepare_call(api)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["images"][0]["width"] == 540 and fake.calls == 0
    out = api.post("/api/ai/analyze", headers=GUARD, json={"request_hash": body["request_hash"], "confirmed": True})
    assert out.status_code == 200, out.text
    data = out.json()
    assert data["cached"] is False and data["provider"] == "fake"
    assert data["result"]["findings"][0]["label"] == "흰 화면"
    assert fake.calls == 1


def test_api_external_off_blocks_send(api, fake):
    body = prepare_call(api).json()
    out = api.post("/api/ai/analyze", headers=GUARD, json={"request_hash": body["request_hash"], "confirmed": True})
    assert out.status_code == 403 and fake.calls == 0


def test_api_requires_client_header(api):
    assert api.post("/api/ai/analyze", json={"request_hash": "x", "confirmed": True}).status_code == 403
    assert api.put("/api/ai/external", json={"enabled": True}).status_code == 403


def test_api_rejects_fake_image(api):
    res = prepare_call(api, files=[("images", ("a.png", b"not an image", "image/png"))])
    assert res.status_code == 415


def test_api_rejects_mismatched_ids_and_bad_meta(api):
    assert prepare_call(api, meta={"image_ids": [], "issue": {}}).status_code == 422
    assert prepare_call(api, meta={"image_ids": ["../x"], "issue": {}}).status_code == 422
    res = api.post("/api/ai/prepare", headers=GUARD, files=[("images", ("a.png", make_image(), "image/png"))], data={"meta": "{bad"})
    assert res.status_code == 422


def test_api_upload_size_limit(api, settings):
    big = b"\x89PNG\r\n\x1a\n" + b"0" * (settings.max_upload_bytes + 10)
    assert prepare_call(api, files=[("images", ("a.png", big, "image/png"))]).status_code == 413


def test_api_none_provider_external_toggle_refused(client):
    assert client.put("/api/ai/external", headers=GUARD, json={"enabled": True}).status_code == 409


# ---------------------------------------------------------------- 시안 비교(design)

def test_design_mode_changes_fingerprint_and_is_in_summary():
    g = gate()
    ref = AnalysisImage("ref-1", "image/png", b"design", 390, 844)
    cap = AnalysisImage("img-1", "image/png", b"capture", 1080, 2340)
    design = AnalysisRequest((ref, cap), IssueContext(), mode="design", reference_id="ref-1")
    s = g.prepare(design).summary
    assert s["mode"] == "design" and s["reference_id"] == "ref-1"
    assert [i["image_id"] for i in s["images"]] == ["ref-1", "img-1"]
    # 같은 캡쳐라도 시안 비교가 아니면 다른 요청(지문이 달라야 확인을 재사용할 수 없음)
    plain = g.prepare(AnalysisRequest((cap,), IssueContext())).summary
    assert plain["mode"] == "ticket" and plain["request_hash"] != s["request_hash"]


def test_api_design_flow_rejects_marks_on_reference(api, fake):
    fake.raw = json.dumps({"findings": [
        {"image_id": "ref-1", "status": "found", "label": "on design", "box": {"x": 0, "y": 0, "width": 0.5, "height": 0.5}},
        {"image_id": "img-1", "status": "found", "label": "button color", "box": {"x": 0, "y": 0.9, "width": 1, "height": 0.05}},
    ]})
    api.put("/api/ai/external", headers=GUARD, json={"enabled": True})
    files = [
        ("images", ("ref.png", make_image("PNG", (390, 844)), "image/png")),
        ("images", ("cap.png", make_image("PNG", (540, 1170)), "image/png")),
    ]
    meta = {"image_ids": ["ref-1", "img-1"], "issue": {}, "mode": "design", "reference_id": "ref-1"}
    body = prepare_call(api, files=files, meta=meta).json()
    assert body["mode"] == "design" and body["images"][0]["width"] == 390
    out = api.post("/api/ai/analyze", headers=GUARD, json={"request_hash": body["request_hash"], "confirmed": True}).json()
    assert [f["image_id"] for f in out["result"]["findings"]] == ["img-1"]
    assert len(out["result"]["rejected"]) == 1


def test_api_design_needs_reference_and_two_images(api):
    one = [("images", ("cap.png", make_image("PNG", (540, 1170)), "image/png"))]
    res = prepare_call(api, files=one, meta={"image_ids": ["img-1"], "issue": {}, "mode": "design", "reference_id": "ref-1"})
    assert res.status_code == 422
    assert prepare_call(api, meta={"image_ids": ["img-1"], "issue": {}, "mode": "figma"}).status_code == 422
