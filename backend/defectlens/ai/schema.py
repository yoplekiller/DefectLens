"""AI 결함 분석 응답 검증기 (AI 호출 없음).

AI 제공자가 돌려준 원문 텍스트를 받아, 화면에 그려도 되는 항목만 남긴다.
원칙:
- 이미지 밖 좌표, 픽셀 좌표, 상태와 영역의 모순은 **보정하지 않고 거부**한다(환각을 숨기지 않기 위해).
  예외는 부동소수 오차 수준(COORD_TOLERANCE 이하)의 경계 초과뿐이며 경계로 맞추고 경고를 남긴다.
- 잘못된 항목은 사유와 함께 개별 거부하고, 정상 항목은 살린다.
- 응답 자체를 쓸 수 없으면(JSON 아님, 형식 다름) 전체 실패로 돌려준다.

응답 형식 (schema_version "1", 좌표는 0~1 정규화, 원점은 이미지 왼쪽 위):
    {
      "schema_version": "1",            # 선택
      "summary": "...",                 # 선택
      "findings": [
        {
          "image_id": "img-1",          # 필수, 요청에 보낸 이미지 id
          "status": "found" | "uncertain" | "not_visible",
          "label": "짧은 결함 이름",       # 필수
          "reason": "근거",              # 선택
          "confidence": 0.0~1.0,        # 선택
          "box": {"x","y","width","height"}  # found 필수 / uncertain 선택 / not_visible 무시
        }
      ]
    }
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import asdict, dataclass, field
from typing import Any, Mapping

SCHEMA_VERSION = "1"
STATUSES = ("found", "uncertain", "not_visible")
MAX_RAW_CHARS = 200_000
MAX_FINDINGS = 20
MAX_LABEL = 120
MAX_REASON = 500
MAX_SUMMARY = 1000
COORD_TOLERANCE = 0.01
MIN_BOX_PX = 2

_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_FENCE = re.compile(r"```(?:json|JSON)?\s*(.*?)```", re.DOTALL)


@dataclass(frozen=True)
class ImageRef:
    width: int
    height: int


@dataclass
class Box:
    x: float
    y: float
    width: float
    height: float


@dataclass
class Finding:
    image_id: str
    status: str
    label: str
    box: Box | None = None
    reason: str | None = None
    confidence: float | None = None


@dataclass
class Rejected:
    index: int
    reasons: list[str]


@dataclass
class ValidationResult:
    ok: bool
    findings: list[Finding] = field(default_factory=list)
    rejected: list[Rejected] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    summary: str | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# ---------------------------------------------------------------- 원문 → JSON

def _extract_json(raw: str) -> Any:
    """원문에서 JSON 객체를 찾는다: 그대로 → ```json 블록 → 첫 '{'~마지막 '}'."""
    candidates = [raw]
    candidates += [m.group(1) for m in _FENCE.finditer(raw)]
    start, end = raw.find("{"), raw.rfind("}")
    if start != -1 and end > start:
        candidates.append(raw[start : end + 1])
    last_error: Exception | None = None
    for text in candidates:
        try:
            return json.loads(text)
        except ValueError as e:
            last_error = e
    raise ValueError("응답에서 JSON을 찾지 못했습니다" if start == -1 else f"응답 JSON 형식 오류: {last_error}")


# ---------------------------------------------------------------- 필드 검사

def _clean(s: str) -> str:
    return _CONTROL.sub("", s).strip()


def _truncate(s: str, limit: int, name: str, idx: int, warnings: list[str]) -> str:
    if len(s) <= limit:
        return s
    warnings.append(f"findings[{idx}].{name}: {limit}자로 잘랐습니다")
    return s[: limit - 1] + "…"


def _number(v: Any) -> float | None:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    return f if math.isfinite(f) else None


def _check_box(raw: Any, img: ImageRef, idx: int, warnings: list[str]) -> tuple[Box | None, list[str]]:
    if not isinstance(raw, dict):
        return None, ["box는 {x, y, width, height} 객체여야 합니다"]
    errors: list[str] = []
    vals: dict[str, float] = {}
    for key in ("x", "y", "width", "height"):
        if key not in raw:
            errors.append(f"box.{key} 없음")
            continue
        n = _number(raw[key])
        if n is None:
            errors.append(f"box.{key}는 유한한 숫자여야 합니다")
        else:
            vals[key] = n
    if errors:
        return None, errors

    x, y, w, h = vals["x"], vals["y"], vals["width"], vals["height"]
    if not 0 <= x <= 1:
        errors.append(f"box.x={x}: 0~1 범위 밖 (픽셀 좌표를 보냈을 수 있음)")
    if not 0 <= y <= 1:
        errors.append(f"box.y={y}: 0~1 범위 밖 (픽셀 좌표를 보냈을 수 있음)")
    if w <= 0:
        errors.append(f"box.width={w}: 0보다 커야 합니다")
    if h <= 0:
        errors.append(f"box.height={h}: 0보다 커야 합니다")
    if errors:
        return None, errors

    if x + w > 1 + COORD_TOLERANCE:
        errors.append(f"box.x+width={x + w:.4f}: 이미지 오른쪽 경계 밖")
    if y + h > 1 + COORD_TOLERANCE:
        errors.append(f"box.y+height={y + h:.4f}: 이미지 아래쪽 경계 밖")
    if errors:
        return None, errors

    if x + w > 1 or y + h > 1:
        w, h = min(w, 1 - x), min(h, 1 - y)
        warnings.append(f"findings[{idx}].box: 경계를 조금 넘어 이미지 경계로 맞췄습니다")
    if w * img.width < MIN_BOX_PX or h * img.height < MIN_BOX_PX:
        return None, [f"box가 {MIN_BOX_PX}px 미만 ({w * img.width:.1f}×{h * img.height:.1f}px)"]
    return Box(x, y, w, h), []


def _check_finding(raw: Any, idx: int, images: Mapping[str, ImageRef], warnings: list[str]) -> Finding | list[str]:
    if not isinstance(raw, dict):
        return ["항목이 객체가 아닙니다"]
    errors: list[str] = []

    image_id = raw.get("image_id")
    img = images.get(image_id) if isinstance(image_id, str) else None
    if image_id is None:
        errors.append("image_id 없음")
    elif img is None:
        errors.append(f"image_id={image_id!r}: 요청에 없는 이미지")

    status = raw.get("status")
    status = status.strip().lower() if isinstance(status, str) else status
    if status not in STATUSES:
        errors.append(f"status={raw.get('status')!r}: {'/'.join(STATUSES)} 중 하나여야 합니다")

    label = raw.get("label")
    label = _clean(label) if isinstance(label, str) else ""
    if not label:
        errors.append("label 없음 또는 빈 문자열")

    box: Box | None = None
    raw_box = raw.get("box")
    if status == "not_visible":
        if raw_box is not None:
            warnings.append(f"findings[{idx}]: not_visible 항목의 box는 무시했습니다")
    elif status in STATUSES:
        if raw_box is None:
            if status == "found":
                errors.append("status=found인데 box가 없습니다")
        elif img is not None:
            box, box_errors = _check_box(raw_box, img, idx, warnings)
            errors += box_errors
        else:
            # 이미지를 모르면 크기 검사를 못 하므로 형식만 확인해 사유를 함께 보여준다
            _, box_errors = _check_box(raw_box, ImageRef(10**6, 10**6), idx, [])
            errors += box_errors

    if errors:
        return errors

    reason = raw.get("reason")
    if reason is not None and not isinstance(reason, str):
        warnings.append(f"findings[{idx}].reason: 문자열이 아니라 버렸습니다")
        reason = None
    if isinstance(reason, str):
        reason = _truncate(_clean(reason), MAX_REASON, "reason", idx, warnings) or None

    confidence = raw.get("confidence")
    if confidence is not None:
        n = _number(confidence)
        if n is None or not 0 <= n <= 1:
            warnings.append(f"findings[{idx}].confidence={confidence!r}: 0~1 숫자가 아니라 버렸습니다")
            confidence = None
        else:
            confidence = n

    return Finding(
        image_id=image_id,
        status=status,
        label=_truncate(label, MAX_LABEL, "label", idx, warnings),
        box=box,
        reason=reason,
        confidence=confidence,
    )


# ---------------------------------------------------------------- 진입점

def validate_ai_response(raw: str, images: Mapping[str, ImageRef]) -> ValidationResult:
    """AI 원문 응답을 검증한다. `images`는 요청에 보낸 이미지 id → 원본 크기."""
    if not raw or not raw.strip():
        return ValidationResult(ok=False, error="응답이 비어 있습니다")
    if len(raw) > MAX_RAW_CHARS:
        return ValidationResult(ok=False, error=f"응답이 너무 큽니다 ({len(raw):,}자 > {MAX_RAW_CHARS:,}자)")
    try:
        data = _extract_json(raw)
    except ValueError as e:
        return ValidationResult(ok=False, error=str(e))
    if not isinstance(data, dict):
        return ValidationResult(ok=False, error="응답 최상위는 객체여야 합니다")
    version = data.get("schema_version")
    if version is not None and str(version) != SCHEMA_VERSION:
        return ValidationResult(ok=False, error=f"지원하지 않는 schema_version={version!r} (지원: {SCHEMA_VERSION})")
    if "findings" not in data:
        return ValidationResult(ok=False, error="findings 배열이 없습니다")
    items = data["findings"]
    if not isinstance(items, list):
        return ValidationResult(ok=False, error="findings는 배열이어야 합니다")

    result = ValidationResult(ok=True)
    if len(items) > MAX_FINDINGS:
        result.warnings.append(f"findings {len(items)}개 중 앞의 {MAX_FINDINGS}개만 검사했습니다")
        items = items[:MAX_FINDINGS]

    for idx, item in enumerate(items):
        checked = _check_finding(item, idx, images, result.warnings)
        if isinstance(checked, Finding):
            result.findings.append(checked)
        else:
            result.rejected.append(Rejected(index=idx, reasons=checked))

    summary = data.get("summary")
    if isinstance(summary, str) and _clean(summary):
        result.summary = _truncate(_clean(summary), MAX_SUMMARY, "summary", -1, result.warnings)
    return result
