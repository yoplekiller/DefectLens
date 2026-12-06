"""AI 제공자 인터페이스와 분석 실행 흐름.

제공자는 '원문 텍스트'만 돌려준다. 검증은 항상 여기(run_analysis)에서
`validate_ai_response`로 하므로, 어떤 제공자를 붙여도 검증을 건너뛸 수 없다.

제공자: 'none'(AI 꺼짐, 기본), 'anthropic'·'gemini'(외부, Step 8). 외부 제공자를 추가할 때:
- `external = True`로 두고 PROVIDERS에 등록한다.
- API Key는 백엔드 환경변수/OS 자격 증명 저장소에서만 읽는다(프론트·로그·파일 금지).
- 외부 제공자는 allow_external=True일 때만 호출된다(설정에서 켜기 + 요청마다 사용자 확인은 Step 4).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

from defectlens.ai.schema import ImageRef, ValidationResult, validate_ai_response

MAX_IMAGES = 4
MAX_ISSUE_CHARS = 4000
# 기획서 본문(Confluence 등에서 가져온 텍스트). 화면 1~3개 분량 기준, 넘으면 사용자가 줄이도록 거부(자르지 않음)
MAX_SPEC_CHARS = 20000
SUPPORTED_MEDIA_TYPES = ("image/png", "image/jpeg", "image/webp")
_IMAGE_ID = re.compile(r"^[A-Za-z0-9_-]{1,32}$")


class AIUnavailableError(RuntimeError):
    """AI를 쓸 수 없는 상태(꺼짐, 외부 전송 미허용). 사용자에게 그대로 보여줄 문장을 담는다."""


class InvalidAnalysisRequest(ValueError):
    """제공자를 부르기 전에 걸러낸 잘못된 요청."""


@dataclass(frozen=True)
class AnalysisImage:
    image_id: str
    media_type: str
    data: bytes
    width: int
    height: int


@dataclass(frozen=True)
class IssueContext:
    title: str = ""
    steps: tuple[str, ...] = ()
    expected: str = ""
    actual: str = ""

    def total_chars(self) -> int:
        return len(self.title) + sum(len(s) for s in self.steps) + len(self.expected) + len(self.actual)


# ticket: 캡쳐 + 티켓 → 이미 알려진 결함 위치 표시
# design: 기준 시안(피그마 내보내기 PNG) + 캡쳐 → 시안과 다르게 구현된 곳 표시. 표시는 캡쳐에만.
# spec: 캡쳐 + 기획서 본문 → 기획서와 다르게 구현된 곳 표시. design에도 기획서를 함께 줄 수 있다.
MODES = ("ticket", "design", "spec")


@dataclass(frozen=True)
class AnalysisRequest:
    images: tuple[AnalysisImage, ...]
    issue: IssueContext
    mode: str = "ticket"
    reference_id: str | None = None
    spec: str = ""

    def target_images(self) -> tuple[AnalysisImage, ...]:
        return tuple(i for i in self.images if i.image_id != self.reference_id)


class AIProvider(Protocol):
    name: str
    external: bool

    def analyze(self, req: AnalysisRequest) -> str:
        """요청을 보내고 AI의 원문 텍스트 응답을 돌려준다."""
        ...


class NoneProvider:
    """기본 제공자: AI 꺼짐. 빈 결과를 돌려주지 않고 거절한다(분석한 척하지 않기 위해)."""

    name = "none"
    external = False

    def analyze(self, req: AnalysisRequest) -> str:
        raise AIUnavailableError(
            "AI 제공자가 꺼져 있습니다(none). 설정에서 AI 제공자를 선택해야 분석할 수 있습니다."
        )


PROVIDERS: dict[str, type] = {"none": NoneProvider}

# 실제 제공자(외부 전송). 파일 맨 아래에서 등록한다(순환 import 방지).


def available_providers() -> list[str]:
    return sorted(PROVIDERS)


def normalize_provider_name(name: str) -> str:
    key = (name or "").strip().lower()
    if key not in PROVIDERS:
        raise ValueError(f"알 수 없는 AI 제공자: {name!r} (사용 가능: {', '.join(available_providers())})")
    return key


def get_provider(name: str) -> AIProvider:
    return PROVIDERS[normalize_provider_name(name)]()


@dataclass
class AnalysisOutcome:
    provider: str
    result: ValidationResult


def check_request(req: AnalysisRequest) -> None:
    if not req.images:
        raise InvalidAnalysisRequest("분석할 이미지가 없습니다")
    if len(req.images) > MAX_IMAGES:
        raise InvalidAnalysisRequest(f"이미지는 한 번에 최대 {MAX_IMAGES}장입니다 ({len(req.images)}장)")
    seen: set[str] = set()
    for img in req.images:
        if not _IMAGE_ID.match(img.image_id):
            raise InvalidAnalysisRequest(f"image_id 형식 오류: {img.image_id!r} (영문·숫자·-·_ 32자 이하)")
        if img.image_id in seen:
            raise InvalidAnalysisRequest(f"image_id 중복: {img.image_id}")
        seen.add(img.image_id)
        if img.media_type not in SUPPORTED_MEDIA_TYPES:
            raise InvalidAnalysisRequest(f"지원하지 않는 이미지 형식: {img.media_type}")
        if img.width <= 0 or img.height <= 0:
            raise InvalidAnalysisRequest(f"{img.image_id}: 이미지 크기가 올바르지 않습니다 ({img.width}×{img.height})")
    if req.mode not in MODES:
        raise InvalidAnalysisRequest(f"알 수 없는 분석 방식: {req.mode!r} ({'/'.join(MODES)})")
    if req.mode in ("ticket", "spec") and req.reference_id is not None:
        raise InvalidAnalysisRequest("기준 시안(reference_id)은 시안 비교(design)에서만 씁니다")
    if req.mode == "ticket" and req.spec:
        raise InvalidAnalysisRequest("기획서 본문은 시안 비교(design)·기획서 비교(spec)에서만 씁니다")
    if req.mode == "spec":
        if len(req.images) != 1:
            raise InvalidAnalysisRequest("기획서 비교는 확인할 캡쳐 1장이 필요합니다")
        if not req.spec.strip():
            raise InvalidAnalysisRequest("기획서 비교에는 기획서 본문이 필요합니다")
    if len(req.spec) > MAX_SPEC_CHARS:
        raise InvalidAnalysisRequest(f"기획서 본문이 너무 깁니다 ({len(req.spec):,}자, 최대 {MAX_SPEC_CHARS:,}자). 해당 화면 부분만 남기세요")
    if req.mode == "design":
        if len(req.images) != 2 or req.reference_id not in seen:
            raise InvalidAnalysisRequest("시안 비교는 기준 시안 1장 + 확인할 캡쳐 1장이 필요합니다")
    if req.issue.total_chars() > MAX_ISSUE_CHARS:
        raise InvalidAnalysisRequest(f"티켓 내용이 너무 깁니다 (최대 {MAX_ISSUE_CHARS}자)")


def run_analysis(provider: AIProvider, req: AnalysisRequest, *, allow_external: bool) -> AnalysisOutcome:
    """요청 검증 → (외부면 허용 확인) → 제공자 호출 → 응답 스키마 검증."""
    check_request(req)
    if provider.external and not allow_external:
        raise AIUnavailableError(f"외부 AI 전송이 꺼져 있어 {provider.name}에 보내지 않았습니다.")
    raw = provider.analyze(req)
    # 기준 시안은 검증 목록에서 뺀다 → 시안 위에 그린 표시는 'image_id 목록에 없음'으로 거부됨
    images = {img.image_id: ImageRef(img.width, img.height) for img in req.target_images()}
    return AnalysisOutcome(provider=provider.name, result=validate_ai_response(raw, images))


from defectlens.ai.anthropic_provider import AnthropicProvider  # noqa: E402

PROVIDERS["anthropic"] = AnthropicProvider

from defectlens.ai.gemini_provider import GeminiProvider  # noqa: E402

PROVIDERS["gemini"] = GeminiProvider
