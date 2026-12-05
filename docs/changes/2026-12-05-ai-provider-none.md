# 2026-12-05 — Phase 2 Step 3(일부): AI 제공자 인터페이스 + `none` 제공자

브랜치 `feat/ai-provider`

## 무엇을
- `backend/defectlens/ai/provider.py`
  - `AIProvider` 인터페이스: 제공자는 **원문 텍스트만** 돌려준다. 검증은 `run_analysis`가 항상 `validate_ai_response`로 하므로 어떤 제공자도 검증을 건너뛸 수 없다.
  - `NoneProvider`(기본값): 호출되면 `AIUnavailableError`로 **거절**한다. 빈 결과(`findings: []`)를 돌려주면 "AI가 보고 결함 없다고 함"처럼 보이기 때문.
  - `run_analysis(provider, req, allow_external=...)`: 요청 검증(이미지 1~4장, image_id 형식·중복, png/jpeg/webp, 크기, 티켓 4000자) → 외부 제공자면 `allow_external` 확인(아니면 **제공자를 부르지 않음**) → 호출 → 스키마 검증.
- `backend/defectlens/ai/prompt.py`: 제공자 공통 프롬프트. system은 고정(캐시 접두부), user에 이미지 id·원본 크기와 티켓 내용. 티켓 문장은 `<ticket>`으로 감싸 데이터로만 다루도록 명시(프롬프트 인젝션 대비). 빈 칸은 `(입력 없음)`으로 표시.
- 설정: `DEFECTLENS_AI_PROVIDER`(기본 `none`). 오타는 조용히 none으로 넘기지 않고 시작 시 오류. `/api/health`에 `ai_provider` 추가, 설정 화면에 표시.
- 아직 없는 것: 실제 외부 제공자, 분석 API 엔드포인트, 화면의 분석 버튼(Step 4 외부 전송 관문과 함께).

## 어떻게 검증했나 (2026-12-05 실행)
- 테스트 먼저 작성 → 모듈 없음 상태에서 실패 확인 → 구현.
- pytest `test_ai_provider.py` 20개 + health 테스트 1줄 추가. 외부 제공자 흐름은 **테스트 전용 FakeProvider**(제품 코드에 없음)로 확인: 미허용 시 호출 0회, 허용 시 1회 + 스키마 검증 적용, 요청 이미지 크기가 검증기로 전달됨.
  - 첫 실행 1건 실패: 상태값 규칙은 고정 system 프롬프트에 두기로 했는데 테스트가 user 쪽에서 찾음 → **테스트 수정**(설계대로 system/user 나눠 검사).
- 뮤테이션 확인: 외부 전송 확인 조건을 지우면 `test_external_provider_blocked_unless_allowed` 실패 → 원복.
- E2E-13 추가: 설정 화면에 "AI 제공자: 없음 (none)" 표시.
- `scripts/test.ps1` ALL PASSED: pytest 112 / Vitest 68 / E2E 13 passed(2 skipped) / 타입 검사 / 저장소 위생. E2E-09(외부 요청 0건) 유지.
