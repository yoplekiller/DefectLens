"""Anthropic(Claude) 제공자 — Phase 2 Step 8.

흐름: 이미지를 모델이 실제로 보는 크기로 미리 줄임 → 픽셀 좌표로 요청(구조화 출력으로 JSON 강제)
→ 받은 픽셀 좌표를 '보낸 이미지' 크기로 나눠 0~1로 바꿈 → 원문 JSON 문자열을 돌려줌.
검증(`validate_ai_response`)은 run_analysis가 항상 한다. 변환은 선형이라 이미지 밖 좌표는
변환 후에도 1을 넘어 그대로 거부된다(보정하지 않음).

인증: SDK 기본 순서(ANTHROPIC_API_KEY → ANTHROPIC_AUTH_TOKEN → `ant auth login` 프로필).
키는 이 모듈이 직접 읽거나 기록하지 않는다. 오류 메시지에도 넣지 않는다.

설정(환경변수):
- DEFECTLENS_ANTHROPIC_MODEL  기본 claude-opus-5-5 (실측 비교 시 claude-haiku-5-5 / claude-sonnet-5-5)
- DEFECTLENS_ANTHROPIC_EFFORT 기본 medium (low/medium/high/xhigh/max)

의도적으로 쓰지 않는 것: 서버 측 대체 모델(fallbacks). 거절 시 다른 모델이 조용히 답하면
모델별 IoU 비교가 섞이므로, 거절은 그대로 실패로 보여준다.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
from dataclasses import dataclass
from typing import Any

from PIL import Image

from defectlens.ai.provider import AIUnavailableError, AnalysisImage, AnalysisRequest

DEFAULT_MODEL = "claude-opus-5-5"
DEFAULT_EFFORT = "medium"
EFFORTS = ("low", "medium", "high", "xhigh", "max")
MAX_TOKENS = 16000

# 비전 해상도 한도 (Claude 4.7 이후 모델 = 고해상도 등급). 이보다 크면 서버가 줄이므로 미리 줄여 보낸다.
MAX_EDGE = 2576
MAX_VISUAL_TOKENS = 4784

# 공개 단가(USD / 1M 토큰, 2026-11-03 기준 표). 추정 표시용이며 청구액이 아니다.
PRICES = {
    "claude-opus-5-5": (4.00, 20.00),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-haiku-5-5": (0.10, 0.50),
}

_BOX = {
    "type": "object",
    "properties": {k: {"type": "number"} for k in ("x", "y", "width", "height")},
    "required": ["x", "y", "width", "height"],
    "additionalProperties": False,
}
OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "schema_version": {"type": "string"},
        "summary": {"type": "string"},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "image_id": {"type": "string"},
                    "status": {"type": "string", "enum": ["found", "uncertain", "not_visible"]},
                    "label": {"type": "string"},
                    "reason": {"type": "string"},
                    "confidence": {"type": "number"},
                    "box": {"anyOf": [_BOX, {"type": "null"}]},
                },
                "required": ["image_id", "status", "label", "reason", "confidence", "box"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["schema_version", "summary", "findings"],
    "additionalProperties": False,
}


def resized_size(width: int, height: int, max_edge: int = MAX_EDGE, max_tokens: int = MAX_VISUAL_TOKENS) -> tuple[int, int]:
    """Claude가 이미지를 줄이는 크기(패딩 전). Anthropic 비전 좌표 가이드의 계산을 그대로 옮김."""

    def fits(w: int, h: int) -> bool:
        return (
            math.ceil(w / 28) * 28 <= max_edge
            and math.ceil(h / 28) * 28 <= max_edge
            and math.ceil(w / 28) * math.ceil(h / 28) <= max_tokens
        )

    if fits(width, height):
        return width, height
    if height > width:
        h, w = resized_size(height, width, max_edge, max_tokens)
        return w, h
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return lo, max(round(lo / aspect), 1)


@dataclass(frozen=True)
class PreparedImage:
    image_id: str
    media_type: str
    data: bytes
    width: int
    height: int


def prepare_image(img: AnalysisImage) -> PreparedImage:
    """한도 안이면 원본 바이트 그대로, 넘으면 PNG로 줄여 보낸다."""
    w, h = resized_size(img.width, img.height)
    if (w, h) == (img.width, img.height):
        return PreparedImage(img.image_id, img.media_type, img.data, w, h)
    with Image.open(io.BytesIO(img.data)) as src:
        if src.size != (img.width, img.height):
            raise AIUnavailableError(f"{img.image_id}: 실제 이미지 크기 {src.size}가 요청 크기와 다릅니다")
        out = src.convert("RGBA" if src.mode in ("RGBA", "LA", "P") else "RGB").resize((w, h), Image.LANCZOS)
        buf = io.BytesIO()
        out.save(buf, format="PNG")
    return PreparedImage(img.image_id, "image/png", buf.getvalue(), w, h)


def pixels_to_ratio(raw: str, sizes: dict[str, tuple[int, int]]) -> str:
    """응답의 픽셀 box를 보낸 이미지 크기로 나눠 0~1로 바꾼다. 해석 못 하는 부분은 손대지 않고 검증기에 맡긴다."""
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return raw
    findings = data.get("findings") if isinstance(data, dict) else None
    if not isinstance(findings, list):
        return raw
    for f in findings:
        if not isinstance(f, dict):
            continue
        box, size = f.get("box"), sizes.get(f.get("image_id"))  # type: ignore[arg-type]
        if not isinstance(box, dict) or size is None:
            continue
        w, h = size
        for key, div in (("x", w), ("width", w), ("y", h), ("height", h)):
            v = box.get(key)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                box[key] = v / div
    return json.dumps(data, ensure_ascii=False)


@dataclass
class Usage:
    model: str
    input_tokens: int
    output_tokens: int

    def cost_usd(self) -> float | None:
        price = PRICES.get(self.model)
        if price is None:
            return None
        return (self.input_tokens * price[0] + self.output_tokens * price[1]) / 1_000_000


class AnthropicProvider:
    name = "anthropic"
    external = True

    def __init__(self, client: Any = None, *, model: str | None = None, effort: str | None = None):
        self.model = model or os.environ.get("DEFECTLENS_ANTHROPIC_MODEL") or DEFAULT_MODEL
        self.effort = (effort or os.environ.get("DEFECTLENS_ANTHROPIC_EFFORT") or DEFAULT_EFFORT).lower()
        if self.effort not in EFFORTS:
            raise ValueError(f"DEFECTLENS_ANTHROPIC_EFFORT 값 오류: {self.effort!r} ({', '.join(EFFORTS)})")
        self._client = client
        self.last_usage: Usage | None = None

    def _get_client(self) -> Any:
        if self._client is None:
            try:
                import anthropic
            except ImportError as e:
                raise AIUnavailableError("anthropic 패키지가 없습니다. scripts\\setup.ps1을 다시 실행하세요.") from e
            self._client = anthropic.Anthropic()
        return self._client

    def build_params(self, req: AnalysisRequest) -> tuple[dict[str, Any], dict[str, tuple[int, int]]]:
        from defectlens.ai.prompt import build_prompt  # 순환 import 방지(prompt → provider → 이 모듈)

        prepared = [prepare_image(i) for i in req.images]
        sizes = {p.image_id: (p.width, p.height) for p in prepared}
        prompt = build_prompt(req, sizes=sizes)
        content: list[dict[str, Any]] = []
        for p in prepared:
            if req.mode in ("design", "spec"):
                tag = "기준 시안" if p.image_id == req.reference_id else "확인할 캡쳐"
                content.append({"type": "text", "text": f"{tag} {p.image_id}:"})
            else:
                content.append({"type": "text", "text": f"이미지 {p.image_id}:"})
            content.append({
                "type": "image",
                "source": {"type": "base64", "media_type": p.media_type, "data": base64.standard_b64encode(p.data).decode("ascii")},
            })
        content.append({"type": "text", "text": prompt.user})
        params = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": prompt.system,
            "messages": [{"role": "user", "content": content}],
            "output_config": {"effort": self.effort, "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA}},
        }
        return params, sizes

    def estimate(self, req: AnalysisRequest) -> dict[str, Any]:
        """전송 확인 화면용 대략치(이미지 토큰만 계산, 텍스트·출력은 제외). 청구액 아님."""
        tokens = 0
        for i in req.images:
            w, h = resized_size(i.width, i.height)
            tokens += math.ceil(w / 28) * math.ceil(h / 28)
        price = PRICES.get(self.model)
        return {
            "model": self.model,
            "image_input_tokens": tokens,
            "image_input_usd": None if price is None else round(tokens * price[0] / 1_000_000, 6),
            "note": "이미지 입력만 계산한 추정치입니다(텍스트·출력·생각 토큰 제외).",
        }

    def analyze(self, req: AnalysisRequest) -> str:
        params, sizes = self.build_params(req)
        client = self._get_client()
        try:
            msg = client.messages.create(**params)
        except Exception as e:  # SDK 예외 종류만 노출 (메시지에 요청 정보가 섞일 수 있어 본문은 안 씀)
            status = getattr(e, "status_code", None)
            kind = type(e).__name__
            if kind in ("AuthenticationError", "PermissionDeniedError", "CredentialsError"):
                raise AIUnavailableError("Anthropic 인증 실패: `ant auth login` 또는 ANTHROPIC_API_KEY 설정을 확인하세요.") from e
            if kind == "RateLimitError":
                raise AIUnavailableError("Anthropic 호출 한도 초과(재시도 후에도). 잠시 후 다시 시도하세요.") from e
            raise AIUnavailableError(f"Anthropic 호출 실패 ({kind}{'' if status is None else f', HTTP {status}'})") from e

        usage = getattr(msg, "usage", None)
        if usage is not None:
            self.last_usage = Usage(self.model, int(usage.input_tokens or 0), int(usage.output_tokens or 0))
        stop = getattr(msg, "stop_reason", None)
        if stop == "refusal":
            raise AIUnavailableError("모델이 이 요청을 거절했습니다(refusal). 결과를 만들지 않았습니다.")
        if stop == "max_tokens":
            raise AIUnavailableError(f"응답이 길이 한도({MAX_TOKENS} 토큰)에서 잘렸습니다.")
        text = next((b.text for b in msg.content if getattr(b, "type", None) == "text"), None)
        if text is None:
            raise AIUnavailableError("응답에 텍스트가 없습니다.")
        return pixels_to_ratio(text, sizes)

