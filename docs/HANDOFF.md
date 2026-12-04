# 작업 인수인계 — 다음 세션 시작점

> 마지막 갱신: 2026-12-05 · 마지막 커밋 `9f8868a` (main) · 원격 저장소 없음(push 안 함)

## 1. 지금 상태 한 줄
Phase 1(이미지 편집 MVP) 완료·커밋됨. 전체 테스트 통과(pytest 44 / Vitest 48 / E2E 11). **다음은 Phase 2 Step 1: issue-parser.**

## 2. 시작할 때 5분 체크
```powershell
cd C:\Users\jmlim\OneDrive\Desktop\DefectLens
git status; git log --oneline -3                       # 9f8868a 이후 변경 없는지
powershell -ExecutionPolicy Bypass -File scripts\test.ps1   # ALL PASSED 확인 (~1분)
powershell -ExecutionPolicy Bypass -File scripts\start.ps1  # 앱 실행 → http://127.0.0.1:8765
```
- venv(`backend\.venv`), `frontend\node_modules`, Playwright Chromium은 설치되어 있음. 없으면 `scripts\setup.ps1`.
- 새 작업은 브랜치에서: `git checkout -b feat/issue-parser`

## 3. 다음 작업 (순서대로)
### A. 사용자 결정 대기
- [ ] GitHub 원격 저장소 생성·push 여부 (비공개 권장) → push 시 CI 첫 실행, 결과 확인 필요
- [ ] Phase 2 첫 AI 제공자 선택 (Anthropic / OpenAI / Gemini 중 1개) — Step 3 전까지만 정하면 됨

### B. 사용자 수동 검증 (README "사용자 수동 검증 항목")
- [ ] Ctrl+C → 실제 Jira에 이미지로 붙는지
- [ ] 고해상도 실기기 스크린샷 열기 속도·선명도
- [ ] 박스 크기 핸들 / 화살표 끝점 드래그 조작감
- [ ] 모자이크로 가린 글자 판독 불가 여부
- [ ] 1366×768 화면, 다크 모드 가독성
- 결과는 `docs/AI_USAGE.md` "개발자 검토·수동 검증" 칸에 기록 (지금은 "아직 기록 없음")

### C. Phase 2 구현 순서 (`docs/ROADMAP.md`)
1. **issue-parser** ← 내일 여기서 시작
   - 위치(예정): `frontend/src/modules/issue-parser/parseTicket.ts` (순수 함수, AI 없음)
   - 출력: `{ title?, steps: string[], expected?, actual?, unparsed: string }`
   - 입력 예: Jira 본문 붙여넣기 — `재현 절차/Steps to Reproduce`, `기대 결과/Expected`, `실제 결과/Actual` 헤더, 번호 목록(`1.` `1)` `-`), 헤더 없는 본문
   - 테스트 먼저(Vitest): 한국어/영어 헤더, 순서 바뀜, 헤더 누락 → `unparsed`, 빈 입력, 매우 긴 입력
   - UI: 사이드바 "AI 결함 분석" 화면 좌측 입력 영역(개별 입력 + 본문 통째 붙여넣기 → 자동 채움). `core/modules.ts`의 `ai-analysis` 상태를 `partial`로 바꾸고 아직 없는 AI 분석 버튼은 만들지 않음
2. AI 응답 스키마 검증기 (AI 없음, 잘못된 응답 픽스처로 테스트)
3. Provider Interface + `none` 제공자 + 실제 제공자 1개
4. 외부 전송 관문(기본 꺼짐, 매번 확인, 중복 호출 방지, 비용 표시)
5. AI 결과 → `Annotation(source="ai")` → 기존 편집기로 수정
6. 정상·비정상 비교 / 7. 합성 데이터셋으로 IoU 측정
- 이월 항목: **이미지 자르기**(Phase 1에서 넘어옴) — Phase 2 중 짬날 때

## 4. 작업 규칙 (요약, 전체는 `CLAUDE.md`)
- 원본은 읽기만. 미구현은 '준비 중'으로만. 실행 안 한 테스트·측정 안 한 수치 금지.
- 변경마다 `docs/changes/YYYY-MM-DD-<주제>.md` + `CHANGELOG.md` + `docs/AI_USAGE.md` 갱신, 이 문서(HANDOFF) 상단도 갱신.
- 다른 프로젝트(AutoTC, CommerceQAToolkit 등) 파일 수정 금지.

## 5. 알아두면 좋은 함정
- PowerShell 5.1에서 `Get-Content`는 UTF-8 한글을 깨진 것처럼 보여줌(파일은 정상). 커밋 메시지는 UTF-8 파일로 `git commit -F`.
- Playwright 업데이트 후 E2E가 전부 "Executable doesn't exist"로 실패하면 `npx playwright install chromium`.
- 타입 검사 결과를 믿기 전에 `npx tsc -p tsconfig.json --listFilesOnly`로 검사 파일 수가 0이 아닌지 확인.
- E2E는 포트 8766/5174를 씀. 앱(8765/5173)을 켜 둔 채로 돌려도 충돌 없음.
- 증적 데이터는 `%LOCALAPPDATA%\DefectLens\data` — 저장소/OneDrive 안으로 옮기지 말 것.
