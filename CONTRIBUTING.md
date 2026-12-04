# CONTRIBUTING

## 개발 환경
`scripts\setup.ps1` 한 번 실행 → `scripts\dev.ps1`로 개발 서버.

## 작업 흐름
1. `main`에서 브랜치 생성: `feat/<주제>`, `fix/<주제>`, `docs/<주제>`
2. 테스트부터: 버그 수정은 실패하는 테스트(회귀 테스트)를 먼저 추가
3. `powershell -File scripts\test.ps1` 전부 통과
4. `docs/changes/YYYY-MM-DD-<주제>.md` 작성(무엇을·왜·검증 방법·결과), `CHANGELOG.md` 갱신, AI를 썼다면 `docs/AI_USAGE.md` 기록
5. 커밋 메시지: `feat: ...`, `fix: ...`, `test: ...`, `docs: ...`

## 규칙
- 미구현 기능은 `frontend/src/core/modules.ts`에서 `planned`로 두고 UI에 '준비 중'으로만 노출
- 사용자 표시 문자열은 가능하면 `i18n/ko.ts`에 추가하고 `t()`로 사용
- 새 의존성은 `docs/ARCHITECTURE.md §4`에 이유·대안을 적은 뒤 추가
- 실제 증적 이미지, `.env`, API Key는 커밋 금지 (pre-commit 훅과 CI가 차단). 테스트 이미지는 `scripts/make_e2e_fixtures.py`로 생성
- 외부 네트워크 호출을 추가하는 변경은 기본 비활성 + 사용자 확인 + 테스트 필수

## 테스트 작성 기준
- 순수 로직(좌표·리듀서·파서·검증기)은 Vitest/pytest 단위 테스트
- 사용자 흐름은 Playwright E2E, 결과 이미지는 픽셀·크기까지 확인
- 경계값(0, 최대, 최대+1)과 잘못된 입력을 포함
