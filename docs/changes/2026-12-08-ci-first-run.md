# 2026-12-08 — GitHub 첫 CI 실행과 E2E-06 경로 비교 실패

## 무엇이 있었나
- GitHub 원격(public) 생성 후 push했으나 **push 이벤트로는 Actions 실행이 한 번도 생기지 않음**(브랜치 17개 일괄 push, 그 뒤 단일 브랜치 push 2회 모두 0건). Actions 권한 enabled, GitHub 상태 정상, ci.yml 문법 정상. 원인 미확인.
  → `workflow_dispatch` 추가(f3f66e9) 후 수동 실행은 바로 생성됨.
- 첫 CI(수동, run 47839432520) **실패**: E2E-06 1건 실패, E2E-05 1건 flaky(재시도 통과).

## E2E-06 원인
- 백엔드가 돌려준 보관 경로: `C:\Users\runneradmin\AppData\Local\Temp\defectlens-e2e-...\exports\...`(CI 아티팩트 error-context에서 확인).
- 테스트 기준값 `DL_E2E_DATA = os.tmpdir() + ...`. GitHub Windows 러너의 os.tmpdir()는 8.3 짧은 이름(`RUNNER~1`)으로 알려져 있어 `startsWith` 비교가 실패한 것으로 판단(**추정** — 러너의 실제 tmpdir 값은 로그에 없음). 저장 자체는 성공("원본 SHA-256 일치").
- 로컬은 사용자 폴더 이름이 짧아 8.3 이름이 따로 없어 재현 불가.

## 수정
- `frontend/playwright.config.ts`: `fs.realpathSync.native(os.tmpdir())`로 긴 경로 사용.
- 확인: 로컬에서 긴 이름 폴더의 8.3 경로(`...\RUNNER~1`)를 `realpathSync.native`가 긴 이름으로 바꾸는 것 확인(옵션 없는 `realpathSync`는 바꾸지 않음). 최종 확인은 다음 CI 실행 결과.

## 남은 것
- E2E-05(클립보드 복사 상태 문구) CI 부하에서 1회 실패 후 재시도 통과 — 원인 미조사.
- push로 Actions가 안 도는 원인.
