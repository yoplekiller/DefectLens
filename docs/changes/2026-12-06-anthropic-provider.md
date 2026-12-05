# 2026-12-06 — Phase 2 Step 8 (코드): Anthropic 제공자

브랜치 `feat/anthropic-provider` · **실제 API 호출 없음(키·결제 전)** — 가짜 클라이언트로만 검증

## 무엇을
- `backend/defectlens/ai/anthropic_provider.py` — `AnthropicProvider`(name `anthropic`, external=True), `PROVIDERS`에 등록.
  - 인증: SDK 기본 순서(`ANTHROPIC_API_KEY` → `ANTHROPIC_AUTH_TOKEN` → `ant auth login` 프로필). 모듈이 키를 직접 읽거나 기록하지 않음. 클라이언트는 첫 분석 때 만듦(설정만 바꿔도 네트워크 없음).
  - 설정: `DEFECTLENS_ANTHROPIC_MODEL`(기본 `claude-opus-5-5`), `DEFECTLENS_ANTHROPIC_EFFORT`(기본 `medium`, 오타는 시작 시 오류).
  - 요청: 구조화 출력(`output_config.format` JSON 스키마) + effort. 이미지마다 "이미지 img-1:" 텍스트를 앞에 붙임.
- **좌표 방식 변경(이 단계의 핵심 결정)**: 기존 공통 프롬프트는 0~1 비율 좌표를 요청했음. Anthropic 비전 좌표 가이드는 "비율 좌표는 정확도가 낮고 픽셀 좌표를 요청하라", "모델 한도보다 큰 이미지는 서버가 줄이므로 미리 줄여 보내고 그 크기 기준으로 쓰라"고 안내함. 그래서:
  1. `resized_size`(가이드 계산식 그대로, 고해상도 등급 2576px/4784 토큰)로 보낼 크기 계산, 넘으면 PNG로 줄여 보냄(한도 안이면 원본 바이트 그대로).
  2. `SYSTEM_PROMPT_PIXEL` + 목록에 **보낸 이미지 크기**를 적어 픽셀 좌표 요청(`build_prompt(req, sizes=...)`).
  3. 응답 box를 보낸 크기로 나눠 0~1로 바꾼 뒤 기존 검증기로. 변환이 선형이라 이미지 밖 좌표는 변환 후에도 1을 넘어 **그대로 거부**(보정 안 함).
  - 백엔드↔프론트 교환은 여전히 0~1 (CLAUDE.md 좌표 규칙 유지).
- 실패 처리: `stop_reason` `refusal`·`max_tokens` → 빈 결과 대신 오류. SDK 예외는 종류·HTTP 코드만 메시지에(예외 본문은 안 씀). 인증 실패는 `ant auth login`/키 안내.
- 의도적으로 안 쓴 것: 서버 측 대체 모델(`fallbacks`). 거절 시 다른 모델이 조용히 답하면 모델별 IoU 비교가 섞이기 때문.
- `estimate`: 전송 확인 화면에 이미지 입력 토큰·공개 단가 추정(텍스트·출력·생각 토큰 제외라고 명시).
- 평가: 보고서에 모델·effort·응답 수·입력/출력 토큰·추정 비용(공개 단가 계산, 청구액 아님). 실패한 호출의 사용량을 이전 값으로 세지 않게 매 건 초기화.
- `requirements.txt`에 `anthropic>=2.17,<3` (설치 확인: 2.17.0).

## 어떻게 검증했나 (2026-12-06 실행, 네트워크 없음)
- `tests/test_anthropic_provider.py` 16개 + `test_eval.py` +1(가짜 클라이언트로 데이터셋 24건 전체 경로: 리사이즈 → 정수 픽셀 응답 → 변환 → 채점, 탐지율 100%·IoU>0.95·사용량 합산).
  - 가이드 예시값 일치: 1920×1080 → 1456×819, 1075×1520 → 924×1307(표준 등급).
  - 처음 쓴 테스트가 "1080×2340 폰 화면은 줄어든다"고 가정했다가 실패 → 계산해 보니 한도 안(39×84=3276 토큰). 테스트를 1440×3120(QHD)로 고치고, 1080×2340은 "그대로"를 따로 확인.
  - 오류 메시지에 예외 본문(가짜 키 문자열)이 안 나오는지, 외부 전송 꺼짐이면 클라이언트 호출 0회, 관문 prepare 단계 호출 0회.
- 뮤테이션 2건: 픽셀→비율 나눗셈을 빼면 실패, 리사이즈를 건너뛰면 실패.
- pytest 163 → 180 통과.

## 검증 안 된 것 (실제 호출 전)
- 실제 API가 이 JSON 스키마(`anyOf`로 box null 허용)를 받아들이는지, 실제 모델의 좌표 정확도(IoU), 실제 비용.
- 프론트 확인 화면의 estimate는 JSON 문자열 그대로 표시(보기 좋게 다듬지 않음).
- 관문의 `prompt_chars`는 비율 프롬프트 기준이라 실제 보내는 픽셀 프롬프트와 몇 글자 다름.

## 실측 방법 (사용자 결제·인증 후)
```powershell
ant auth login          # 또는 $env:ANTHROPIC_API_KEY 설정 (Console에서 월 지출 한도 먼저 설정 권장)
cd backend
$env:DEFECTLENS_ANTHROPIC_MODEL="claude-haiku-5-5"   # 싼 모델로 먼저
.\.venv\Scripts\python -m defectlens.eval make --out ..\eval-ds      # 이미 있으면 생략
.\.venv\Scripts\python -m defectlens.eval run --dataset ..\eval-ds --out ..\eval-out --provider anthropic --allow-external
```
보고서의 토큰·추정 비용을 보고 Sonnet 5.5 / Opus 5.5 비교 여부를 정한다. 앱에서 쓰려면 `$env:DEFECTLENS_AI_PROVIDER="anthropic"` 후 start.ps1 → 설정에서 외부 전송 켜기 → 요청마다 확인.
