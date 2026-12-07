# 2026-12-08 — 외부 AI 전송 켜기/끄기 화면 버튼

브랜치 `feat/external-toggle` (← `feat/quick-analysis`)

## 무엇을
- 왼쪽 아래 "외부 AI 전송: 꺼짐/켜짐" 표시 옆에 **켜기/끄기 버튼** 추가 (`frontend/src/App.tsx` `ExternalToggle`).
  - `PUT /api/ai/external` + `X-DefectLens-Client: web` 헤더 (`core/api.ts` `setAiExternal`). 백엔드는 변경 없음.
  - 외부 제공자가 아니면(none 등) 버튼 비활성 + title에 이유 "외부 AI 제공자가 설정되지 않음 (현재: none)". 백엔드 미연결도 비활성.
  - 실패하면 버튼 아래 오류 문구(role=alert).
  - 켜짐 상태는 주황색 글자로 구분.
- 전환하면 `defectlens:ai-status` 이벤트를 보내고, 간단 분석 화면·AI 전송 패널(AiSendPanel)이 상태를 바로 다시 읽음(이전엔 간단 분석은 창 focus 때만, AiSendPanel은 처음 한 번만 읽었음).
- 설정 화면 문구 "켜고 끄는 화면 버튼은 아직 없습니다" → 버튼 위치 안내로 교체.

## 왜
서버를 켤 때마다 외부 전송이 꺼짐으로 시작하는데, 켜려면 API를 직접 호출해야 했음(HANDOFF 12-08 4번 "다음 작업 후보"). 실제 사용을 막는 단계.

## 바뀌지 않은 것 (안전장치)
- 기본값은 여전히 꺼짐, 서버 재시작 시 다시 꺼짐.
- 켜져 있어도 보낼 때마다 확인 화면은 그대로.
- 버튼 자체는 외부 네트워크 요청을 만들지 않음(로컬 백엔드 PUT만). E2E-09(외부 요청 0건)는 기본 꺼짐 상태 그대로 유지.

## 검증 (2026-12-08 실행)
- `scripts\test.ps1` ALL PASSED: pytest 262, Vitest 119, E2E 32 passed / 2 skipped (기존 skip).
- 새 E2E
  - **E2E-31**: `/api/ai/*` 가로채기(외부 제공자 test-fake). 켜기 → 표시 "켜짐 (test-fake)"·버튼 "끄기"·aria-pressed, 간단 분석의 "사용할 수 없음" 문구가 새로고침 없이 사라짐 → 끄기 → 다시 나타남. PUT 본문 `{enabled:true}`→`{enabled:false}`와 헤더 `web` 확인.
  - **E2E-32**: 실제 백엔드(none). 버튼 비활성·이유 title, 직접 PUT → 409.
- 뮤테이션 1건: `setAiExternal`의 이벤트 발송 제거 → E2E-31 실패 확인 후 원복.
- 육안 확인: **안 함** (사이드바 좁은 폭·다크 모드에서 버튼 배치 확인 필요).
- 실제 gemini 서버에서 버튼으로 켜고 보내기: **안 함** (사용자 실사용 때 확인).
