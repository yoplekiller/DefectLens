"""Google Gemini 제공자 — Phase 2 Step 8 두 번째 실제 제공자.

흐름: 이미지를 원본 그대로 보냄 → box_2d([ymin, xmin, ymax, xmax], 0~1000 정규화)로 요청
(JSON 스키마로 출력 강제) → box_2d를 0~1 x/y/width/height로 바꿈 → 원문 JSON 문자열을 돌려줌.
검증(`validate_ai_response`)은 run_analysis가 항상 한다. 변환은 선형이고 보정하지 않으므로
1000을 넘는 좌표·뒤집힌 좌표(ymin>ymax)는 변환 후에도 그대로 거부된다.

왜 box_2d인가: Gemini는 이 형식으로 박스를 내도록 학습되어 있다(공식 객체 검출 가이드).
0~1000 정규화라 Anthropic처럼 '보낸 크기' 기준 리사이즈 계산이 필요 없다.

인증: SDK 기본(GEMINI_API_KEY → GOOGLE_API_KEY 환경변수). 이 모듈은 키를 직접 읽거나 기록하지 않고,
오류 메시지에도 넣지 않는다.

설정(환경변수):
- DEFECTLENS_GEMINI_MODEL     기본 gemini-3.8-flash
- DEFECTLENS_GEMINI_THINKING  생략 시 모델 기본값 (minimal/low/medium/high)

개인정보: Gemini API 약관상 무료 등급 키로 보낸 내용은 Google 제품 개선에 쓰일 수 있다(유료 등급은 아님).
실제 고객 화면은 마스킹 후 보내고, 전송 확인 화면에 이 사실을 표시한다.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any, Callable

from defectlens.ai.anthropic_provider import Usage
from defectlens.ai.provider import AIUnavailableError, AnalysisRequest

DEFAULT_MODEL = "gemini-3.8-flash"
THINKING_LEVELS = ("minimal", "low", "medium", "high")
MAX_OUTPUT_TOKENS = 16000
RATE_LIMIT_RETRIES = 3
RATE_LIMIT_WAIT_SECONDS = 20.0

PRIVACY_NOTE = "무료 등급 Gemini API 키로 보낸 이미지·문장은 Google 제품 개선에 쓰일 수 있습니다(유료 등급은 아님)."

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
                    "box_2d": {
                        "anyOf": [
                            {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4},
                            {"type": "null"},
                        ]
                    },
                },
                "required": ["image_id", "status", "label", "reason", "confidence", "box_2d"],
            },
        },
    },
    "required": ["schema_version", "summary", "findings"],
}


def box2d_to_ratio(raw: str) -> str:
    """findings[].box_2d → box{x,y,width,height}(0~1). 해석 못 하는 값은 그대로 box에 넣어 검증기가 거부하게 한다."""
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return raw
    findings = data.get("findings") if isinstance(data, dict) else None
    if not isinstance(findings, list):
        return raw
    for f in findings:
        if not isinstance(f, dict) or "box_2d" not in f:
            continue
        b = f.pop("box_2d")
        nums = isinstance(b, list) and len(b) == 4 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in b)
        if b is None:
            f["box"] = None
        elif nums:
            ymin, xmin, ymax, xmax = (v / 1000 for v in b)
            f["box"] = {"x": xmin, "y": ymin, "width": xmax - xmin, "height": ymax - ymin}
        else:
            f["box"] = b  # 형식 오류 → 검증기에서 거부
    return json.dumps(data, ensure_ascii=False)


def _error_code(e: Exception) -> int | None:
    code = getattr(e, "code", None)
    return code if isinstance(code, int) else None


class GeminiProvider:
    name = "gemini"
    external = True

    def __init__(
        self,
        client: Any = None,
        *,
        model: str | None = None,
        thinking: str | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.model = model or os.environ.get("DEFECTLENS_GEMINI_MODEL") or DEFAULT_MODEL
        level = (thinking or os.environ.get("DEFECTLENS_GEMINI_THINKING") or "").strip().lower() or None
        if level is not None and level not in THINKING_LEVELS:
            raise ValueError(f"DEFECTLENS_GEMINI_THINKING 값 오류: {level!r} ({', '.join(THINKING_LEVELS)})")
        self.thinking = level
        self.effort = level or "default"  # 평가 보고서의 effort 칸
        self._client = client
        self._sleep = sleep
        self.last_usage: Usage | None = None

    def _get_client(self) -> Any:
        if self._client is None:
            try:
                from google import genai
            except ImportError as e:
                raise AIUnavailableError("google-genai 패키지가 없습니다. scripts\\setup.ps1을 다시 실행하세요.") from e
            try:
                self._client = genai.Client()
            except Exception as e:  # 키 없음 등 — 종류만 노출
                raise AIUnavailableError("Gemini 인증 정보가 없습니다: GEMINI_API_KEY 환경변수를 설정하세요.") from e
        return self._client

    def build_params(self, req: AnalysisRequest) -> dict[str, Any]:
        from defectlens.ai.prompt import build_prompt, to_box2d_prompt  # 순환 import 방지

        prompt = build_prompt(req)  # 원본 크기 목록 + 비율 규칙 → box_2d 규칙으로 치환
        parts: list[dict[str, Any]] = []
        for img in req.images:
            if req.mode in ("design", "spec"):
                tag = "기준 시안" if img.image_id == req.reference_id else "확인할 캡쳐"
                parts.append({"text": f"{tag} {img.image_id}:"})
            else:
                parts.append({"text": f"이미지 {img.image_id}:"})
            parts.append({"inline_data": {"mime_type": img.media_type, "data": img.data}})
        parts.append({"text": prompt.user})
        config: dict[str, Any] = {
            "system_instruction": to_box2d_prompt(prompt.system),
            "response_mime_type": "application/json",
            "response_json_schema": OUTPUT_SCHEMA,
            "max_output_tokens": MAX_OUTPUT_TOKENS,
        }
        if self.thinking:
            config["thinking_config"] = {"thinking_level": self.thinking}
        return {"model": self.model, "contents": [{"role": "user", "parts": parts}], "config": config}

    def estimate(self, req: AnalysisRequest) -> dict[str, Any]:
        """Gemini 단가는 등급·모델별로 달라 확인한 값이 없으므로 금액은 비운다(지어내지 않음)."""
        return {
            "model": self.model,
            "image_count": len(req.images),
            "image_input_usd": None,
            "note": "Gemini 비용은 계산하지 않습니다(단가 미확인). " + PRIVACY_NOTE,
        }

    def _call(self, params: dict[str, Any]) -> Any:
        client = self._get_client()
        for attempt in range(RATE_LIMIT_RETRIES + 1):
            try:
                return client.models.generate_content(**params)
            except Exception as e:  # SDK 예외 본문에는 요청 정보가 섞일 수 있어 종류·코드만 노출
                code, kind = _error_code(e), type(e).__name__
                if code == 429 and attempt < RATE_LIMIT_RETRIES:
                    self._sleep(RATE_LIMIT_WAIT_SECONDS * (attempt + 1))
                    continue
                if code == 429:
                    raise AIUnavailableError("Gemini 호출 한도 초과(재시도 후에도). 무료 등급은 분당·일일 한도가 낮습니다.") from e
                if code in (401, 403) or (code == 400 and "API_KEY" in str(e)):
                    raise AIUnavailableError("Gemini 인증 실패: GEMINI_API_KEY 값을 확인하세요.") from e
                if code == 404:
                    raise AIUnavailableError(f"Gemini 모델을 찾을 수 없습니다: {self.model}") from e
                raise AIUnavailableError(f"Gemini 호출 실패 ({kind}{'' if code is None else f', HTTP {code}'})") from e
        raise AssertionError("unreachable")

    def analyze(self, req: AnalysisRequest) -> str:
        resp = self._call(self.build_params(req))
        u = getattr(resp, "usage_metadata", None)
        if u is not None:
            out = int(getattr(u, "candidates_token_count", 0) or 0) + int(getattr(u, "thoughts_token_count", 0) or 0)
            self.last_usage = Usage(self.model, int(getattr(u, "prompt_token_count", 0) or 0), out)
        feedback = getattr(resp, "prompt_feedback", None)
        if feedback is not None and getattr(feedback, "block_reason", None):
            raise AIUnavailableError(f"Gemini가 요청을 차단했습니다({feedback.block_reason}). 결과를 만들지 않았습니다.")
        candidates = getattr(resp, "candidates", None) or []
        finish = str(getattr(candidates[0], "finish_reason", "") or "") if candidates else ""
        if finish.endswith("MAX_TOKENS"):
            raise AIUnavailableError(f"응답이 길이 한도({MAX_OUTPUT_TOKENS} 토큰)에서 잘렸습니다.")
        if finish and not finish.endswith("STOP"):
            raise AIUnavailableError(f"Gemini 응답이 정상 종료되지 않았습니다({finish.split('.')[-1]}).")
        text = getattr(resp, "text", None)
        if not text:
            raise AIUnavailableError("응답에 텍스트가 없습니다.")
        return box2d_to_ratio(text)
