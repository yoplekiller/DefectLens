"""외부 AI 전송 관문.

두 단계로만 보낸다:
1. prepare(req): 요청을 검증하고, 보낼 내용 전체(제공자·프롬프트·이미지 해시)의 지문(request_hash)과
   요약을 돌려준다. 이 단계에서는 아무것도 보내지 않는다.
2. analyze(request_hash, confirmed=True): 사용자가 요약을 보고 확인한 그 지문만 보낸다.
   내용이 한 글자라도 바뀌면 지문이 달라 거부된다. 확인은 한 번 쓰면 사라진다.

그 밖의 규칙:
- 외부 제공자는 external_enabled가 켜져 있을 때만 호출한다(기본 꺼짐, 재시작하면 다시 꺼짐).
- 같은 지문의 성공 결과는 캐시해 다시 부르지 않는다(refresh=True면 새로 호출, 이때도 확인 필요).
  쓸 수 없는 응답(ok=False)은 캐시하지 않는다.
- 같은 지문을 동시에 눌러도 제공자 호출은 한 번.
- 비용 추정은 제공자가 estimate()를 제공할 때만 표시한다(지어내지 않음).
- 제공자 예외 메시지는 키 등 민감정보가 섞일 수 있어 사용자에게 예외 종류만 보여준다.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Callable

from defectlens.ai.prompt import build_prompt
from defectlens.ai.provider import (
    AIProvider,
    AIUnavailableError,
    AnalysisOutcome,
    AnalysisRequest,
    InvalidAnalysisRequest,
    check_request,
    run_analysis,
)


class GateError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class Prepared:
    request_hash: str
    summary: dict[str, Any]


@dataclass
class _Pending:
    request: AnalysisRequest
    expires_at: float


def request_fingerprint(provider_name: str, req: AnalysisRequest) -> str:
    prompt = build_prompt(req)
    payload = {
        "provider": provider_name,
        "mode": req.mode,
        "reference_id": req.reference_id,
        "system": prompt.system,
        "user": prompt.user,
        "images": [[i.image_id, i.media_type, hashlib.sha256(i.data).hexdigest()] for i in req.images],
    }
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


class SendGate:
    def __init__(
        self,
        provider: AIProvider,
        *,
        external_enabled: bool = False,
        ttl_seconds: float = 600,
        max_pending: int = 32,
        max_cache: int = 64,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.provider = provider
        self._external_enabled = bool(external_enabled) and provider.external
        self._ttl = ttl_seconds
        self._max_pending = max_pending
        self._max_cache = max_cache
        self._clock = clock
        self._lock = threading.Lock()
        self._pending: OrderedDict[str, _Pending] = OrderedDict()
        self._cache: OrderedDict[str, AnalysisOutcome] = OrderedDict()
        self._hash_locks: dict[str, threading.Lock] = {}

    # ------------------------------------------------------------ 상태

    @property
    def external_enabled(self) -> bool:
        return self._external_enabled

    def set_external(self, enabled: bool) -> None:
        if enabled and not self.provider.external:
            raise GateError(409, f"외부 AI 제공자가 설정되지 않아 켤 수 없습니다 (현재: {self.provider.name})")
        self._external_enabled = bool(enabled)

    def status(self) -> dict[str, Any]:
        if self.provider.name == "none":
            reason = "AI 제공자가 없습니다 (none)"
        elif self.provider.external and not self._external_enabled:
            reason = "외부 AI 전송이 꺼져 있습니다"
        else:
            reason = None
        return {
            "provider": self.provider.name,
            "external": self.provider.external,
            "external_enabled": self._external_enabled,
            "available": reason is None,
            "reason": reason,
        }

    def pending_count(self) -> int:
        return len(self._pending)

    def cache_count(self) -> int:
        return len(self._cache)

    # ------------------------------------------------------------ 1단계: 준비

    def prepare(self, req: AnalysisRequest) -> Prepared:
        try:
            check_request(req)
        except InvalidAnalysisRequest as e:
            raise GateError(422, str(e)) from e
        h = request_fingerprint(self.provider.name, req)
        prompt = build_prompt(req)
        estimate = getattr(self.provider, "estimate", None)
        with self._lock:
            self._pending[h] = _Pending(req, self._clock() + self._ttl)
            self._pending.move_to_end(h)
            while len(self._pending) > self._max_pending:
                self._pending.popitem(last=False)
            cached = h in self._cache
        summary = {
            "request_hash": h,
            "provider": self.provider.name,
            "external": self.provider.external,
            "mode": req.mode,
            "reference_id": req.reference_id,
            "images": [
                {
                    "image_id": i.image_id,
                    "media_type": i.media_type,
                    "width": i.width,
                    "height": i.height,
                    "bytes": len(i.data),
                    "sha256": hashlib.sha256(i.data).hexdigest(),
                }
                for i in req.images
            ],
            "prompt_chars": len(prompt.system) + len(prompt.user),
            "estimate": estimate(req) if callable(estimate) else None,
            "cached": cached,
            "expires_in_seconds": self._ttl,
        }
        return Prepared(h, summary)

    # ------------------------------------------------------------ 2단계: 확인 후 전송

    def analyze(self, request_hash: str, *, confirmed: bool, refresh: bool = False) -> tuple[AnalysisOutcome, bool]:
        if not confirmed:
            raise GateError(400, "전송 전 사용자 확인(confirmed=true)이 필요합니다")
        if self.provider.external and not self._external_enabled:
            raise GateError(403, f"외부 AI 전송이 꺼져 있어 {self.provider.name}에 보내지 않았습니다")

        with self._lock:
            entry = self._pending.get(request_hash)
            if entry is None:
                raise GateError(404, "확인된 요청이 없습니다. 다시 준비(prepare)하세요")
            if entry.expires_at < self._clock():
                del self._pending[request_hash]
                raise GateError(404, "확인 시간이 만료되었습니다. 다시 준비(prepare)하세요")
            hash_lock = self._hash_locks.setdefault(request_hash, threading.Lock())

        with hash_lock:
            with self._lock:
                entry = self._pending.pop(request_hash, None)
                cached = None if refresh else self._cache.get(request_hash)
            if entry is None:
                raise GateError(404, "이 확인은 이미 사용되었습니다. 다시 준비(prepare)하세요")
            if cached is not None:
                return cached, True
            try:
                outcome = run_analysis(self.provider, entry.request, allow_external=self._external_enabled)
            except AIUnavailableError as e:
                raise GateError(503, str(e)) from e
            except InvalidAnalysisRequest as e:
                raise GateError(422, str(e)) from e
            except Exception as e:  # noqa: BLE001 - 제공자 내부 예외는 종류만 노출
                raise GateError(502, f"AI 호출 실패 ({type(e).__name__})") from e
            if outcome.result.ok:
                with self._lock:
                    self._cache[request_hash] = outcome
                    self._cache.move_to_end(request_hash)
                    while len(self._cache) > self._max_cache:
                        self._cache.popitem(last=False)
            return outcome, False
